import {
  FlightSearchTaskSchema,
  FlightResultSchema,
  type AutomationDriver,
  type FlightResultSet,
  type Observation,
  type TaskEnvelope,
} from "@ainad/contracts";
import { normalizeFlightOffers } from "@ainad/core";
import { AutomationStepController, DecisionGate, SafeError } from "@ainad/core";
import type { Page } from "playwright";
import {
  createAutomationDriver,
  validateAutomationTask,
} from "./automation-factory";
import { createDecisionProvider } from "./jev";

export interface BrowserRunCallbacks {
  running(actions: string[]): void;
  waiting(message: string, actions: string[]): void;
  completed(actions: string[], resultSet: FlightResultSet | null): void;
  failed(message: string, actions: string[]): void;
}

interface PageSource {
  page(): Promise<Page>;
  close(): Promise<void>;
}

type DriverFactory = (page: Page, task: TaskEnvelope) => AutomationDriver;
type StepRunner = {
  run(
    task: TaskEnvelope,
    signal: AbortSignal,
  ): Promise<
    | {
        kind: "advanced";
        candidateId: string;
        executionId: string;
        observation: Observation;
      }
    | {
        kind: "review" | "stop";
        reason: string;
        observation: Observation;
      }
  >;
};

/** Runs a confirmed task through bounded observe/decide/execute/verify steps. */
export class BrowserTaskRunner {
  private current:
    | {
        task: TaskEnvelope;
        callbacks: BrowserRunCallbacks;
        actions: string[];
        abort: AbortController;
        generation: number;
        waiting: boolean;
        steps: number;
      }
    | undefined;
  private generation = 0;

