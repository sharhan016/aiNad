import { expect, it, vi } from "vitest";
import {
  KnownFirstIntentParser,
  normalizeFlightDateSpeech,
  parseKnownIntent,
} from "./deterministic-intent";
import { normalizePortal, resolveDate } from "@ainad/core";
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

it("recognizes flight creative as FlyCreative without a provider or clarification", async () => {
  const fallback = { parse: vi.fn() };
  const result = await new KnownFirstIntentParser(fallback, {
    id: "alhind",
    spoken: "Alhind",
  }).parse(
    "Check Calicut to Dubai for 20th October on flight creative",
    context,
    new AbortController().signal,
  );
  expect(result).toMatchObject({
    status: "ready",
    task: { portal: { id: "flycreative", spoken: "flight creative" } },
  });
  expect(fallback.parse).not.toHaveBeenCalled();
  expect(
    normalizePortal({ id: "flycreative", spoken: "flight creative" }),
  ).toEqual({ id: "flycreative", spoken: "flight creative" });
  expect(parseKnownIntent("Open flight creative")).toMatchObject({
    status: "ready",
    task: { type: "open_portal", portal: { id: "flycreative" } },
  });
});

it.each(["4 20th October", "420th October", "420 October"])(
  "corrects for/date speech confusion: %s",
  async (date) => {
    const fallback = { parse: vi.fn() };
    const text = `Check Calicut to Dubai ${date} on FlyCreative`;
    expect(normalizeFlightDateSpeech(text)).toBe(
      `Check Calicut to Dubai for ${date.includes("th") ? "20th" : "20"} October on FlyCreative`,
    );
    const result = await new KnownFirstIntentParser(fallback).parse(
      text,
      context,
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ready",
      task: {
        dateExpression: date.includes("th") ? "20th October" : "20 October",
      },
    });
    expect(fallback.parse).not.toHaveBeenCalled();
  },
);
it.each([
  "Check Calicut to Dubai on 4 October for 2 adults",
  "Check Calicut to Dubai for 4th October",
  "OTP 4201",
  "420 October",
  "Check Calicut to Dubai 4200 October",
])("preserves unrelated numeric text: %s", (text) => {
  expect(normalizeFlightDateSpeech(text)).toBe(text);
});
