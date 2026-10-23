import { z } from "zod";
import { SafeError } from "@ainad/core";
import { parseAlhindResultCards } from "./alhind-result-parser";

/** Reuse the existing Alhind parser; only transport DOM snapshots differently. */
export function parseAlhindExtensionResults(cards: unknown) {
  const nullable = z.string().max(500).nullable();
  const parsed = z
    .array(
      z
        .object({
          text: z.string().max(4000),
          pseudoText: z.string().max(500),
          attributes: z
            .object({
              airline: nullable,
              flightNumber: nullable,
              departure: nullable,
              arrival: nullable,
              price: nullable,
              currency: nullable,
            })
            .strict(),
        })
        .strict(),
    )
    .max(100)
    .safeParse(cards);
  if (!parsed.success)
    throw new SafeError(
      "invalid_results",
      "Alhind returned invalid flight-card data.",
    );
  const results = parseAlhindResultCards(parsed.data);
  if (parsed.data.length && !results.length)
    throw new SafeError(
      "invalid_results",
      "Alhind result cards could not be parsed.",
    );
  return results;
}
export function normalizeAlhindOtp(text: string) {
  const words: Record<string, string> = {
    zero: "0",
    oh: "0",
    one: "1",
    two: "2",
    three: "3",
    four: "4",
    five: "5",
    six: "6",
    seven: "7",
    eight: "8",
    nine: "9",
  };
  const tokens = text
    .toLowerCase()
    .trim()
    .replace(/^(?:the\s+)?(?:otp|code)(?:\s+is)?\s*[:,-]?\s*/, "")
    .replace(/[.,!?:;-]/g, " ")
    .trim()
    .split(/\s+/);
  if (tokens.some((t) => !/^\d{1,10}$/.test(t) && !Object.hasOwn(words, t)))
    throw new SafeError(
      "invalid_otp",
      "Say the Alhind OTP digits one at a time.",
    );
  const code = tokens.map((t) => words[t] ?? t).join("");
  if (!/^\d{4,10}$/.test(code))
    throw new SafeError(
      "invalid_otp",
      "Say the complete Alhind OTP (4–10 digits).",
    );
  return code;
}
