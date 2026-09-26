import {
  FlightDraftSchema,
  type CommandContext,
  type FlightSearchTask,
} from "@ainad/contracts";
import type { TaskHandler } from "./task";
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
  return proposed && isDate(proposed) ? proposed : null;
}
export const flightHandler: TaskHandler = {
  type: "flight_search",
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
    const origin = draft.origin!,
      destination = draft.destination!;
    for (const location of [origin, destination]) {
      if (location.kind === "airport") {
        location.canonical = location.canonical.toUpperCase();
        if (!/^[A-Z]{3}$/.test(location.canonical))
          return {
            ok: false,
            message: "Please check the three-letter airport code.",
          };
      }
    }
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
    const task: FlightSearchTask = {
      ...draft,
      origin,
      destination,
      departureDate: departureDate!,
      timezone: context.timezone,
    };
    return { ok: true, payload: task };
  },
};
