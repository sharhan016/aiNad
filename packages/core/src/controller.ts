import { randomUUID } from "node:crypto";
import type {
  Clock,
  EventSink,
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
    };
  }
  private publish(stage: Stage, message: string) {
    this.state = { ...this.state, stage, message };
    this.events.emit({ name: "state", stage, revision: this.state.revision });
    this.changed(structuredClone(this.state));
  }
  private invalidate() {
    this.abort.abort();
    this.abort = new AbortController();
    this.epoch++;
    this.state = {
      ...this.state,
      revision: this.state.revision + 1,
      task: null,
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
    this.publish("recording", "Listening. Click stop when you’re finished.");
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
      this.state = {
        ...this.state,
        task: {
          id: randomUUID(),
          revision: this.state.revision,
          type: handler.type,
          status: "review",
          payload: check.payload,
        },
      };
      this.publish(
        "awaiting_confirmation",
        "Check the details before confirming.",
      );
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
    const taskType = this.state.task.type;
    this.state = {
      ...this.state,
      task: { ...this.state.task, status: "confirmed" },
    };
    this.publish(
      "confirmed",
      taskType === "open_portal"
        ? "Task confirmed; portal not opened."
        : "Task confirmed; no search executed.",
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
        : "Microphone unavailable. Check your microphone permission and input device.",
    );
  }
  async close() {
    this.invalidate();
    await this.stt.close();
  }
}
