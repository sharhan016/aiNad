import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { IntentParser, IntentResult } from "@ainad/contracts";
import { CachedIntentParser } from "./intent-cache";

const result: IntentResult = {
  status: "ready",
  task: {
    type: "open_portal",
    portal: { id: "alhind", spoken: "Alhind" },
  },
  message: "",
};

let directory: string | undefined;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

it("reuses validated provider intent across parser instances", async () => {
  directory = await mkdtemp(path.join(tmpdir(), "ainad-intent-cache-"));
  const file = path.join(directory, "intent.json");
  const fallback: IntentParser = { parse: vi.fn().mockResolvedValue(result) };
  const context = {
    capturedAt: "2026-09-28T12:00:00Z",
    timezone: "Asia/Kolkata",
  };
  const signal = new AbortController().signal;
  await new CachedIntentParser(fallback, file, "parser-v1").parse(
    " Open   Alhind ",
    context,
    signal,
  );
  const unavailable: IntentParser = {
    parse: vi.fn().mockRejectedValue(new Error("provider called")),
  };
  await expect(
    new CachedIntentParser(unavailable, file, "parser-v1").parse(
      "open alhind",
      context,
      signal,
    ),
  ).resolves.toEqual(result);
  expect(unavailable.parse).not.toHaveBeenCalled();
});

it("does not reuse relative-date intent on another local date", async () => {
  directory = await mkdtemp(path.join(tmpdir(), "ainad-intent-cache-"));
  const file = path.join(directory, "intent.json");
  const fallback: IntentParser = { parse: vi.fn().mockResolvedValue(result) };
  const parser = new CachedIntentParser(fallback, file, "parser-v1");
  await parser.parse(
    "search tomorrow",
    { capturedAt: "2026-09-28T12:00:00Z", timezone: "Asia/Kolkata" },
    new AbortController().signal,
  );
  await parser.parse(
    "search tomorrow",
    { capturedAt: "2026-09-29T12:00:00Z", timezone: "Asia/Kolkata" },
    new AbortController().signal,
  );
  expect(fallback.parse).toHaveBeenCalledTimes(2);
});

it("does not reuse intent across different conversation context", async () => {
  directory = await mkdtemp(path.join(tmpdir(), "ainad-intent-cache-"));
  const file = path.join(directory, "intent.json");
  const fallback: IntentParser = { parse: vi.fn().mockResolvedValue(result) };
  const parser = new CachedIntentParser(fallback, file, "parser-v1");
  const base = {
    capturedAt: "2026-09-28T12:00:00Z",
    timezone: "Asia/Kolkata",
  };
  const remembered = {
    draft: {
      type: "flight_search" as const,
      portal: { id: "alhind" as const, spoken: "Alhind" },
      origin: { kind: "airport" as const, canonical: "CCJ", spoken: "CCJ" },
      destination: {
        kind: "airport" as const,
        canonical: "DXB",
        spoken: "DXB",
      },
      dateExpression: "2026-09-29",
      departureDate: "2026-09-29",
      timePreference: "any" as const,
    },
    state: "validated" as const,
    updatedAt: base.capturedAt,
    provenance: {},
  };
  await parser.parse("check there also", base, new AbortController().signal);
  await parser.parse(
    "check there also",
    {
      ...base,
      conversation: { lastFlight: remembered, pendingFlight: null },
    },
    new AbortController().signal,
  );
  expect(fallback.parse).toHaveBeenCalledTimes(2);
});
