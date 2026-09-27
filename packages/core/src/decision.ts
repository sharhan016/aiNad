import type {
  CandidateAction,
  Clock,
  Decision,
  DecisionProvider,
  Observation,
  TaskEnvelope,
} from "@ainad/contracts";

/** Provider-neutral selection policy. A selection is never execution authorization. */
export class DecisionGate implements DecisionProvider {
  constructor(
    private readonly provider: DecisionProvider,
    private readonly clock: Clock,
    private readonly minimumConfidence = 0.8,
    private readonly maximumAgeMs = 30000,
  ) {
    if (
      !Number.isFinite(minimumConfidence) ||
      minimumConfidence < 0 ||
      minimumConfidence > 1 ||
      !Number.isFinite(maximumAgeMs) ||
      maximumAgeMs <= 0
    )
      throw new Error("Invalid decision policy");
  }

  async select(
    task: TaskEnvelope,
    observation: Observation,
    candidates: readonly CandidateAction[],
    signal: AbortSignal,
  ): Promise<Decision> {
    signal.throwIfAborted();
    const review = (reason: string): Decision => ({ kind: "review", reason });
    const fresh = () => {
      const age =
        this.clock.now().getTime() - Date.parse(observation.capturedAt);
      return Number.isFinite(age) && age >= 0 && age <= this.maximumAgeMs;
    };
    if (task.status !== "confirmed")
      return review("Confirm the task before requesting a decision.");
    if (!fresh()) return review("A fresh observation is required.");
    if (!candidates.length) return review("No candidates are available.");
    if (
      candidates.length > 32 ||
      new Set(candidates.map((c) => c.id)).size !== candidates.length ||
      candidates.some((c) => !c.id || c.observationId !== observation.id)
    )
      return review("Invalid or stale candidates.");
    const fingerprint = JSON.stringify({ task, observation, candidates });
    const copy = structuredClone({ task, observation, candidates });
    const decision = await this.provider.select(
      copy.task,
      copy.observation,
      copy.candidates,
      signal,
    );
    signal.throwIfAborted();
    if (
      !fresh() ||
      fingerprint !== JSON.stringify({ task, observation, candidates })
    )
      return review("Task or observation changed; request a new decision.");
    if (decision.kind !== "selected") return decision;
    const candidate = candidates.find((c) => c.id === decision.candidateId);
    if (!candidate) return review("Provider selected an unknown candidate.");
    if (
      !Number.isFinite(decision.confidence) ||
      decision.confidence < this.minimumConfidence ||
      decision.confidence > 1
    )
      return review("Decision confidence requires human review.");
    if (candidate.consequence === "requires_confirmation")
      return review(
        "This action requires separate confirmation or manual handoff.",
      );
    return decision;
  }
}
