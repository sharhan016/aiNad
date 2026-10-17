import {
  FlightDraftSchema,
  type CommandContext,
  type FlightSearchTask,
} from "@ainad/contracts";
import type { TaskHandler } from "./task";
import { normalizeLocation } from "./locations";
import { normalizePortal } from "./portals";
export function localDate(context: CommandContext): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: context.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(context.capturedAt));
  const get = (key: string) => parts.find((p) => p.type === key)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function isDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function resolveDate(
  expression: string | null,
  proposed: string | null,
  context: CommandContext,
): string | null {
  const text = expression?.trim().toLowerCase();
  const offset =
    text && /^(tomorrow|നാളെ)$/.test(text)
      ? 1
      : text && /^(today|ഇന്ന്)$/.test(text)
        ? 0
        : null;
  if (offset !== null) {
    const date = new Date(`${localDate(context)}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }
  if (text && isDate(text)) return text;
  const named =
    text &&
    /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(\d{4}))?$/.exec(
      text,
    );
  if (named) {
    const months = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    const year = named[3] ?? localDate(context).slice(0, 4);
    const date = `${year}-${String(months.indexOf(named[2]) + 1).padStart(2, "0")}-${named[1].padStart(2, "0")}`;
    return isDate(date) ? date : null;
  }
  return proposed && isDate(proposed) ? proposed : null;
}
export const flightHandler: TaskHandler = {
  type: "flight_search",
  authorization: () => "automatic",
  validate(payload, context) {
    const parsed = FlightDraftSchema.safeParse(payload);
    if (!parsed.success)
      return {
        ok: false,
        message:
          "The flight request was incomplete. Please correct the transcript and try again.",
      };
    const draft = parsed.data;
    const missing = [
      !draft.portal && "portal (Alhind or FlyCreative)",
      !draft.origin && "origin",
      !draft.destination && "destination",
    ].filter(Boolean);
    const departureDate = resolveDate(
      draft.dateExpression,
      draft.departureDate,
      context,
    );
    if (!departureDate) missing.push("departure date");
    if (missing.length)
      return {
        ok: false,
        message: `Please specify the ${missing.join(", ")}.`,
      };
    const origin = normalizeLocation(draft.origin!);
    const destination = normalizeLocation(draft.destination!);
    if (!origin)
      return {
        ok: false,
        message: `Please clarify the origin airport for “${draft.origin!.spoken}”.`,
      };
    if (!destination)
      return {
        ok: false,
        message: `Please clarify the destination airport for “${draft.destination!.spoken}”.`,
      };
    if (origin.canonical.toLowerCase() === destination.canonical.toLowerCase())
      return {
        ok: false,
        message: "Origin and destination must be different.",
      };
    if (departureDate! < localDate(context))
      return {
        ok: false,
        message:
          "The departure date is in the past. Please specify a future date.",
      };
    const portal = normalizePortal(draft.portal!);
    if (!portal)
      return {
        ok: false,
        message: "Please specify Alhind or FlyCreative.",
      };
    const task: FlightSearchTask = {
      ...draft,
      portal,
      origin,
      destination,
      departureDate: departureDate!,
      timezone: context.timezone,
    };
    return { ok: true, payload: task };
  },
};
