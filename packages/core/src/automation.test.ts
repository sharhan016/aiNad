import { expect, it, vi } from "vitest";
import { AutomationStepController } from "./automation";
import type {
  AutomationDriver,
  DecisionProvider,
  TaskEnvelope,
} from "@ainad/contracts";

const task: TaskEnvelope = {
  id: "task",
  revision: 1,
  type: "flight_search",
  status: "confirmed",
  payload: {},
};
const observation = {
  id: "o1",
  capturedAt: new Date().toISOString(),
  facts: {},
};
const nextObservation = {
  id: "o2",
  capturedAt: new Date().toISOString(),
  facts: { origin: "CCJ" },
};

function setup(verified = true) {
  const driver: AutomationDriver = {
    observe: vi.fn().mockResolvedValue(observation),
    candidates: vi.fn().mockResolvedValue([
      {
        id: "fill-origin",
        observationId: "o1",
        description: "Fill CCJ",
        consequence: "reversible",
      },
    ]),
    execute: vi.fn().mockResolvedValue({ executionId: "e1" }),
    verify: vi.fn().mockResolvedValue({
      satisfied: verified,
      observation: nextObservation,
    }),
  };
  const decisions: DecisionProvider = {
    select: vi.fn().mockResolvedValue({
      kind: "selected",
      candidateId: "fill-origin",
      confidence: 0.95,
      probabilities: { "fill-origin": 0.98 },
    }),
  };
  return {
    driver,
    decisions,
    controller: new AutomationStepController(decisions, driver),
  };
}

it("executes and verifies an application-owned selected candidate", async () => {
  const { controller, driver, decisions } = setup();
  await expect(
    controller.run(task, new AbortController().signal),
  ).resolves.toMatchObject({
    kind: "advanced",
    candidateId: "fill-origin",
    observation: nextObservation,
  });
  expect(driver.execute).toHaveBeenCalledWith(
    "fill-origin",
    "o1",
    expect.any(AbortSignal),
  );
  expect(driver.verify).toHaveBeenCalledWith("e1", expect.any(AbortSignal));
  expect(decisions.select).not.toHaveBeenCalled();
});

it("does not execute review, stop, missing or unverified actions", async () => {
  for (const decision of [
    { kind: "review", reason: "uncertain" } as const,
    { kind: "stop", reason: "done" } as const,
    {
      kind: "selected",
      candidateId: "invented",
      confidence: 1,
      probabilities: {},
    } as const,
  ]) {
    const setupResult = setup();
    vi.mocked(setupResult.driver.candidates).mockResolvedValue([
      {
        id: "fill-origin",
        observationId: "o1",
        description: "Fill CCJ",
        consequence: "reversible",
      },
      {
        id: "stop",
        observationId: "o1",
        description: "Stop",
        consequence: "read",
      },
    ]);
    vi.mocked(setupResult.decisions.select).mockResolvedValue(decision);
    expect(
      (await setupResult.controller.run(task, new AbortController().signal))
        .kind,
    ).not.toBe("advanced");
    expect(setupResult.driver.execute).not.toHaveBeenCalled();
  }
  const failed = setup(false);
  expect(
    (await failed.controller.run(task, new AbortController().signal)).kind,
  ).toBe("review");
});

it("requests review when the driver has no safe candidates", async () => {
  const { controller, driver, decisions } = setup();
  vi.mocked(driver.candidates).mockResolvedValue([]);
  expect((await controller.run(task, new AbortController().signal)).kind).toBe(
    "review",
  );
  expect(decisions.select).not.toHaveBeenCalled();
  expect(driver.execute).not.toHaveBeenCalled();
});

it("never executes an unconfirmed task or consequential candidate", async () => {
  const unconfirmed = setup();
  expect(
    (
      await unconfirmed.controller.run(
        { ...task, status: "review" },
        new AbortController().signal,
      )
    ).kind,
  ).toBe("review");
  expect(unconfirmed.decisions.select).not.toHaveBeenCalled();

  const consequential = setup();
  vi.mocked(consequential.driver.candidates).mockResolvedValue([
    {
      id: "fill-origin",
      observationId: "o1",
      description: "Continue to booking",
      consequence: "requires_confirmation",
    },
  ]);
  expect(
    (await consequential.controller.run(task, new AbortController().signal))
      .kind,
  ).toBe("review");
  expect(consequential.driver.execute).not.toHaveBeenCalled();
});
