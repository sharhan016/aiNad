import { expect, it, vi } from "vitest";
import { DecisionGate } from "./decision";
import type {
  CandidateAction,
  Decision,
  DecisionProvider,
  TaskEnvelope,
} from "@ainad/contracts";
const now = new Date("2026-09-27T12:00:00Z");
const clock = { now: () => now, timezone: () => "UTC" };
const selected: Decision = {
  kind: "selected",
  candidateId: "fill",
  confidence: 0.95,
  probabilities: { fill: 0.99 },
};
function setup(result: Decision = selected) {
  const task: TaskEnvelope = {
    id: "task",
    revision: 1,
    type: "flight_search",
    status: "confirmed",
    payload: {},
  };
  const observation = { id: "o", capturedAt: now.toISOString(), facts: {} };
  const candidates: CandidateAction[] = [
    {
      id: "fill",
      observationId: "o",
      description: "Fill origin",
      consequence: "reversible",
    },
  ];
  const select = vi.fn<DecisionProvider["select"]>().mockResolvedValue(result);
  const gate = new DecisionGate({ select }, clock);
  return {
    task,
    observation,
    candidates,
    select,
    run: () =>
      gate.select(task, observation, candidates, new AbortController().signal),
  };
}
it("accepts bounded selection from any provider", async () => {
  expect(await setup().run()).toEqual(selected);
});
it("requires confirmed task and fresh observations before calling provider", async () => {
  for (const change of ["task", "time", "candidate"] as const) {
    const s = setup();
    if (change === "task") s.task.status = "review";
    if (change === "time") s.observation.capturedAt = "2020-01-01";
    if (change === "candidate") s.candidates[0].observationId = "old";
    expect((await s.run()).kind).toBe("review");
    expect(s.select).not.toHaveBeenCalled();
  }
});
it.each([0.79, NaN, 1.1])(
  "reviews invalid or low confidence %s",
  async (confidence) => {
    expect((await setup({ ...selected, confidence }).run()).kind).toBe(
      "review",
    );
  },
);
it("rejects unknown candidates", async () => {
  expect(
    (await setup({ ...selected, candidateId: "invented" }).run()).kind,
  ).toBe("review");
});
it("confidence never authorizes consequential actions", async () => {
  const s = setup();
  s.candidates[0].consequence = "requires_confirmation";
  expect((await s.run()).kind).toBe("review");
});
it("invalidates decisions when task revision changes in flight", async () => {
  const s = setup();
  s.select.mockImplementation(async () => {
    s.task.revision++;
    return selected;
  });
  expect((await s.run()).kind).toBe("review");
});
it("rejects observation expiry while waiting", async () => {
  const s = setup();
  const gate = new DecisionGate(
    { select: s.select },
    {
      ...clock,
      now: vi
        .fn()
        .mockReturnValueOnce(now)
        .mockReturnValue(new Date(now.getTime() + 31000)),
    },
  );
  expect(
    (
      await gate.select(
        s.task,
        s.observation,
        s.candidates,
        new AbortController().signal,
      )
    ).kind,
  ).toBe("review");
});
