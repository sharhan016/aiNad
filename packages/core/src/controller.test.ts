import { describe, it, expect, vi } from "vitest";
import { Controller, SafeError } from "./controller";
import { flightHandler, resolveDate, isDate } from "./flight";
import { openPortalHandler } from "./portals";
import type { TaskHandler } from "./task";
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
const readyFlight = {
  ...fixtures[0],
  status: "ready",
  task: {
    ...fixtures[0].task,
    portal: { id: "alhind", spoken: "Alhind" },
  },
  message: "",
} as IntentResult;
function setup(
  result: IntentResult = readyFlight,
  handlers: TaskHandler[] = [flightHandler, openPortalHandler],
) {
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
    handlers,
    (s) => states.push(s),
    true,
  );
  return { c, stt, parser, events, states };
}
describe("task lifecycle", () => {
  it("voice automatically authorizes a low-risk browser lifecycle", async () => {
    const { c, states } = setup();
    await c.initialize();
    c.begin("auto");
    await c.transcribe("private.wav");
    expect(c.state.stage).toBe("confirmed");
    expect(c.state.message).toBe("Request understood. Starting now…");
    expect(c.state.automation.taskId).toBe(c.state.task!.id);
    expect(states.map((s) => s.stage)).toContain("transcribing");
  });
  it("keeps consequential task handlers behind confirmation", async () => {
    const consequential: TaskHandler = {
      type: "flight_search",
      authorization: () => "confirmation",
      validate: (payload) => ({ ok: true, payload }),
    };
    const { c } = setup(readyFlight, [consequential]);
    await c.initialize();
    c.edit("Send the consequential action");
    await c.parse();
    expect(c.state.stage).toBe("awaiting_confirmation");
    expect(c.state.task?.status).toBe("review");
  });
  it("publishes browser progress only for the current confirmed task", async () => {
    const { c } = setup();
    await c.initialize();
    c.edit("Search CCJ to AUH tomorrow");
    await c.parse();
    const task = c.state.task!;
    expect(c.automationRunning(task.id, ["open-alhind"])).toBe(true);
    expect(c.state.stage).toBe("searching");
    c.automationWaiting(task.id, "Complete OTP, then resume.", ["open-alhind"]);
    expect(c.state.stage).toBe("waiting_for_user");
    c.cancel();
    expect(c.automationCompleted(task.id, [], null)).toBe(false);
    expect(c.state.stage).toBe("cancelled");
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
      fixture.status === "ready" ? "confirmed" : "clarification",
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
  it("explains short and silent recordings", async () => {
    const { c } = setup();
    await c.initialize();
    c.begin("en");
    c.captureError("recording_too_short");
    expect(c.state.message).toMatch(/longer than 1 second/);
    c.begin("en");
    c.captureError("no_speech");
    expect(c.state.message).toMatch(/didn’t hear anything/);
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
    const missing = {
      ...fixtures[0].task,
      portal: { id: "alhind", spoken: "Alhind" },
      origin: null,
    };
    expect(flightHandler.validate(missing, context).ok).toBe(false);
    const city = flightHandler.validate(
      {
        ...fixtures[1].task,
        portal: { id: "alhind", spoken: "Alhind" },
      },
      context,
    );
    expect(city.ok && (city.payload as any).destination).toEqual({
      kind: "airport",
      canonical: "DXB",
      spoken: "Dubai",
    });
  });
  it("requires an explicit portal before flight review", () => {
    const check = flightHandler.validate(fixtures[0].task, context);
    expect(check).toEqual({
      ok: false,
      message: "Please specify the portal (Alhind or FlyCreative).",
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

it("keeps the active task and routes spoken OTP privately without the intent parser", async () => {
  const { c, stt, parser, states } = setup();
  await c.initialize(); c.edit('Search a flight'); await c.parse();
  const task = c.state.task!, original = c.state.transcript;
  c.automationWaiting(task.id, 'Enter OTP', []);
  vi.mocked(stt.transcribe).mockResolvedValue({ text: 'five four three one', language: 'en', languageProbability: 1, durationSeconds: 2, inferenceMs: 1 });
  vi.mocked(parser.parse).mockClear();
  const consumer = vi.fn();
  c.beginSensitiveInput('auto');
  expect(c.state.task?.id).toBe(task.id);
  await c.transcribeSensitiveInput('private-otp.wav', consumer);
  expect(consumer).toHaveBeenCalledWith(task.id, 'five four three one');
  expect(parser.parse).not.toHaveBeenCalled();
  expect(c.state.transcript).toBe(original);
  expect(JSON.stringify(states)).not.toContain('five four three one');
});
it("does not deliver a late OTP after cancellation", async () => {
  const { c, stt } = setup();
  await c.initialize(); c.edit('Search a flight'); await c.parse();
  c.automationWaiting(c.state.task!.id, 'Enter OTP', []);
  let finish!: (result: any) => void;
  vi.mocked(stt.transcribe).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  c.beginSensitiveInput('auto');
  const consumer = vi.fn(), pending = c.transcribeSensitiveInput('private.wav', consumer);
  c.cancel(); finish({ text: '5431' }); await pending;
  expect(consumer).not.toHaveBeenCalled();
});

it("shows an ephemeral OTP preview without logging or replacing the transcript", async () => {
  const { c, events } = setup();
  await c.initialize(); c.begin("auto"); await c.transcribe("test.wav");
  const task = c.state.task!;
  const transcript = c.state.originalTranscript;
  vi.useFakeTimers();
  try {
    c.showOtpPreview("another-task", "5431");
    expect(c.state.otpPreview).toBeUndefined();
    c.showOtpPreview(task.id, "5431");
    expect(c.state.otpPreview).toBe("5431");
    expect(c.state.originalTranscript).toBe(transcript);
    expect(JSON.stringify(events.emit.mock.calls)).not.toContain("5431");
    vi.advanceTimersByTime(10_000);
    expect(c.state.otpPreview).toBeUndefined();
    c.showOtpPreview(task.id, "5431");
    c.cancel();
    expect(c.state.otpPreview).toBeUndefined();
  } finally { vi.useRealTimers(); }
});
