import type {
  CommandContext,
  ConversationContext,
  FieldProvenance,
  FlightDraft,
  FlightMemoryField,
  IntentParser,
  IntentResult,
  LocationSchema,
  PortalReference,
  RememberedFlight,
} from "@ainad/contracts";
import type { z } from "zod";
import {
  flightHandler,
  resolveDate,
  type ConversationMemory,
} from "@ainad/core";
import { portalsIn, extractKnownFlightMentions } from "./deterministic-intent";

type Location = z.infer<typeof LocationSchema>;
type Provenance = Partial<Record<FlightMemoryField, FieldProvenance>>;

const FOLLOW_UP =
  /\b(?:also|same|again|instead|there too|as well)\b|(?:കൂടി|അതേ|അവിടെയും)/iu;

function missing(draft: FlightDraft): FlightMemoryField[] {
  const fields: FlightMemoryField[] = [];
  if (!draft.portal) fields.push("portal");
  if (!draft.origin) fields.push("origin");
  if (!draft.destination) fields.push("destination");
  if (!draft.dateExpression && !draft.departureDate)
    fields.push("departureDate");
  return fields;
}

function focusedQuestion(fields: FlightMemoryField[]) {
  const labels: Record<FlightMemoryField, string> = {
    portal: "portal",
    origin: "origin",
    destination: "destination",
    departureDate: "departure date",
    timePreference: "time preference",
  };
  return `Please specify the ${fields.map((field) => labels[field]).join(", ")}.`;
}

function portalName(portal: PortalReference | null) {
  return portal?.id === "flycreative" ? "FlyCreative" : "Alhind";
}

function inheritedMessage(draft: FlightDraft) {
  return `Using previous route: ${draft.origin!.canonical} → ${draft.destination!.canonical} · ${draft.departureDate ?? draft.dateExpression} · ${portalName(draft.portal)}.`;
}

function assignSingleLocation(
  text: string,
  draft: FlightDraft,
  location: Location,
  needed: FlightMemoryField[],
) {
  if (needed.includes("origin") && !needed.includes("destination")) {
    draft.origin = location;
    return "origin" as const;
  }
  if (needed.includes("destination") && !needed.includes("origin")) {
    draft.destination = location;
    return "destination" as const;
  }
  if (/\b(?:from|origin)\b/i.test(text)) {
    draft.origin = location;
    return "origin" as const;
  }
  if (/\b(?:to|destination)\b/i.test(text) || /\binstead\b/i.test(text)) {
    draft.destination = location;
    return "destination" as const;
  }
  return null;
}

export class ContextualIntentParser implements IntentParser {
  constructor(
    private readonly fallback: IntentParser,
    private readonly memory: ConversationMemory,
  ) {}

  async parse(text: string, context: CommandContext, signal: AbortSignal) {
    signal.throwIfAborted();
    const at = new Date(context.capturedAt);
    const conversation = this.memory.context(at);
    const resolved = this.resolveFollowUp(text, context, conversation);
    if (resolved) {
      this.remember(resolved.result, context, text, resolved.provenance);
      return resolved.result;
    }

    const result = await this.fallback.parse(
      text,
      { ...context, conversation },
      signal,
    );
    this.remember(result, context, text);
    return result;
  }

  clear() {
    this.memory.clear();
  }

