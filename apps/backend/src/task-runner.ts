import type {
  FlightResultSet,
  FlightSearchTask,
  PortalId,
  PortalSearchState,
  TaskEnvelope,
} from "@ainad/contracts";
import { BrowserTaskRunner, type BrowserRunCallbacks } from "./browser-runner";
import { SafeError } from "@ainad/core";
import { FlyCreativeAuthRunner } from "./flycreative-auth";
export interface PortalRunCallbacks extends BrowserRunCallbacks {
  waiting(message: string, actions: string[], portal?: PortalId): void;
  portalUpdate?(
    portal: PortalId,
    status: PortalSearchState["status"],
    result?: FlightResultSet | null,
    error?: string,
  ): void;
}
interface PortalRun {
  runner: FlyCreativeAuthRunner;
  status: "running" | "waiting" | "completed" | "failed";
  message?: string;
  result?: FlightResultSet | null;
  actions: string[];
}
/** Both active portals share one native connection, with independent task UUIDs. */
export class PortalTaskRunner {
  private active?: BrowserTaskRunner | FlyCreativeAuthRunner;
  private parallel = new Map<PortalId, PortalRun>();
  private generation = 0;
  private otpTarget?: { taskId: string; runner: FlyCreativeAuthRunner };
  constructor(
    private readonly browser: BrowserTaskRunner,
    private readonly flycreative = new FlyCreativeAuthRunner(),
  ) {}
  start(task: TaskEnvelope, callbacks: PortalRunCallbacks) {
    this.cancel();
    const payload = task.payload as FlightSearchTask;
    const portals = [
      ...new Set(
        task.type === "flight_search"
          ? (payload.portals ?? [payload.portal?.id])
          : [payload.portal?.id],
      ),
    ];
    if (portals.some((p) => p !== "flycreative" && p !== "alhind"))
      throw new SafeError("invalid_portal", "Choose Alhind or FlyCreative.");
    this.active = this.flycreative;
    if (portals.length === 1) {
      this.active.start(task, callbacks);
      return;
    }
    const generation = this.generation;
    for (const portal of portals as PortalId[])
      this.parallel.set(portal, {
        runner: this.flycreative.fork(),
        status: "running",
        actions: [],
      });
    const publish = () => {
      if (generation !== this.generation) return;
      const entries = [...this.parallel.entries()],
        values = entries.map(([, run]) => run);
      const actions = values.flatMap((run) => run.actions);
      if (
        values.every(
          (run) => run.status === "completed" || run.status === "failed",
        )
      ) {
        const results = values.flatMap((run) =>
          run.result ? [run.result] : [],
        );
        if (results.length)
          callbacks.completed(actions, {
            results: results.flatMap((result) => result.results),
            sourceUrl: results[0].sourceUrl,
            observedAt: results
              .map((r) => r.observedAt)
              .sort()
              .at(-1)!,
          });
        else
          callbacks.failed(
            entries
              .map(
                ([portal, run]) =>
                  `${portal}: ${run.message ?? "Search did not finish."}`,
              )
              .join(" "),
            actions,
          );
        return;
      }
      const waiting = entries.find(([, run]) => run.status === "waiting");
      if (waiting) callbacks.waiting(waiting[1].message!, actions, waiting[0]);
      else callbacks.running(actions);
    };
    for (const [portal, run] of this.parallel) {
      const update = (
        status: PortalSearchState["status"],
        result?: FlightResultSet | null,
        error?: string,
      ) => {
        if (generation !== this.generation) return false;
        callbacks.portalUpdate?.(portal, status, result, error);
        return true;
      };
      try {
        run.runner.start(
          {
            ...task,
            payload: {
              ...payload,
              portal: { id: portal, spoken: portal },
              portals: undefined,
            },
          },
          {
            running: (actions) => {
              if (!update("searching")) return;
              run.status = "running";
              run.actions = actions;
              publish();
            },
            waiting: (message, actions) => {
              if (!update("waiting_for_user")) return;
              run.status = "waiting";
              run.message = message;
              run.actions = actions;
              publish();
            },
            completed: (actions, result) => {
              if (!update(result ? "completed" : "cancelled", result)) return;
              run.status = "completed";
              run.actions = actions;
              run.result = result;
              publish();
            },
            failed: (message, actions) => {
              if (!update("failed", null, message)) return;
              run.status = "failed";
              run.actions = actions;
              run.message = message;
              publish();
            },
          },
        );
      } catch {
        if (update("failed", null, "Portal search could not start.")) {
          run.status = "failed";
          run.message = "Portal search could not start.";
          publish();
        }
      }
    }
  }
  private inputRunner(taskId: string, otpOnly = false) {
    if (this.otpTarget?.taskId === taskId) return this.otpTarget.runner;
    if (!this.parallel.size)
      return this.active === this.flycreative ? this.flycreative : undefined;
    // Same ordering as the visible waiting prompt; never broadcast an OTP.
    const waiting = [...this.parallel.values()].find(
      (run) => run.status === "waiting",
    );
    if (!waiting) return;
    return (
      otpOnly
        ? waiting.runner.isWaitingForOtp(taskId)
        : waiting.runner.canRecordOtp(taskId)
    )
      ? waiting.runner
      : undefined;
  }
  canRecordOtp(taskId: string) {
    if (this.otpTarget && !this.otpTarget.runner.canRecordOtp(taskId))
      this.otpTarget = undefined;
    const runner = this.inputRunner(taskId),
      ready = runner?.canRecordOtp(taskId) ?? false;
    if (ready && runner && this.parallel.size)
      this.otpTarget = { taskId, runner };
    return ready;
  }
  isWaitingForOtp(taskId: string) {
    return this.inputRunner(taskId, true)?.isWaitingForOtp(taskId) ?? false;
  }
  provideSpokenOtp(taskId: string, text: string) {
    const runner = this.inputRunner(taskId, true);
    if (!runner)
      throw new SafeError(
        "otp_not_waiting",
        "No displayed portal task is waiting for an OTP.",
      );
    try {
      return runner.provideSpokenOtp(taskId, text);
    } finally {
      this.otpTarget = undefined;
    }
  }
  provideOtp(taskId: string, code: string, submit: boolean) {
    const runner = this.inputRunner(taskId, true);
    if (!runner)
      throw new SafeError(
        "otp_not_waiting",
        "No displayed portal task is waiting for an OTP.",
      );
    runner.provideOtp(taskId, code, submit);
  }
  cancelOtpDialog(taskId: string) {
    this.inputRunner(taskId, true)?.cancelOtpDialog(taskId);
  }
  resume() {
    if (this.parallel.size) {
      for (const run of this.parallel.values())
        if (run.status === "waiting") run.runner.resume();
    } else this.active?.resume();
  }
  cancel() {
    this.generation++;
    this.active?.cancel();
    this.active = undefined;
    this.parallel.clear();
    this.otpTarget = undefined;
  }
  async close() {
    this.cancel();
    await this.flycreative.close();
    await this.browser.close();
  }
}
