// @vitest-environment jsdom
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Snapshot } from "@ainad/contracts";
import { App } from "./App";
import type { Bridge } from "./bridge";

const base: Snapshot = {
  stage: "confirmed",
  revision: 4,
  transcript: "Search Calicut to Dubai tomorrow on Alhind",
  originalTranscript: "Search Calicut to Dubai tomorrow on Alhind",
  language: "auto",
  context: { capturedAt: "2026-09-27T12:00:00Z", timezone: "Asia/Kolkata" },
  task: {
    id: "task",
    revision: 4,
    type: "flight_search",
    status: "confirmed",
    payload: {
      type: "flight_search",
      portal: { id: "alhind", spoken: "Alhind" },
      origin: { canonical: "CCJ", kind: "airport", spoken: "Calicut" },
      destination: { canonical: "DXB", kind: "airport", spoken: "Dubai" },
      departureDate: "2026-09-28",
      dateExpression: "tomorrow",
      timePreference: "any",
      timezone: "Asia/Kolkata",
    },
  },
  message: "Request understood. Starting now…",
  speech: {
    model: "small",
    device: "cpu",
    requestedComputeType: "int8",
    computeType: "int8",
    fallback: false,
    loadMs: 1,
  },
  timings: {},
  parserConfigured: true,
  automation: {
    status: "idle",
    taskId: "task",
    portalId: "alhind",
    actions: [],
    resultSet: null,
  },
};

function createBridge(snapshot = base) {
  let pushToTalk: ((state: "pressed" | "released") => void) | undefined;
  const value: Bridge = {
    available: true,
    initialize: vi.fn().mockResolvedValue(snapshot),
    snapshot: vi.fn().mockResolvedValue(snapshot),
    start: vi.fn(),
    stop: vi.fn(),
    handsFree: vi.fn(),
    cancel: vi.fn(),
    edit: vi.fn(),
    parse: vi.fn(),
    confirm: vi.fn(),
    resumeAutomation: vi.fn(),
    provideOtp: vi.fn(),
    enterCompanionMode: vi.fn(),
    restoreFullMode: vi.fn(),
    startAvatarDrag: vi.fn(),
    setAvatarFeedbackVisible: vi.fn(),
    subscribe: vi.fn().mockImplementation(async (_state, _error, hotkey) => {
      pushToTalk = hotkey;
      return () => {};
    }),
  };
  return {
    value,
    hotkey: (state: "pressed" | "released") => pushToTalk?.(state),
  };
}

afterEach(cleanup);

it("shows one focused assistant surface without review/demo controls", async () => {
  render(<App bridge={createBridge().value} />);
  expect(await screen.findByText(/CCJ/)).toBeTruthy();
  expect(
    screen.getByText("Search Calicut to Dubai tomorrow on Alhind"),
  ).toBeTruthy();
  expect(screen.queryByText(/Try saying/i)).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Understand request/i }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /Confirm task/i })).toBeNull();
});

it("starts on hotkey press and stops on release", async () => {
  const bridge = createBridge({
    ...base,
    stage: "idle",
    task: null,
    originalTranscript: "",
    transcript: "",
  });
  render(<App bridge={bridge.value} />);
  await screen.findByRole("button", { name: "Hold to talk" });
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
  bridge.hotkey("pressed");
  await waitFor(() => expect(bridge.value.start).toHaveBeenCalledWith("auto"));
  now.mockReturnValue(2_000);
  bridge.hotkey("released");
  await waitFor(() => expect(bridge.value.stop).toHaveBeenCalled());
  expect(bridge.value.handsFree).not.toHaveBeenCalled();
  now.mockRestore();
});

it("switches a quick tap to hands-free and stops on the next tap", async () => {
  const bridge = createBridge({
    ...base,
    stage: "idle",
    task: null,
    originalTranscript: "",
    transcript: "",
  });
  render(<App bridge={bridge.value} />);
  await screen.findByRole("button", { name: "Hold to talk" });
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
  bridge.hotkey("pressed");
  now.mockReturnValue(1_100);
  bridge.hotkey("released");
  await waitFor(() => expect(bridge.value.handsFree).toHaveBeenCalled());
  expect(bridge.value.stop).not.toHaveBeenCalled();
  expect(await screen.findByRole("button", { name: "Tap to stop" })).toBeTruthy();
  bridge.hotkey("pressed");
  await waitFor(() => expect(bridge.value.stop).toHaveBeenCalled());
  bridge.hotkey("released");
  expect(bridge.value.start).toHaveBeenCalledTimes(1);
  now.mockRestore();
});

it("keeps confirmation only for consequential tasks", async () => {
  const review = structuredClone(base);
  review.stage = "awaiting_confirmation";
  review.task!.status = "review";
  review.message = "Sending this message needs confirmation.";
  const bridge = createBridge(review);
  render(<App bridge={bridge.value} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Confirm action" }),
  );
  await waitFor(() => expect(bridge.value.confirm).toHaveBeenCalledWith(4));
});

it("shows extracted results", async () => {
  const results = structuredClone(base);
  results.stage = "results";
  results.automation.resultSet = {
    sourceUrl: "https://agents.example.test/SearchResult/1",
    observedAt: "2026-09-27T12:01:00Z",
    results: [
      {
        airline: "FlyNas",
        flightNumber: "XY-328",
        departure: "09:10",
        arrival: "16:10",
        price: 28424,
        currency: "INR",
        portalId: "alhind",
        offerRef: null,
        itineraryKey: "CCJ|DXB|2026-10-01|XY-328|09:10",
        origin: "CCJ",
        destination: "DXB",
        departureDate: "2026-10-01",
        flightNumbers: ["XY-328"],
        marketingAirline: "FlyNas",
        operatingAirlines: [],
        durationMinutes: null,
        stops: 0,
        cabin: "Economy",
        fareFamily: null,
        refundable: null,
        baggage: null,
        seatsRemaining: null,
        passengers: { adults: 1, children: 0, infants: 0 },
        priceScope: "total",
        sourceUrl: "https://agents.example.test/SearchResult/1",
        observedAt: "2026-09-27T12:01:00Z",
        missingFields: [
          "durationMinutes",
          "refundable",
          "baggage",
          "seatsRemaining",
          "fareFamily",
          "operatingAirlines",
        ],
      },
    ],
  };
  render(<App bridge={createBridge(results).value} />);
  expect(await screen.findByText("FlyNas")).toBeTruthy();
  expect(screen.getByText("INR 28,424")).toBeTruthy();
});

it("does not expose Resume as a normal workflow control", async () => {
  const waiting = structuredClone(base);
  waiting.stage = "waiting_for_user";
  render(<App bridge={createBridge(waiting).value} />);
  expect(
    (await screen.findAllByText("Waiting for you")).length,
  ).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: /Resume/i })).toBeNull();
});

it("sends an OTP through the dedicated bridge and clears the input without changing the transcript", async () => {
  const waiting = structuredClone(base);
  waiting.stage = 'waiting_for_user';
  waiting.automation.portalId = 'flycreative';
  waiting.message = 'FlyCreative requires a four-character OTP.';
  const bridge = createBridge(waiting).value;
  render(<App bridge={bridge} />);
  const input = await screen.findByLabelText('One-time code');
  fireEvent.change(input, { target: { value: 'A1B2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Fill OTP only' }));
  await waitFor(() => expect(bridge.provideOtp).toHaveBeenCalledWith(waiting.task!.id, 'A1B2', false));
  expect((input as HTMLInputElement).value).toBe('');
  expect(bridge.edit).not.toHaveBeenCalled();
  expect(bridge.parse).not.toHaveBeenCalled();
});