  constructor(
    private readonly pages: PageSource,
    private readonly createDriver: DriverFactory = (page, task) =>
      createAutomationDriver(page, task),
    private readonly createSteps: (driver: AutomationDriver) => StepRunner = (
      driver,
    ) =>
      new AutomationStepController(
        new DecisionGate(createDecisionProvider(), {
          now: () => new Date(),
          timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
        driver,
      ),
    private readonly validateTask: (task: TaskEnvelope) => unknown = (task) =>
      validateAutomationTask(task),
    private readonly maximumSteps = 12,
    private readonly maximumActiveMs = 180_000,
    private readonly manualPollMs = 1_000,
  ) {}

  start(task: TaskEnvelope, callbacks: BrowserRunCallbacks): void {
    if (task.status !== "confirmed")
      throw new SafeError(
        "automation_confirmation",
        "Confirm the task before browser automation.",
      );
    this.cancel();
    try {
      this.validateTask(task);
    } catch (error) {
      callbacks.failed(
        error instanceof SafeError
          ? error.message
          : "This task cannot be opened in the browser.",
        [],
      );
      return;
    }
    const run = {
      task: structuredClone(task),
      callbacks,
      actions: [] as string[],
      abort: new AbortController(),
      generation: ++this.generation,
      waiting: false,
      steps: 0,
    };
    this.current = run;
    callbacks.running([]);
    void this.execute(run);
  }

  resume(): void {
    const run = this.current;
    if (!run?.waiting)
      throw new SafeError(
        "automation_not_waiting",
        "No browser task is waiting for manual completion.",
      );
    run.waiting = false;
    run.abort.abort();
    run.abort = new AbortController();
    run.callbacks.running([...run.actions]);
    void this.execute(run);
  }

  cancel(): void {
    this.generation++;
    this.current?.abort.abort();
    this.current = undefined;
  }

  private async execute(run: NonNullable<BrowserTaskRunner["current"]>) {
    try {
      const page = await this.pages.page();
      this.assertCurrent(run);
      const driver = this.createDriver(page, run.task);
      const steps = this.createSteps(driver);
      const deadline = Date.now() + this.maximumActiveMs;
      let repeated = 0;
      let previous = "";
      while (run.steps < this.maximumSteps) {
        if (Date.now() > deadline)
          throw new SafeError(
            "automation_timeout",
            "The browser workflow timed out. Review the open page before retrying.",
          );
        run.steps++;
        this.assertCurrent(run);
        const outcome = await steps.run(run.task, run.abort.signal);
        this.assertCurrent(run);
        if (outcome.kind === "advanced") {
          run.actions.push(outcome.candidateId);
          run.callbacks.running([...run.actions]);
        }
        const terminal = this.terminal(outcome.observation, run.task);
        if (terminal.kind === "waiting") {
          run.waiting = true;
          run.callbacks.waiting(terminal.message, [...run.actions]);
          void this.watchForManualCompletion(run, page);
          return;
        }
        if (terminal.kind === "completed") {
          run.callbacks.completed([...run.actions], terminal.resultSet);
          this.current = undefined;
          return;
        }
        if (outcome.kind !== "advanced") {
          run.waiting = true;
          run.callbacks.waiting(
            outcome.reason ||
              "The browser needs your review before continuing.",
            [...run.actions],
          );
          return;
        }
        const fingerprint = JSON.stringify(outcome.observation.facts);
        repeated = fingerprint === previous ? repeated + 1 : 0;
        previous = fingerprint;
        if (repeated >= 2)
          throw new SafeError(
            "automation_stalled",
            "The browser stopped making progress. Review the open page and retry.",
          );
      }
      throw new SafeError(
        "automation_limit",
        "The browser reached its step limit. Review the open page before retrying.",
      );
    } catch (error) {
      if (!this.isCurrent(run) || run.abort.signal.aborted) return;
      const message =
        error instanceof SafeError
          ? error.message
          : "Browser automation failed. Review the open page and retry.";
      run.callbacks.failed(message, [...run.actions]);
      this.current = undefined;
    }
  }

  private async watchForManualCompletion(
    run: NonNullable<BrowserTaskRunner["current"]>,
    page: Page,
  ): Promise<void> {
    const signal = run.abort.signal;
    while (this.isCurrent(run) && run.waiting && !signal.aborted) {
      try {
        await this.delay(this.manualPollMs, signal);
        if (!this.isCurrent(run) || !run.waiting || signal.aborted) return;
        const observation = await this.createDriver(page, run.task).observe(
          signal,
        );
        const terminal = this.terminal(observation, run.task);
        if (terminal.kind === "waiting") continue;
        if (terminal.kind === "completed") {
          run.waiting = false;
          run.callbacks.completed([...run.actions], terminal.resultSet);
          this.current = undefined;
          return;
        }
        run.waiting = false;
        run.callbacks.running([...run.actions]);
        void this.execute(run);
        return;
      } catch {
        if (signal.aborted || !this.isCurrent(run)) return;
        // Authentication pages often navigate through transient documents.
        // Keep waiting and observe again without sending page content anywhere.
      }
    }
  }

  private delay(milliseconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(done, milliseconds);
      const cancel = () => done(new DOMException("Cancelled", "AbortError"));
      function done(error?: Error) {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve();
      }
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  private terminal(
    observation: Observation,
    task: TaskEnvelope,
  ):
    | { kind: "continue" }
    | { kind: "waiting"; message: string }
    | { kind: "completed"; resultSet: FlightResultSet | null } {
    if (task.type === "open_portal" && observation.facts.open === true)
      return { kind: "completed", resultSet: null };
    if (task.type !== "flight_search") return { kind: "continue" };
    const state = observation.facts.state;
    const blockers = Array.isArray(observation.facts.blockers)
      ? observation.facts.blockers
      : [];
    if (state === "login" || blockers.includes("authentication"))
      return {
        kind: "waiting",
        message:
          "Sign in in the aiNad browser. aiNad will continue automatically when the portal is ready.",
      };
    if (state === "otp" || blockers.includes("otp"))
      return {
        kind: "waiting",
        message:
          "Enter the OTP in the aiNad browser. aiNad will continue automatically when the portal is ready.",
      };
    if (blockers.includes("captcha"))
      return {
        kind: "waiting",
        message:
          "Complete the CAPTCHA in the aiNad browser. aiNad will continue automatically when the portal is ready.",
      };
    if (observation.facts.resultExtractionFailed === true)
      throw new SafeError(
        "result_extraction_failed",
        "Flight results are visible, but aiNad could not read their details. A local diagnostic was saved for offline replay.",
      );
    if (state === "results") {
      const parsed = FlightResultSchema.array().safeParse(
        observation.facts.results,
      );
      if (!parsed.success)
        throw new SafeError(
          "invalid_results",
          "Alhind returned results in an unsupported format.",
        );
      const sourceUrl = observation.facts.url;
      if (typeof sourceUrl !== "string")
        throw new SafeError(
          "invalid_results",
          "Alhind result provenance is unavailable.",
        );
      const flightTask = FlightSearchTaskSchema.safeParse(task.payload);
      if (!flightTask.success || !flightTask.data.portal)
        throw new SafeError(
          "invalid_results",
          "Flight result task provenance is unavailable.",
        );
      const observedAt = observation.capturedAt;
      return {
        kind: "completed",
        resultSet: {
          results: normalizeFlightOffers(parsed.data, flightTask.data, {
            portalId: flightTask.data.portal.id,
            sourceUrl,
            observedAt,
          }),
          sourceUrl,
          observedAt,
        },
      };
    }
    return { kind: "continue" };
  }

  private isCurrent(run: NonNullable<BrowserTaskRunner["current"]>) {
    return this.current === run && run.generation === this.generation;
  }

  private assertCurrent(run: NonNullable<BrowserTaskRunner["current"]>) {
    if (!this.isCurrent(run) || run.abort.signal.aborted)
      throw new DOMException("Cancelled", "AbortError");
  }

  async close(): Promise<void> {
    this.cancel();
    await this.pages.close();
  }
}
