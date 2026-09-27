// @vitest-environment jsdom
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { App } from "./App";
import type { Bridge } from "./bridge";
import type { Snapshot } from "@ainad/contracts";
const base: Snapshot = {
  stage: "awaiting_confirmation",
  revision: 4,
  transcript: "Search CCJ to AUH tomorrow",
  originalTranscript: "Search CCJ to AUH tomorrow",
  language: "auto",
  context: { capturedAt: "2026-09-27T12:00:00Z", timezone: "Asia/Kolkata" },
  task: {
    id: "task",
    revision: 4,
    type: "flight_search",
    status: "review",
    payload: {
      type: "flight_search",
      portal: null,
      origin: { canonical: "CCJ", kind: "airport", spoken: "CCJ" },
      destination: { canonical: "AUH", kind: "airport", spoken: "AUH" },
      departureDate: "2026-09-28",
      dateExpression: "tomorrow",
      timePreference: "any",
      timezone: "Asia/Kolkata",
    },
  },
  message: "Check the details before confirming.",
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
};
function bridge(): Bridge {
  return {
    available: true,
    initialize: vi.fn().mockResolvedValue(base),
    snapshot: vi.fn().mockResolvedValue(base),
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
    edit: vi.fn().mockResolvedValue(base),
    parse: vi.fn(),
    confirm: vi.fn(),
    subscribe: vi.fn().mockResolvedValue(() => {}),
  };
}
afterEach(cleanup);
it("renders canonical route and explicit no-execution boundary", async () => {
  render(<App bridge={bridge()} />);
  await screen.findByText("CCJ");
  expect(screen.getByText(/confirmation does not run a search/)).toBeTruthy();
});
it("editing immediately disables confirmation and invalidates backend task", async () => {
  const b = bridge();
  render(<App bridge={b} />);
  await screen.findByText("CCJ");
  fireEvent.change(screen.getByLabelText("YOUR WORDS"), {
    target: { value: "Dubai ലേക്ക് tomorrow flights നോക്ക്" },
  });
  expect(
    (screen.getByRole("button", { name: "Confirm task" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await waitFor(() =>
    expect(b.edit).toHaveBeenCalledWith("Dubai ലേക്ക് tomorrow flights നോക്ക്"),
  );
  expect(screen.queryByText("CCJ")).toBeNull();
});
it("confirms the displayed revision", async () => {
  const b = bridge();
  render(<App bridge={b} />);
  await screen.findByText("CCJ");
  fireEvent.click(screen.getByRole("button", { name: "Confirm task" }));
  await waitFor(() => expect(b.confirm).toHaveBeenCalledWith(4));
});
it("browser preview never pretends recording is available", () => {
  const b = bridge();
  b.available = false;
  render(<App bridge={b} />);
  expect(
    (
      screen.getByRole("button", {
        name: "Record a request",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(b.initialize).not.toHaveBeenCalled();
});

it("reviews an open-portal task by canonical portal name", async () => {
  const b = bridge();
  const open = structuredClone(base);
  open.task = {
    id: "open",
    revision: 4,
    type: "open_portal",
    status: "review",
    payload: {
      type: "open_portal",
      portal: { id: "flycreative", spoken: "Fly Creative" },
    },
  };
  b.snapshot = vi.fn().mockResolvedValue(open);
  render(<App bridge={b} />);
  expect(await screen.findByText("FlyCreative")).toBeTruthy();
  expect(screen.getByText(/Fly Creative · configured URL/)).toBeTruthy();
});
