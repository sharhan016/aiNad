import { describe, it, expect, vi } from "vitest";
import { Controller, SafeError } from "./controller";
import { flightHandler, resolveDate, isDate } from "./flight";
import { openPortalHandler } from "./portals";
import type {
  IntentResult,
  SpeechToText,
  IntentParser,
  Snapshot,
} from "@ainad/contracts";
import fixtures from "../../../tests/fixtures/intents.json";
const info = {
  model: "small",
  device: "cpu",
  requestedComputeType: "int8",
  computeType: "int8",
  fallback: false,
  loadMs: 10,
};
const context = {
  capturedAt: "2026-09-27T12:00:00.000Z",
  timezone: "Asia/Kolkata",
};
function setup(result = { ...fixtures[0], message: "" } as IntentResult) {
  const stt: SpeechToText = {
    initialize: vi.fn().mockResolvedValue(info),
    transcribe: vi.fn().mockResolvedValue({
      text: fixtures[0].transcript,
      language: "en",
      languageProbability: 0.9,
      durationSeconds: 4,
      inferenceMs: 100,
    }),
    close: vi.fn(),
  };
  const parser: IntentParser = { parse: vi.fn().mockResolvedValue(result) };
  const events = { emit: vi.fn() },
    states: Snapshot[] = [];
  const c = new Controller(
    stt,
    parser,
    {
      now: () => new Date(context.capturedAt),
      timezone: () => context.timezone,
    },
    events,
    [flightHandler, openPortalHandler],
    (s) => states.push(s),
    true,
  );
  return { c, stt, parser, events, states };
}
describe("task lifecycle", () => {
  it("voice ends in review, confirmation does not execute", async () => {
    const { c, states } = setup();
    await c.initialize();
    c.begin("auto");
    await c.transcribe("private.wav");
    expect(c.state.stage).toBe("awaiting_confirmation");
    c.confirm(c.state.revision);
    expect(c.state.message).toBe("Task confirmed; no search executed.");
    expect(states.map((s) => s.stage)).toContain("transcribing");
  });
  it.each(fixtures)("preserves transcript: $transcript", async (fixture) => {
    const result = {
      status: fixture.status,
      task: fixture.task,
      message:
        fixture.status === "clarification" ? "Please specify origin." : "",
    } as IntentResult;
    const { c, parser } = setup(result);
    await c.initialize();
    c.edit(fixture.transcript);
    await c.parse();
    expect(parser.parse).toHaveBeenCalledWith(
      fixture.transcript,
      context,
      expect.any(AbortSignal),
    );
    expect(c.state.stage).toBe(
      fixture.status === "ready" ? "awaiting_confirmation" : "clarification",
    );
    if (fixture.status === "ready" && fixture.task?.type === "flight_search") {
      expect((c.state.task!.payload as any).origin.spoken).toBe(
        fixture.task.origin!.spoken,
      );
      expect((c.state.task!.payload as any).origin.kind).toBe("airport");
    }
  });
  it("invalidates confirmation on edits and rejects stale revision", async () => {
    const { c } = setup();
    await c.initialize();
    c.edit("Search CCJ to AUH tomorrow");
    await c.parse();
    const revision = c.state.revision;
    c.edit("Search CCJ to Dubai tomorrow");
    expect(c.state.task).toBeNull();
    expect(() => c.confirm(revision)).toThrow(SafeError);
    await c.parse();
    expect(() => c.confirm(revision)).toThrow(SafeError);
  });
  it("ignores late parser response after cancel", async () => {
    const { c, parser } = setup();
    await c.initialize();
    let finish!: (r: IntentResult) => void;
    vi.mocked(parser.parse).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    c.edit("Search CCJ to AUH tomorrow");
    const pending = c.parse();
    c.cancel();
    finish({ ...fixtures[0], message: "" } as IntentResult);
    await pending;
    expect(c.state.stage).toBe("cancelled");
    expect(c.state.task).toBeNull();
  });
  it("ignores late STT response after edit", async () => {
    const { c, stt } = setup();
    await c.initialize();
    c.begin("auto");
    let finish!: (r: any) => void;
    vi.mocked(stt.transcribe).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = c.transcribe("private.wav");
    c.edit("A newer request");
    finish({ text: "Old request", inferenceMs: 1 });
    await pending;
    expect(c.state.transcript).toBe("A newer request");
    expect(c.state.stage).toBe("clarification");
  });
  it("silence never reaches parser", async () => {
    const { c, stt, parser } = setup();
    await c.initialize();
    vi.mocked(stt.transcribe).mockResolvedValue({
      text: " ",
      language: "en",
      languageProbability: 0,
      durationSeconds: 1,
      inferenceMs: 1,
    });
    c.begin("auto");
    await c.transcribe("private.wav");
    expect(c.state.stage).toBe("clarification");
    expect(parser.parse).not.toHaveBeenCalled();
  });
  it("model failure is visible and can retry", async () => {
    const { c, stt } = setup();
    vi.mocked(stt.initialize).mockRejectedValueOnce(
      new Error("private path/key"),
    );
    await c.initialize();
    expect(c.state.stage).toBe("error");
    expect(JSON.stringify(c.state)).not.toContain("private path");
    await c.initialize();
    expect(c.state.stage).toBe("idle");
  });
  it("microphone disconnect invalidates task", async () => {
    const { c } = setup();
    await c.initialize();
    c.begin("en");
    c.captureError("microphone_disconnected");
    expect(c.state.stage).toBe("error");
    expect(c.state.task).toBeNull();
  });
  it("events do not contain user content", async () => {
    const { c, events } = setup();
    await c.initialize();
    c.edit("Private itinerary");
    await c.parse();
    expect(JSON.stringify(events.emit.mock.calls)).not.toContain(
      "Private itinerary",
    );
  });
  it("rejects incomplete ready task and deterministically resolves cities", () => {
    const missing = { ...fixtures[0].task, origin: null };
    expect(flightHandler.validate(missing, context).ok).toBe(false);
    const city = flightHandler.validate(fixtures[1].task, context);
    expect(city.ok && (city.payload as any).destination).toEqual({
      kind: "airport",
      canonical: "DXB",
      spoken: "Dubai",
    });
  });
});
describe("date resolution", () => {
  it("uses command timezone across midnight", () => {
    expect(
      resolveDate("tomorrow", null, {
        capturedAt: "2026-09-27T23:30:00Z",
        timezone: "Asia/Kolkata",
      }),
    ).toBe("2026-09-29");
  });
  it("handles Malayalam and year rollover", () => {
    expect(
      resolveDate("നാളെ", "1999-01-01", {
        capturedAt: "2026-12-31T12:00:00Z",
        timezone: "UTC",
      }),
    ).toBe("2027-01-01");
  });
  it("rejects impossible dates", () => {
    expect(isDate("2026-02-30")).toBe(false);
    expect(resolveDate("someday", null, context)).toBeNull();
  });
});
