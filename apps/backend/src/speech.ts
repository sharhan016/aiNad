import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import {
  SpeechInfoSchema,
  TranscriptSchema,
  type Language,
  type SpeechInfo,
  type SpeechToText,
  type Transcript,
} from "@ainad/contracts";
import { SafeError } from "@ainad/core";
export function workerEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {
    PYTHONUNBUFFERED: "1",
    PYTHONIOENCODING: "utf-8",
  };
  for (const key of [
    "PATH",
    "HOME",
    "USERPROFILE",
    "SYSTEMROOT",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "HF_HOME",
  ])
    if (env[key]) safe[key] = env[key];
  for (const [key, value] of Object.entries(env))
    if (key.startsWith("AINAD_STT_") || key === "AINAD_AUDIO_ROOT")
      safe[key] = value;
  return safe;
}
export class PythonSpeech implements SpeechToText {
  private child?: ChildProcessWithoutNullStreams;
  private info?: SpeechInfo;
  private pending = new Map<
    string,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  constructor(
    private python: string,
    private script: string,
    private env: NodeJS.ProcessEnv = process.env,
  ) {}
  private start() {
    if (this.child) return;
    const child = spawn(this.python, ["-u", this.script], {
      stdio: "pipe",
      windowsHide: true,
      env: workerEnvironment(this.env),
    });
    this.child = child;
    const fail = () => {
      if (this.child !== child) return;
      this.child = undefined;
      this.info = undefined;
      for (const request of this.pending.values())
        request.reject(
          new SafeError(
            "worker_exit",
            "The speech worker stopped. Retry to reload the model.",
          ),
        );
      this.pending.clear();
    };
    child.on("error", fail);
    child.on("exit", fail);
    // Never forward third-party diagnostics: they can contain local paths or input data.
    child.stderr.on("data", () => {});
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      try {
        if (line.length > 1_000_000) throw new Error();
        const msg = JSON.parse(line);
        if (
          msg.v !== 1 ||
          typeof msg.id !== "string" ||
          typeof msg.ok !== "boolean"
        )
          throw new Error();
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.result);
        else
          p.reject(
            new SafeError(
              "speech_failed",
              msg.error?.code === "model_load_failed"
                ? "Could not load the speech model. Check model configuration and download access."
                : msg.error?.code === "invalid_audio"
                  ? "The recording could not be read. Please record again."
                  : "Speech recognition failed. Check your speech configuration and retry.",
            ),
          );
      } catch {
        this.stop(
          new SafeError(
            "worker_protocol",
            "The speech worker returned an invalid message. Retry to restart it.",
          ),
        );
      }
    });
  }
  private stop(reason: Error) {
    const child = this.child;
    this.child = undefined;
    this.info = undefined;
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
    child?.stdin.end();
    child?.kill();
  }
  private request(
    method: string,
    params: unknown,
    signal: AbortSignal,
    timeout: number,
  ): Promise<unknown> {
    if (signal.aborted)
      return Promise.reject(new SafeError("cancelled", "Cancelled."));
    this.start();
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const abort = () => this.stop(new SafeError("cancelled", "Cancelled."));
      const timer = setTimeout(
        () =>
          this.stop(
            new SafeError(
              "speech_timeout",
              "Speech processing timed out. Retry or select a smaller model.",
            ),
          ),
        timeout,
      );
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      };
      this.pending.set(id, {
        resolve: (v) => {
          cleanup();
          resolve(v);
        },
        reject: (e) => {
          cleanup();
          reject(e);
        },
      });
      signal.addEventListener("abort", abort, { once: true });
      this.child!.stdin.write(
        JSON.stringify({ v: 1, id, method, params }) + "\n",
        (error) => {
          if (error)
            this.stop(
              new SafeError(
                "worker_write",
                "Could not communicate with the speech worker.",
              ),
            );
        },
      );
    });
  }
  async initialize(signal: AbortSignal): Promise<SpeechInfo> {
    if (this.info) return this.info;
    this.info = SpeechInfoSchema.parse(
      await this.request("initialize", {}, signal, 600000),
    );
    return this.info;
  }
  async transcribe(
    audioPath: string,
    language: Language,
    signal: AbortSignal,
  ): Promise<Transcript> {
    await this.initialize(signal);
    return TranscriptSchema.parse(
      await this.request("transcribe", { audioPath, language }, signal, 120000),
    );
  }
  async close() {
    this.stop(new SafeError("shutdown", "Speech worker stopped."));
  }
}
