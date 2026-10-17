import { SafeError } from "@ainad/core";
/** Used only while an existing FlyCreative task is waiting for OTP. No LLM. */
export function normalizeSpokenOtp(text: string): string {
  const digits: Record<string, string> = { zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
  const normalized = text.normalize("NFKC").toLowerCase().trim()
    .replace(/^(?:the\s+)?(?:otp|code|one[ -]time password)(?:\s+is)?\s*[:,-]?\s*/i, "")
    .replace(/[.,!?:;\-]/g, " ").trim();
  const tokens = normalized.split(/\s+/);
  if (!normalized || tokens.some(token => !/^\d{1,4}$/.test(token) && !Object.hasOwn(digits, token))) throw new SafeError("invalid_otp", "Please say exactly four digits, one at a time.");
  const code = tokens.map(token => digits[token] ?? token).join("");
  if (!/^\d{4}$/.test(code)) throw new SafeError("invalid_otp", "Please say exactly four digits, one at a time.");
  return code;
}
