import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import {
  OpenPortalDraftSchema,
  type AutomationDriver,
  type CandidateAction,
  type Observation,
  type TaskEnvelope,
} from "@ainad/contracts";
import { SafeError, type ConfiguredPortal } from "@ainad/core";

type OpenAction = { observationId: string; run: () => Promise<void> };

export class PortalOpenDriver implements AutomationDriver {
  private latestObservationId: string | null = null;
  private action: OpenAction | null = null;
  private executions = new Set<string>();

  constructor(
    private readonly page: Page,
    private readonly portal: ConfiguredPortal,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async observe(signal: AbortSignal): Promise<Observation> {
    signal.throwIfAborted();
    const current = this.currentUrl();
    const observation: Observation = {
      id: randomUUID(),
      capturedAt: this.now().toISOString(),
      facts: {
        page: "portal",
        portalId: this.portal.id,
        open: current ? current.origin === this.portal.url.origin : false,
        currentOrigin: current?.origin ?? null,
      },
    };
    this.latestObservationId = observation.id;
    this.action = null;
    return observation;
  }

  async candidates(
    task: TaskEnvelope,
    observation: Observation,
  ): Promise<readonly CandidateAction[]> {
    if (observation.id !== this.latestObservationId)
      throw new SafeError("stale_observation", "Portal observation is stale.");
    const parsed = OpenPortalDraftSchema.safeParse(task.payload);
    if (
      task.type !== "open_portal" ||
      !parsed.success ||
      parsed.data.portal?.id !== this.portal.id ||
      observation.facts.open === true
    )
      return [];
    const candidate: CandidateAction = {
      id: `open-${this.portal.id}`,
      observationId: observation.id,
      description: `Open the configured ${this.portal.name} portal.`,
      consequence: "read",
    };
    this.action = {
      observationId: observation.id,
      run: () =>
        this.page
          .goto(this.portal.url.href, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          })
          .then(() => undefined),
    };
    return [candidate];
  }

  async execute(
    candidateId: string,
    observationId: string,
    signal: AbortSignal,
  ): Promise<{ executionId: string }> {
    signal.throwIfAborted();
    if (
      observationId !== this.latestObservationId ||
      candidateId !== `open-${this.portal.id}` ||
      this.action?.observationId !== observationId
    )
      throw new SafeError(
        "stale_observation",
        "Portal action is stale or unknown.",
      );
    await this.action.run();
    signal.throwIfAborted();
    const executionId = randomUUID();
    this.executions.add(executionId);
    this.action = null;
    this.latestObservationId = null;
    return { executionId };
  }

  async verify(
    executionId: string,
    signal: AbortSignal,
  ): Promise<{ satisfied: boolean; observation: Observation }> {
    if (!this.executions.delete(executionId))
      throw new SafeError("unknown_execution", "Portal execution is unknown.");
    const observation = await this.observe(signal);
    return { satisfied: observation.facts.open === true, observation };
  }

  private currentUrl(): URL | null {
    try {
      return new URL(this.page.url());
    } catch {
      return null;
    }
  }
}