  private resolveFollowUp(
    text: string,
    context: CommandContext,
    conversation: ConversationContext,
  ): { result: IntentResult; provenance: Provenance } | null {
    const source =
      conversation.pendingFlight ?? conversation.lastFlight ?? null;
    if (!source) return null;

    const mentions = extractKnownFlightMentions(text);
    const needed = missing(source.draft);
    const fillsPending =
      source.state === "clarification" &&
      ((needed.includes("portal") && !!mentions.portal) ||
        ((needed.includes("origin") || needed.includes("destination")) &&
          mentions.locations.length > 0) ||
        (needed.includes("departureDate") && !!mentions.dateExpression));
    if (!FOLLOW_UP.test(text) && !fillsPending) return null;

    const draft = structuredClone(source.draft);
    const provenance = { ...source.provenance };
    let changed = false;

    if (mentions.portal) {
      draft.portal = mentions.portal;
      const requested = portalsIn(text);
      draft.portals = requested.length > 1 ? requested.map(p => p.id) : undefined;
      provenance.portal = "explicit";
      changed = true;
    }
    if (mentions.locations.length >= 2) {
      [draft.origin, draft.destination] = mentions.locations;
      provenance.origin = "explicit";
      provenance.destination = "explicit";
      changed = true;
    } else if (mentions.locations.length === 1) {
      const field = assignSingleLocation(
        text,
        draft,
        mentions.locations[0],
        needed,
      );
      if (field) {
        provenance[field] = "explicit";
        changed = true;
      }
    }
    if (mentions.dateExpression) {
      draft.dateExpression = mentions.dateExpression;
      draft.departureDate = null;
      provenance.departureDate = "explicit";
      changed = true;
    } else if (draft.departureDate) {
      draft.dateExpression = draft.departureDate;
      provenance.departureDate = "inherited";
    }
    if (mentions.timePreference) {
      draft.timePreference = mentions.timePreference;
      provenance.timePreference = "explicit";
      changed = true;
    }
    // A spoken portal switch must not fall through to a provider that may
    // silently inherit the previous portal when recognition missed the name.
    const unrecognizedTarget =
      !mentions.portal &&
      !mentions.locations.length &&
      !mentions.dateExpression &&
      !mentions.timePreference &&
      /\b(?:on|using|via|for)\s+([a-z][a-z -]*?)[.!?]*$/i
        .exec(text)?.[1]
        ?.trim();
    if (
      unrecognizedTarget &&
      !/^(?:next|last|this|one|two|three|four|five|a |an |the |morning|afternoon|evening|night|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(
        unrecognizedTarget,
      )
    ) {
      draft.portal = null;
      return {
        provenance: { ...provenance, portal: undefined },
        result: {
          status: "clarification",
          task: draft,
          message: `I heard “${unrecognizedTarget}”. Which portal should I use: Alhind or FlyCreative?`,
        },
      };
    }
    if (!changed) return null;

    for (const field of [
      "portal",
      "origin",
      "destination",
      "departureDate",
      "timePreference",
    ] as const)
      provenance[field] ??= "inherited";

    const remaining = missing(draft);
    return {
      provenance,
      result: {
        status: remaining.length ? "clarification" : "ready",
        task: draft,
        message: remaining.length
          ? focusedQuestion(remaining)
          : inheritedMessage(draft),
      },
    };
  }

  private remember(
    result: IntentResult,
    context: CommandContext,
    text: string,
    resolvedProvenance?: Provenance,
  ) {
    if (result.task?.type !== "flight_search") return;
    const mentions = extractKnownFlightMentions(text);
    const provenance: Provenance =
      resolvedProvenance ??
      ({
        portal: mentions.portal ? "explicit" : "default",
        origin: mentions.locations[0] ? "explicit" : undefined,
        destination: mentions.locations[1] ? "explicit" : undefined,
        departureDate: mentions.dateExpression ? "explicit" : undefined,
        timePreference: mentions.timePreference ? "explicit" : "default",
      } satisfies Provenance);
    const draft = structuredClone(result.task);
    const validated =
      result.status === "ready" ? flightHandler.validate(draft, context) : null;
    if (validated?.ok) {
      const task = validated.payload as FlightDraft & { timezone: string };
      const remembered: FlightDraft = {
        ...draft,
        portal: task.portal,
        origin: task.origin,
        destination: task.destination,
        dateExpression: task.departureDate,
        departureDate: task.departureDate,
      };
      this.memory.remember({
        draft: remembered,
        state: "validated",
        updatedAt: context.capturedAt,
        provenance,
      });
      return;
    }

    const departureDate = resolveDate(
      draft.dateExpression,
      draft.departureDate,
      context,
    );
    const pending: RememberedFlight = {
      draft: {
        ...draft,
        departureDate,
        dateExpression: departureDate ?? draft.dateExpression,
      },
      state: "clarification",
      updatedAt: context.capturedAt,
      provenance,
    };
    this.memory.remember(pending);
  }
}
