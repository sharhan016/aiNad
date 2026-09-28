import { describe, expect, it, vi } from "vitest";
import type {
  AutomationDriver,
  FlightSearchTask,
  Observation,
  TaskEnvelope,
} from "@ainad/contracts";
import type { Page } from "playwright";
import { SafeError } from "@ainad/core";
import { BrowserTaskRunner, type BrowserRunCallbacks } from "./browser-runner";

const payload: FlightSearchTask = {
  type: "flight_search",
  portal: { id: "alhind", spoken: "Alhind" },
  origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
  destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
  dateExpression: "tomorrow",
  departureDate: "2026-10-01",
  timePreference: "any",
  timezone: "Asia/Kolkata",
};
const task: TaskEnvelope<FlightSearchTask> = {
  id: "task",
  revision: 1,
  type: "flight_search",
  status: "confirmed",
  payload,
};
const observation = (facts: Record<string, unknown>): Observation => ({
  id: crypto.randomUUID(),
  capturedAt: new Date().toISOString(),
  facts,
});

describe("BrowserTaskRunner", () => {
  it("reports an invalid task without launching Chromium", () => {
    const pages = { page: vi.fn(), close: vi.fn() };
    const callbacks: BrowserRunCallbacks = {
      running: vi.fn(),
      waiting: vi.fn(),
      completed: vi.fn(),
      failed: vi.fn(),
    };
    const runner = new BrowserTaskRunner(
      pages,
      () => ({}) as AutomationDriver,
      () => ({ run: vi.fn() }),
      () => {
        throw new SafeError(
          "portal_required",
          "Choose Alhind or FlyCreative before running the search.",
        );
      },
    );
    runner.start(task, callbacks);
    expect(callbacks.failed).toHaveBeenCalledWith(
      "Choose Alhind or FlyCreative before running the search.",
      [],
    );
    expect(pages.page).not.toHaveBeenCalled();
  });

  it("pauses for login and resumes from a fresh observation to results", async () => {
    const page = {} as Page;
    const pages = { page: vi.fn().mockResolvedValue(page), close: vi.fn() };
    const outcomes = [
      {
        kind: "advanced" as const,
        candidateId: "open-alhind",
        executionId: "one",
        observation: observation({
          state: "login",
          blockers: ["authentication", "password"],
        }),
      },
      {
        kind: "advanced" as const,
        candidateId: "submit-alhind-search",
        executionId: "two",
        observation: observation({
          state: "results",
          blockers: [],
          url: "https://agents.example.test/SearchResult/1",
          results: [
            {
              airline: "Air Arabia",
              flightNumber: "3L 204",
              departure: "09:10",
              arrival: "11:45",
              price: 12500,
              currency: "INR",
            },
          ],
        }),
      },
    ];
    const run = vi.fn().mockImplementation(async () => outcomes.shift()!);
    const callbacks: BrowserRunCallbacks = {
      running: vi.fn(),
      waiting: vi.fn(),
      completed: vi.fn(),
      failed: vi.fn(),
    };
    const driver = {
      observe: vi
        .fn()
        .mockResolvedValue(observation({ state: "search", blockers: [] })),
    } as unknown as AutomationDriver;
    const runner = new BrowserTaskRunner(
      pages,
      () => driver,
      () => ({ run }),
      () => undefined,
      12,
      180_000,
      1,
    );
    runner.start(task, callbacks);
    await vi.waitFor(() =>
      expect(callbacks.waiting).toHaveBeenCalledWith(
        expect.stringContaining("Sign in"),
        ["open-alhind"],
      ),
    );
    await vi.waitFor(() => expect(callbacks.completed).toHaveBeenCalled());
    expect(callbacks.completed).toHaveBeenCalledWith(
      ["open-alhind", "submit-alhind-search"],
      expect.objectContaining({
        sourceUrl: "https://agents.example.test/SearchResult/1",
        results: [expect.objectContaining({ flightNumber: "3L 204" })],
      }),
    );
    expect(pages.page).toHaveBeenCalledTimes(2);
    expect(driver.observe).toHaveBeenCalled();
    expect(callbacks.failed).not.toHaveBeenCalled();
  });

  it("drops a late browser outcome after cancellation", async () => {
    let finish!: (value: any) => void;
    const delayed = new Promise((resolve) => (finish = resolve));
    const callbacks: BrowserRunCallbacks = {
      running: vi.fn(),
      waiting: vi.fn(),
      completed: vi.fn(),
      failed: vi.fn(),
    };
    const runner = new BrowserTaskRunner(
      { page: vi.fn().mockResolvedValue({} as Page), close: vi.fn() },
      () => ({}) as AutomationDriver,
      () => ({ run: vi.fn().mockReturnValue(delayed) }),
      () => undefined,
    );
    runner.start(task, callbacks);
    await Promise.resolve();
    runner.cancel();
    finish({
      kind: "advanced",
      candidateId: "late",
      executionId: "late",
      observation: observation({ state: "results", url: "x", results: [] }),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(callbacks.completed).not.toHaveBeenCalled();
    expect(callbacks.failed).not.toHaveBeenCalled();
  });

  it("reports visible-but-unreadable fares as extraction failure", async () => {
    const callbacks: BrowserRunCallbacks = {
      running: vi.fn(),
      waiting: vi.fn(),
      completed: vi.fn(),
      failed: vi.fn(),
    };
    const runner = new BrowserTaskRunner(
      { page: vi.fn().mockResolvedValue({} as Page), close: vi.fn() },
      () => ({}) as AutomationDriver,
      () => ({
        run: vi.fn().mockResolvedValue({
          kind: "advanced",
          candidateId: "submit-alhind-search",
          executionId: "execution",
          observation: observation({
            state: "results",
            results: [],
            resultExtractionFailed: true,
          }),
        }),
      }),
      () => undefined,
    );
    runner.start(task, callbacks);
    await vi.waitFor(() => expect(callbacks.failed).toHaveBeenCalled());
    expect(callbacks.failed).toHaveBeenCalledWith(
      expect.stringContaining("could not read"),
      ["submit-alhind-search"],
    );
    expect(callbacks.completed).not.toHaveBeenCalled();
  });
});
