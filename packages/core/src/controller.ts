import { randomUUID } from "node:crypto";
import type {
  Clock,
  EventSink,
  FlightResultSet,
  IntentParser,
  Language,
  Snapshot,
  SpeechToText,
  Stage,
} from "@ainad/contracts";
import type { TaskHandler } from "./task";
export class SafeError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export class Controller {
  private abort = new AbortController();
  private epoch = 0;
  private sensitiveTaskId?: string;
  private otpPreviewTimer?: ReturnType<typeof setTimeout>;
  state: Snapshot;
  constructor(
    private stt: SpeechToText,
    private parser: IntentParser,
    private clock: Clock,
    private events: EventSink,
    private handlers: TaskHandler[],
    private changed: (state: Snapshot) => void,
    parserConfigured: boolean,
  ) {
    this.state = {
      stage: "initializing",
      revision: 0,
      transcript: "",
      originalTranscript: "",
      language: "auto",
      context: null,
      task: null,
      message: "Starting local speech engine…",
      speech: null,
      timings: {},
      parserConfigured,
      automation: {
        status: "idle",
        taskId: null,
        portalId: null,
        actions: [],
        resultSet: null,
      },
    };
  }
  private publish(stage: Stage, message: string) {
    this.state = { ...this.state, stage, message };
    this.events.emit({ name: "state", stage, revision: this.state.revision });
    this.changed(structuredClone(this.state));
  }
  private invalidate() {
    clearTimeout(this.otpPreviewTimer);
    this.state = { ...this.state, otpPreview: undefined };
    this.sensitiveTaskId = undefined;
    this.abort.abort();
    this.abort = new AbortController();
    this.epoch++;
    this.state = {
      ...this.state,
      revision: this.state.revision + 1,
      task: null,
      automation: {
        status: "idle",
        taskId: null,
        portalId: null,
        actions: [],
        resultSet: null,
      },
    };
    return this.epoch;
  }
  private failed(error: unknown, epoch: number) {
    if (epoch !== this.epoch) return;
    const message =
      error instanceof SafeError
        ? error.message
        : "The operation failed. Please retry.";
    this.events.emit({
      name: "failure",
      code: error instanceof SafeError ? error.code : "operation_failed",
      revision: this.state.revision,
    });
    this.publish("error", message);
  }
  async initialize() {
    const epoch = this.invalidate();
    this.publish("initializing", "Loading local speech model…");
    try {
      const speech = await this.stt.initialize(this.abort.signal);
      if (epoch !== this.epoch) return;
      this.state = { ...this.state, speech };
      this.publish("idle", "Ready when you are.");
    } catch (e) {
      this.failed(e, epoch);
    }
  }
  showOtpPreview(taskId: string, code: string) {
    if (this.state.task?.id !== taskId || !/^[A-Za-z0-9]{4,10}$/.test(code)) return;
    clearTimeout(this.otpPreviewTimer);
    this.state = { ...this.state, otpPreview: code };
    this.changed(structuredClone(this.state));
    this.otpPreviewTimer = setTimeout(() => {
      this.state = { ...this.state, otpPreview: undefined };
      this.changed(structuredClone(this.state));
    }, 10_000); // 10 seconds
    this.otpPreviewTimer.unref?.();
  }
  get isSensitiveRecording() { return !!this.sensitiveTaskId; }
  beginSensitiveInput(language: Language) {
    if (!this.state.speech || this.state.stage !== "waiting_for_user" || !this.state.task)
      throw new SafeError("not_ready", "Wait for the OTP prompt before recording a code.");
    this.abort.abort(); this.abort = new AbortController(); this.epoch++;
    this.sensitiveTaskId = this.state.task.id;
    this.state = { ...this.state, language };
    this.publish("recording", "Listening for the one-time code… release when finished.");
  }
  abortSensitiveInput() {
    this.abort.abort(); this.abort = new AbortController(); this.epoch++;
    this.sensitiveTaskId = undefined;
    this.publish("waiting_for_user", "Code recording stopped. Hold to talk again, or enter the OTP in Chrome.");
  }
  async transcribeSensitiveInput(audioPath: string, consume: (taskId: string, text: string) => void) {
    const taskId = this.sensitiveTaskId, epoch = this.epoch;
    if (!taskId || this.state.stage !== "recording") throw new SafeError("not_recording", "No OTP recording is active.");
    this.publish("transcribing", "Recognizing the one-time code locally…");
    try {
      const result = await this.stt.transcribe(audioPath, this.state.language, this.abort.signal);
      if (epoch !== this.epoch || this.state.task?.id !== taskId) return;
      this.sensitiveTaskId = undefined;
      if (this.state.automation.status !== "waiting_for_user") return;
      this.publish("waiting_for_user", `One-time code received. Sending it to the waiting ${this.state.automation.portalId === "alhind" ? "Alhind" : "FlyCreative"} task…`);
      consume(taskId, result.text);
    } catch {
      if (epoch !== this.epoch || this.state.task?.id !== taskId) return;
      this.sensitiveTaskId = undefined;
      this.publish("waiting_for_user", this.state.automation.portalId === "alhind" ? "Could not use that code. Please hold to talk and say the complete OTP again." : "Could not use that code. Please hold to talk and say exactly four digits again.");
    }
  }
  begin(language: Language) {
    if (
      !this.state.speech ||
      ["initializing", "recording", "transcribing", "parsing"].includes(
        this.state.stage,
      )
    )
      throw new SafeError(
        "not_ready",
        "Wait until the speech engine is ready.",
      );
    this.invalidate();
    this.state = {
      ...this.state,
      transcript: "",
      originalTranscript: "",
      context: {
        capturedAt: this.clock.now().toISOString(),
        timezone: this.clock.timezone(),
      },
      language,
      timings: {},
    };
    this.publish(
      "recording",
      "Listening… release the hotkey when you’re finished.",
    );
  }
  async transcribe(path: string) {
    if (this.state.stage !== "recording")
      throw new SafeError("not_recording", "No recording is active.");
    const epoch = this.epoch;
    this.publish("transcribing", "Turning your voice into words…");
    try {
      const transcript = await this.stt.transcribe(
        path,
        this.state.language,
        this.abort.signal,
      );
      if (epoch !== this.epoch) return;
      this.state = {
        ...this.state,
        transcript: transcript.text.trim(),
        originalTranscript: transcript.text.trim(),
        timings: { transcriptionMs: transcript.inferenceMs },
      };
      if (!this.state.transcript) {
        this.publish(
          "clarification",
          "No speech detected. Please record again.",
        );
        return;
      }
      await this.parse();
    } catch (e) {
      this.failed(e, epoch);
    }
  }
  edit(text: string) {
    if (["recording", "initializing"].includes(this.state.stage))
      throw new SafeError("busy", "Finish recording first.");
    this.invalidate();
    this.state = {
      ...this.state,
      transcript: text,
      timings: { ...this.state.timings, parsingMs: undefined },
      context: this.state.context ?? {
        capturedAt: this.clock.now().toISOString(),
        timezone: this.clock.timezone(),
      },
    };
    this.publish(
      "clarification",
      "Transcript changed. Parse it again before confirming.",
    );
  }
  async parse() {
    if (["initializing", "recording"].includes(this.state.stage))
      throw new SafeError("busy", "Finish recording first.");
    const epoch = this.invalidate();
    if (!this.state.transcript.trim()) {
      this.publish("clarification", "Please record or enter a request.");
      return;
    }
    this.state.context ??= {
      capturedAt: this.clock.now().toISOString(),
      timezone: this.clock.timezone(),
    };
    this.publish("parsing", "Understanding your request…");
    const started = performance.now();
    try {
      const result = await this.parser.parse(
        this.state.transcript,
        this.state.context,
        this.abort.signal,
      );
      if (epoch !== this.epoch) return;
      this.state = {
        ...this.state,
        timings: {
          ...this.state.timings,
          parsingMs: Math.round(performance.now() - started),
        },
      };
      if (result.status !== "ready" || !result.task) {
        this.publish(
          "clarification",
          result.message || "Please clarify your request.",
        );
        return;
      }
      const handler = this.handlers.find((h) => h.type === result.task!.type);
      if (!handler) {
        this.publish("clarification", "This task type is not supported in V0.");
        return;
      }
      const check = handler.validate(result.task, this.state.context!);
      if (!check.ok) {
        this.publish("clarification", check.message);
        return;
      }
      const task = {
        id: randomUUID(),
        revision: this.state.revision,
        type: handler.type,
        status:
          handler.authorization(check.payload) === "automatic"
            ? ("confirmed" as const)
            : ("review" as const),
        payload: check.payload,
      };
      this.state = { ...this.state, task };
      if (task.status === "confirmed") {
        this.state = {
          ...this.state,
          automation: this.automationFor(task),
        };
        this.publish(
          "confirmed",
          result.message || "Request understood. Starting now…",
        );
      } else {
        this.publish(
          "awaiting_confirmation",
          "This action needs your confirmation.",
        );
      }
    } catch (e) {
      this.failed(e, epoch);
    }
  }
  confirm(revision: number) {
    if (
      this.state.stage !== "awaiting_confirmation" ||
      !this.state.task ||
      revision !== this.state.revision
    )
      throw new SafeError(
        "stale_task",
        "The request changed. Review the latest task first.",
      );
    this.state = {
      ...this.state,
      task: { ...this.state.task, status: "confirmed" },
      automation: this.automationFor(this.state.task),
    };
    this.publish("confirmed", "Task confirmed. Starting the browser…");
    return structuredClone(this.state.task!);
  }
  private automationFor(task: NonNullable<Snapshot["task"]>) {
    return {
      status: "idle" as const,
      taskId: task.id,
      portalId:
        (task.payload as { portal?: { id?: "alhind" | "flycreative" } }).portal
          ?.id ?? null,
      actions: [],
      resultSet: null,
    };
  }
  automationRunning(taskId: string, actions: string[] = []) {
    if (!this.isCurrentAutomation(taskId)) return false;
    this.state = {
      ...this.state,
      automation: { ...this.state.automation, status: "running", actions },
    };
    this.publish(
      this.state.task!.type === "open_portal" ? "opening_portal" : "searching",
      this.state.task!.type === "open_portal"
        ? "Opening the configured portal…"
        : "Searching with the understood details…",
    );
    return true;
  }
  automationWaiting(taskId: string, message: string, actions: string[], portalId?: import("@ainad/contracts").PortalId) {
    if (!this.isCurrentAutomation(taskId)) return false;
    this.state = {
      ...this.state,
      automation: {
        ...this.state.automation,
        status: "waiting_for_user",
        ...(portalId ? { portalId } : {}),
        actions,
      },
    };
    this.publish("waiting_for_user", message);
    return true;
  }
  automationCompleted(
    taskId: string,
    actions: string[],
    resultSet: FlightResultSet | null,
  ) {
    if (!this.isCurrentAutomation(taskId)) return false;
    this.state = {
      ...this.state,
      automation: {
        ...this.state.automation,
        status: "completed",
        actions,
        resultSet,
      },
    };
    this.publish(
      "results",
      resultSet
        ? resultSet.summary?.lowestOverall
          ? `Best available: ${resultSet.summary.lowestOverall.airline} · ${resultSet.summary.lowestOverall.currency} ${resultSet.summary.lowestOverall.price.toLocaleString("en-IN")}. ${resultSet.results.length} fare${resultSet.results.length === 1 ? "" : "s"} found.`
          : `Found ${resultSet.results.length} flight result${resultSet.results.length === 1 ? "" : "s"}.`
        : actions.includes("flycreative-otp-cancelled")
          ? "OTP entered and Cancel verified. Test complete; no OTP was submitted and no flight search was run."
          : actions.includes("flycreative-authenticated")
          ? "FlyCreative authentication confirmed in ordinary Chrome. No flight search was executed."
          : "Portal opened. No search was executed.",
    );
    return true;
  }
  automationFailed(taskId: string, message: string, actions: string[]) {
    if (!this.isCurrentAutomation(taskId)) return false;
    this.state = {
      ...this.state,
      automation: {
        ...this.state.automation,
        status: "failed",
        actions,
      },
    };
    this.events.emit({
      name: "failure",
      code: "automation_failed",
      revision: this.state.revision,
    });
    this.publish("error", message);
    return true;
  }
  private isCurrentAutomation(taskId: string) {
    return (
      this.state.task?.id === taskId &&
      this.state.task.status === "confirmed" &&
      this.state.automation.taskId === taskId
    );
  }
  cancel() {
    this.invalidate();
    this.publish("cancelled", "Cancelled. Nothing was executed.");
  }
  captureError(code: string) {
    this.invalidate();
    this.publish(
      "error",
      code === "microphone_disconnected"
        ? "Microphone disconnected. Reconnect it and record again."
        : code === "recording_too_short"
          ? "Recordings must be longer than 1 second. Hold to talk, or tap once and speak."
          : code === "no_speech"
            ? "aiNad didn’t hear anything. Try again."
            : "Microphone unavailable. Check your microphone permission and input device.",
    );
  }
  async close() {
    this.invalidate();
    await this.stt.close();
  }
}
