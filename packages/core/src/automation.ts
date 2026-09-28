import type {
  AutomationDriver,
  AutomationStepResult,
  DecisionProvider,
  TaskEnvelope,
} from "@ainad/contracts";

/** Runs exactly one bounded observe/decide/execute/verify cycle. */
export class AutomationStepController {
  constructor(
    private readonly decisions: DecisionProvider,
    private readonly driver: AutomationDriver,
  ) {}

  async run(
    task: TaskEnvelope,
    signal: AbortSignal,
  ): Promise<AutomationStepResult> {
    signal.throwIfAborted();
    const observation = await this.driver.observe(signal);
    if (task.status !== "confirmed") {
      return {
        kind: "review",
        reason: "Confirm the task before browser automation.",
        observation,
      };
    }
    const candidates = await this.driver.candidates(task, observation);
    if (!candidates.length) {
      return {
        kind: "review",
        reason: "No safe browser action is available.",
        observation,
      };
    }
    const soleCandidate = candidates.length === 1 ? candidates[0] : null;
    if (soleCandidate?.consequence === "requires_confirmation") {
      return {
        kind: "review",
        reason:
          "This browser action requires separate confirmation or manual handoff.",
        observation,
      };
    }
    const decision = soleCandidate
      ? {
          kind: "selected" as const,
          candidateId: soleCandidate.id,
          confidence: 1,
          probabilities: { [soleCandidate.id]: 1 },
        }
      : await this.decisions.select(task, observation, candidates, signal);
    if (decision.kind !== "selected") return { ...decision, observation };
    const candidate = candidates.find(
      (item) => item.id === decision.candidateId,
    );
    if (!candidate || candidate.observationId !== observation.id) {
      return {
        kind: "review",
        reason: "The selected browser action is stale or unknown.",
        observation,
      };
    }
    if (candidate.consequence === "requires_confirmation") {
      return {
        kind: "review",
        reason:
          "This browser action requires separate confirmation or manual handoff.",
        observation,
      };
    }
    const { executionId } = await this.driver.execute(
      candidate.id,
      observation.id,
      signal,
    );
    const verification = await this.driver.verify(executionId, signal);
    if (!verification.satisfied) {
      return {
        kind: "review",
        reason: "The browser action could not be verified.",
        observation: verification.observation,
      };
    }
    return {
      kind: "advanced",
      candidateId: candidate.id,
      executionId,
      observation: verification.observation,
    };
  }
}
