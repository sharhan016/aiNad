import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import {
  FlightResultSchema,
  FlightSearchTaskSchema,
  type AutomationDriver,
  type CandidateAction,
  type FlightResult,
  type FlightResultSet,
  type FlightSearchTask,
  type Observation,
  type TaskEnvelope,
} from "@ainad/contracts";
import { normalizeFlightOffers, SafeError } from "@ainad/core";

type PrivateAction = {
  observationId: string;
  run: (signal: AbortSignal) => Promise<void>;
  verified: () => Promise<boolean>;
};

export class PlaywrightFlightSearchDriver implements AutomationDriver {
  private latestObservationId: string | null = null;
  private actions = new Map<string, PrivateAction>();
  private executions = new Map<string, PrivateAction>();

  constructor(
    private readonly page: Page,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async observe(signal: AbortSignal): Promise<Observation> {
    signal.throwIfAborted();
    const fieldsPresent =
      (await this.page.locator('[data-ainad="flight-search"]').count()) === 1;
    const blockers = await this.blockers();
    const results = fieldsPresent ? await this.readResults() : [];
    const fields = fieldsPresent
      ? {
          origin: await this.page.getByLabel("Origin").inputValue(),
          destination: await this.page.getByLabel("Destination").inputValue(),
          departureDate: await this.page
            .getByLabel("Departure date")
            .inputValue(),
        }
      : null;
    signal.throwIfAborted();
    const observation: Observation = {
      id: randomUUID(),
      capturedAt: this.now().toISOString(),
      facts: {
        page: fieldsPresent ? "flight_search" : "unsupported",
        title: (await this.page.title()).slice(0, 200),
        url: this.safeUrl(),
        fields,
        blockers,
        results,
      },
    };
    this.latestObservationId = observation.id;
    this.actions.clear();
    return observation;
  }

  async candidates(
    task: TaskEnvelope,
    observation: Observation,
  ): Promise<readonly CandidateAction[]> {
    if (observation.id !== this.latestObservationId)
      throw new SafeError("stale_observation", "Browser observation is stale.");
    const payload = FlightSearchTaskSchema.safeParse(task.payload);
    const facts = observation.facts as {
      page?: unknown;
      fields?: {
        origin?: unknown;
        destination?: unknown;
        departureDate?: unknown;
      } | null;
      blockers?: unknown;
      results?: unknown;
    };
    if (
      task.type !== "flight_search" ||
      !payload.success ||
      facts.page !== "flight_search" ||
      !facts.fields ||
      (Array.isArray(facts.blockers) && facts.blockers.length > 0) ||
      (Array.isArray(facts.results) && facts.results.length > 0)
    )
      return [];

    const taskData = payload.data;
    const wanted = {
      origin: taskData.origin.canonical,
      destination: taskData.destination.canonical,
      departureDate: taskData.departureDate,
    };
    const candidates: CandidateAction[] = [];
    this.actions.clear();
    const addFill = (
      id: string,
      label: "Origin" | "Destination" | "Departure date",
      current: unknown,
      value: string,
    ) => {
      // Field order is deterministic. Asking Jev to choose among equivalent
      // form-filling operations creates meaningless confidence variance.
      if (candidates.length > 0 || current === value) return;
      const action: CandidateAction = {
        id,
        observationId: observation.id,
        description: `Set ${label.toLowerCase()} to ${value}.`,
        consequence: "reversible",
      };
      candidates.push(action);
      this.actions.set(id, {
        observationId: observation.id,
        run: async (signal) => {
          signal.throwIfAborted();
          await this.page.getByLabel(label).fill(value, { timeout: 5000 });
        },
        verified: async () =>
          (await this.page.getByLabel(label).inputValue()) === value,
      });
    };
    addFill("fill-origin", "Origin", facts.fields.origin, wanted.origin);
    addFill(
      "fill-destination",
      "Destination",
      facts.fields.destination,
      wanted.destination,
    );
    addFill(
      "fill-departure-date",
      "Departure date",
      facts.fields.departureDate,
      wanted.departureDate,
    );
    if (!candidates.length) {
      const id = "submit-flight-search";
      candidates.push({
        id,
        observationId: observation.id,
        description: `Submit the read-only flight search from ${wanted.origin} to ${wanted.destination} on ${wanted.departureDate}.`,
        consequence: "read",
      });
      this.actions.set(id, {
        observationId: observation.id,
        run: async (signal) => {
          signal.throwIfAborted();
          await this.page
            .getByRole("button", { name: "Search flights" })
            .click({ timeout: 5000 });
        },
        verified: async () =>
          (await this.page.locator("[data-flight-result]").count()) > 0,
      });
    }
    return candidates;
  }

  async execute(
    candidateId: string,
    observationId: string,
    signal: AbortSignal,
  ): Promise<{ executionId: string }> {
    signal.throwIfAborted();
    if (observationId !== this.latestObservationId)
      throw new SafeError(
        "stale_observation",
        "Browser observation changed before execution.",
      );
    const action = this.actions.get(candidateId);
    if (!action || action.observationId !== observationId)
      throw new SafeError(
        "unknown_candidate",
        "Browser action is stale or unknown.",
      );
    await action.run(signal);
    signal.throwIfAborted();
    const executionId = randomUUID();
    this.executions.set(executionId, action);
    this.actions.clear();
    this.latestObservationId = null;
    return { executionId };
  }

  async verify(
    executionId: string,
    signal: AbortSignal,
  ): Promise<{ satisfied: boolean; observation: Observation }> {
    signal.throwIfAborted();
    const action = this.executions.get(executionId);
    if (!action)
      throw new SafeError("unknown_execution", "Browser execution is unknown.");
    this.executions.delete(executionId);
    const satisfied = await action.verified();
    return { satisfied, observation: await this.observe(signal) };
  }

  extractResults(observation: Observation): FlightResult[] {
    const value = (observation.facts as { results?: unknown }).results;
    const parsed = FlightResultSchema.array().safeParse(value);
    return parsed.success ? parsed.data : [];
  }

  extractResultSet(
    observation: Observation,
    task: FlightSearchTask,
  ): FlightResultSet {
    if (!task.portal)
      throw new Error("Portal is required for result provenance.");
    const sourceUrl = String(
      (observation.facts as { url?: unknown }).url ?? "about:blank",
    );
    const observedAt = observation.capturedAt;
    return {
      results: normalizeFlightOffers(this.extractResults(observation), task, {
        portalId: task.portal.id,
        sourceUrl,
        observedAt,
      }),
      sourceUrl,
      observedAt,
    };
  }

  private async blockers(): Promise<string[]> {
    const checks = await Promise.all([
      this.page.locator('input[type="password"]').count(),
      this.page.locator('input[autocomplete="one-time-code"]').count(),
      this.page.locator("[data-captcha]").count(),
    ]);
    return ["password", "otp", "captcha"].filter(
      (_, index) => checks[index] > 0,
    );
  }

  private async readResults(): Promise<FlightResult[]> {
    const raw = await this.page
      .locator("[data-flight-result]")
      .evaluateAll((rows) =>
        rows.map((row) => ({
          airline: row.getAttribute("data-airline") ?? "",
          flightNumber: row.getAttribute("data-flight-number") ?? "",
          departure: row.getAttribute("data-departure") ?? "",
          arrival: row.getAttribute("data-arrival") ?? "",
          price: Number(row.getAttribute("data-price")),
          currency: row.getAttribute("data-currency") ?? "",
        })),
      );
    return FlightResultSchema.array().parse(raw);
  }

  private safeUrl(): string {
    const url = this.page.url();
    if (url === "about:blank") return url;
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(
        0,
        500,
      );
    } catch {
      return "about:blank";
    }
  }
}
