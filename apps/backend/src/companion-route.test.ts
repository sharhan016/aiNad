import { expect, it, vi } from "vitest";
import {
  KnownFirstIntentParser,
  parseKnownIntent,
} from "./deterministic-intent";
import { resolveDate } from "@ainad/core";
const context = {
  capturedAt: "2026-10-17T00:00:00Z",
  timezone: "Asia/Kolkata",
};
it("handles a numeric route separator and named date without the provider", async () => {
  const fallback = { parse: vi.fn() };
  const result = await new KnownFirstIntentParser(fallback).parse(
    "Check Calicut 2, Dubai for 20th October on FlyCreative",
    context,
    new AbortController().signal,
  );
  expect(result).toMatchObject({
    status: "ready",
    task: {
      origin: { canonical: "CCJ" },
      destination: { canonical: "DXB" },
      dateExpression: "20th October",
      portal: { id: "flycreative" },
    },
  });
  expect(fallback.parse).not.toHaveBeenCalled();
  expect(resolveDate("20th October", null, context)).toBe("2026-10-20");
});
it("clarifies Fly Hind without silently selecting the default portal", () => {
  expect(
    parseKnownIntent("Check Calicut 2, Dubai for 20th October on Fly Hind", {
      id: "alhind",
      spoken: "Alhind",
    }),
  ).toMatchObject({
    status: "clarification",
    task: {
      portal: null,
      origin: { canonical: "CCJ" },
      destination: { canonical: "DXB" },
      dateExpression: "20th October",
    },
    message: expect.stringContaining("Fly Hind"),
  });
});
it("rejects impossible named dates and respects explicit years", () => {
  expect(resolveDate("31st February", "2026-02-28", context)).toBeNull();
  expect(resolveDate("20 October 2027", null, context)).toBe("2027-10-20");
});
