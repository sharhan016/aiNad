import { expect, it, vi } from "vitest";
import type { TaskEnvelope } from "@ainad/contracts";
import { FlyCreativeAuthRunner } from "./flycreative-auth";
const payload = {
  type: "flight_search",
  portal: { id: "alhind", spoken: "Alhind" },
  origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
  destination: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
  dateExpression: "2026-10-25",
  departureDate: "2026-10-25",
  timePreference: "any",
  timezone: "Asia/Kolkata",
};
function fixture(env: NodeJS.ProcessEnv = {}) {
  const diagnostics: string[] = [],
    runner = new FlyCreativeAuthRunner(env, (s) => diagnostics.push(s));
  vi.spyOn(runner, "listen").mockResolvedValue();
  const internals = runner as unknown as {
    current: { id: string };
    peer: { write: ReturnType<typeof vi.fn> };
    receive(m: unknown): void;
  };
  internals.peer = { write: vi.fn() };
  const callbacks = {
    running: vi.fn(),
    waiting: vi.fn(),
    completed: vi.fn(),
    failed: vi.fn(),
  };
  runner.start(
    {
      id: "task",
      status: "confirmed",
      type: "flight_search",
      payload,
    } as TaskEnvelope,
    callbacks,
  );
  return {
    runner,
    internals,
    callbacks,
    diagnostics,
    packets: () => internals.peer.write.mock.calls.map(([s]) => JSON.parse(s)),
  };
}
it("uses the same native bridge, but selects Alhind authentication and its own credentials", async () => {
  const f = fixture({
    ALHIND_PORTAL_USERNAME: "test-alhind",
    ALHIND_PORTAL_PASSWORD: "alhind-secret",
    FLYCREATIVE_PORTAL_PASSWORD: "other-secret",
  });
  await Promise.resolve();
  expect(
    f.packets().find((p) => p.command === "alhind_authenticate"),
  ).toBeDefined();
  f.internals.receive({ id: f.internals.current.id, status: "login_required" });
  expect(f.packets().find((p) => p.command === "credentials")).toMatchObject({
    username: "test-alhind",
    password: "alhind-secret",
  });
  expect(JSON.stringify(f.diagnostics)).not.toContain("secret");
  f.runner.cancel();
});
it("preserves the task across manual login and accepts a six-digit spoken Alhind OTP", () => {
  const f = fixture(),
    id = f.internals.current.id;
  f.internals.receive({ id, status: "login_required" });
  expect(f.callbacks.waiting).toHaveBeenCalled();
  expect(f.packets().some((p) => p.command === "credentials")).toBe(false);
  f.internals.receive({ id, status: "waiting_otp" });
  expect(
    f.runner.provideSpokenOtp("task", "zero one two three four five"),
  ).toBe("012345");
  expect(f.packets().at(-1)).toMatchObject({
    command: "provide_otp",
    code: "012345",
    submit: true,
  });
  expect(JSON.stringify(f.diagnostics)).not.toContain("012345");
  expect(() => f.runner.provideOtp("task", "012345", true)).toThrow("waiting");
  f.runner.cancel();
});
it("submits a single Alhind search after authentication and parses snapshots with the preserved parser", () => {
  const f = fixture(),
    id = f.internals.current.id;
  f.internals.receive({ id, status: "authenticated" });
  f.internals.receive({ id, status: "authenticated" });
  expect(f.packets().filter((p) => p.command === "flight_search")).toHaveLength(
    1,
  );
  expect(f.packets().find((p) => p.command === "flight_search").task).toEqual({
    origin: "CCJ",
    destination: "DXB",
    date: "2026-10-25",
  });
  f.internals.receive({
    id,
    status: "search_completed",
    sourceUrl: "https://agents.alhind.com/SearchResult/Fixture",
    cards: [
      {
        text: "SpiceJet SG-5154 CCJ 18:40 DXB 21:10 4 Hrs 0 Min INR 21999",
        pseudoText: "",
        attributes: {
          airline: null,
          flightNumber: null,
          departure: null,
          arrival: null,
          price: null,
          currency: null,
        },
      },
    ],
  });
  expect(f.callbacks.completed).toHaveBeenCalledWith(
    ["alhind-authenticated", "alhind-search"],
    expect.objectContaining({
      results: [expect.objectContaining({ portalId: "alhind", price: 21999 })],
    }),
  );
});
it("does not accept cross-portal result provenance", () => {
  const f = fixture(),
    id = f.internals.current.id;
  f.internals.receive({ id, status: "authenticated" });
  f.internals.receive({
    id,
    status: "search_completed",
    sourceUrl: "https://www.flycreative.in/wlweb/Flight/Search",
    cards: [],
  });
  expect(f.callbacks.failed).toHaveBeenCalledOnce();
  expect(f.callbacks.completed).not.toHaveBeenCalled();
});

it("reports a page-read failure without incorrectly describing the user as signed out", () => {
  const f = fixture();
  f.internals.receive({
    id: f.internals.current.id,
    status: "page_read_failed",
  });
  expect(f.callbacks.failed).toHaveBeenCalledWith(
    expect.stringContaining("does not mean you are signed out"),
    [],
  );
});
