import type {
  CommandContext,
  FlightDraft,
  IntentParser,
  IntentResult,
  LocationSchema,
  PortalReference,
} from "@ainad/contracts";
import type { z } from "zod";
import { AIRPORTS, PORTALS } from "@ainad/core";

type Match = { index: number; spoken: string; canonical: string };
type Location = z.infer<typeof LocationSchema>;

export interface KnownFlightMentions {
  portal: PortalReference | null;
  locations: Location[];
  dateExpression: string | null;
  timePreference: FlightDraft["timePreference"] | null;
}

function normalized(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en");
}

function phraseIndex(text: string, phrase: string): number {
  const source = normalized(text);
  const wanted = normalized(phrase);
  if (/^[a-z]{3}$/i.test(wanted)) {
    const match = new RegExp(`(^|[^a-z])${wanted}([^a-z]|$)`, "i").exec(source);
    return match ? match.index + match[1].length : -1;
  }
  return source.indexOf(wanted);
}

export function portalsIn(text: string): PortalReference[] {
  const found: PortalReference[] = [];
  for (const portal of PORTALS) {
    const choices = [portal.name, portal.id, ...portal.aliases].sort(
      (a, b) => b.length - a.length,
    );
    for (const alias of choices) {
      // Treat spoken brand separators consistently with resolvePortalName().
      // Keep character positions intact so the original spoken name is preserved.
      const source = normalized(text).replace(/[._-]/g, " ");
      const wanted = normalized(alias)
        .replace(/[._-]+/g, " ")
        .trim();
      const pattern = wanted
        .split(/\s+/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("\\s+");
      const match = new RegExp(`(^|[^a-z])(${pattern})(?=$|[^a-z])`, "i").exec(
        source,
      );
      if (match) {
        const index = match.index + match[1].length;
        const prefix = source.slice(0, index);
        if (
          /\b(?:not|except|excluding|instead of|rather than|(?:don.t|do not)\s+(?:use|check|search)(?:\s+on)?)\s*$/i.test(
            prefix,
          )
        )
          break;
        found.push({
          id: portal.id,
          spoken: text.slice(index, index + match[2].length),
        });
        break;
      }
    }
  }
  return found;
}

function airportsIn(text: string): Match[] {
  const found: Match[] = [];
  for (const airport of AIRPORTS) {
    const choices = [
      airport.name,
      airport.city,
      ...airport.aliases,
      airport.iata,
    ].sort((a, b) => b.length - a.length);
    const alias = choices.find((choice) => phraseIndex(text, choice) >= 0);
    if (!alias) continue;
    const index = phraseIndex(text, alias);
    found.push({
      index,
      spoken: text.slice(index, index + alias.length),
      canonical: airport.iata,
    });
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Correct “for” transcribed as 4 only immediately after a known route,
 * before an English calendar date. Never apply this to OTP or arbitrary numbers. */
export function normalizeFlightDateSpeech(text: string): string {
  const airports = airportsIn(text);
  if (airports.length !== 2) return text;
  const destination = airports[1];
  const end = destination.index + destination.spoken.length;
  const tail = text.slice(end);
  const corrected = tail.replace(
    /^(\s*[,;:]?\s+)4\s*([1-9]|[12]\d|3[01])((?:st|nd|rd|th)?)\s+((?:of\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)\b)/i,
    "$1for $2$3 $4",
  );
  return text.slice(0, end) + corrected;
}

export function extractKnownFlightMentions(text: string): KnownFlightMentions {
  text = normalizeFlightDateSpeech(text);
  const airports = airportsIn(text);
  const unique = airports.filter(
    (airport, index) =>
      airports.findIndex((item) => item.canonical === airport.canonical) ===
      index,
  );
  const dateExpression =
    /\b(?:tomorrow|today)\b/i.exec(text)?.[0] ??
    /(നാളെ|ഇന്ന്)/u.exec(text)?.[0] ??
    /\b\d{4}-\d{2}-\d{2}\b/.exec(text)?.[0] ??
    /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{4})?\b/i.exec(
      text,
    )?.[0] ??
    null;
  const timePreference = /\bmorning\b/i.test(text)
    ? "morning"
    : /\bafternoon\b/i.test(text)
      ? "afternoon"
      : /\bevening\b/i.test(text)
        ? "evening"
        : /\bnight\b/i.test(text)
          ? "night"
          : null;
  return {
    portal: portalsIn(text)[0] ?? null,
    locations: unique.map((airport) => ({
      kind: "airport",
      canonical: airport.canonical,
      spoken: airport.spoken,
    })),
    dateExpression,
    timePreference,
  };
}

export function parseKnownIntent(
  text: string,
  defaultPortal: PortalReference | null = null,
): IntentResult | null {
  const mentions = extractKnownFlightMentions(text);
  const mentionedPortal = mentions.portal;
  const portal = mentionedPortal ?? defaultPortal;
  const lower = normalized(text);
  if (mentionedPortal && /^(?:open|launch)\b/.test(lower.trim())) {
    return {
      status: "ready",
      task: { type: "open_portal", portal },
      message: "",
    };
  }

  const date = mentions.dateExpression;
  // A complete route/date/portal request is sufficient even when speech
  // omits an imperative verb (e.g. “Calicut to Dubai, 26 October, on both…”).
  const completeRouteRequest =
    mentions.locations.length === 2 && !!date && !!mentionedPortal;
  const flightLike =
    completeRouteRequest ||
    /\b(?:search|find|check|flight|flights)\b/i.test(text) ||
    /(നോക്ക്|തിരയ)/u.test(text);
  // A named but unsupported portal must never silently use the default.
  const unknownPortal =
    !mentionedPortal &&
    /\b(?:on|using|via)\s+([a-z][a-z -]*)[.!?]*$/i.exec(text)?.[1]?.trim();
  if (flightLike && mentions.locations.length >= 2 && unknownPortal) {
    return {
      status: "clarification",
      task: {
        type: "flight_search",
        portal: null,
        origin: mentions.locations[0],
        destination: mentions.locations[1],
        dateExpression: date,
        departureDate: null,
        timePreference: mentions.timePreference ?? "any",
      },
      message: `I heard “${unknownPortal}”. Which portal should I use: Alhind or FlyCreative?`,
    };
  }
  if (!flightLike || !portal || mentions.locations.length < 2 || !date)
    return null;

  const timePreference = mentions.timePreference ?? "any";
  return {
    status: "ready",
    task: {
      type: "flight_search",
      portal,
      ...(portalsIn(text).length > 1
        ? { portals: portalsIn(text).map((p) => p.id) }
        : {}),
      origin: mentions.locations[0],
      destination: mentions.locations[1],
      dateExpression: date,
      departureDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      timePreference,
    },
    message: "",
  };
}

export class KnownFirstIntentParser implements IntentParser {
  constructor(
    private readonly fallback: IntentParser,
    private readonly defaultPortal: PortalReference | null = null,
  ) {}

  async parse(text: string, context: CommandContext, signal: AbortSignal) {
    signal.throwIfAborted();
    text = normalizeFlightDateSpeech(text);
    const known = parseKnownIntent(text, this.defaultPortal);
    if (known) return known;
    const result = await this.fallback.parse(text, context, signal);
    const requested = portalsIn(text);
    if (result.task?.type === "flight_search" && requested.length > 1)
      return {
        ...result,
        task: {
          ...result.task,
          portal: requested[0],
          portals: requested.map((p) => p.id),
        },
      };
    if (result.task?.type !== "flight_search" || result.task.portal)
      return result;

    const task = { ...result.task, portal: this.defaultPortal };
    const complete =
      result.status === "ready" &&
      !!this.defaultPortal &&
      !!task.origin &&
      !!task.destination &&
      (!!task.dateExpression || !!task.departureDate);
    return {
      ...result,
      status: complete ? "ready" : result.status,
      task,
      message: complete ? "" : result.message,
    };
  }
}
