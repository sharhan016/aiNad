import { createInterface } from "node:readline";
import { realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { RequestSchema, LanguageSchema, type Request } from "@ainad/contracts";
import {
  Controller,
  SafeError,
  flightHandler,
  openPortalHandler,
} from "@ainad/core";
import { OpenAIIntentParser } from "./openai";
import { PythonSpeech } from "./speech";
try {
  process.loadEnvFile(path.join(process.cwd(), ".env"));
} catch {
  /* Developer .env is optional. */
}
const write = (message: unknown) =>
  process.stdout.write(JSON.stringify(message) + "\n");
const python =
  process.env.AINAD_PYTHON ||
  path.join(
    process.cwd(),
    "services/stt/.venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
const speech = new PythonSpeech(
  python,
  path.join(process.cwd(), "services/stt/worker.py"),
);
const controller = new Controller(
  speech,
  new OpenAIIntentParser(process.env.OPENAI_API_KEY, process.env.OPENAI_MODEL),
  {
    now: () => new Date(),
    timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  { emit: (event) => process.stderr.write(JSON.stringify(event) + "\n") },
  [flightHandler, openPortalHandler],
  (snapshot) => write({ v: 1, event: "state", snapshot }),
  !!process.env.OPENAI_API_KEY,
);
let closing = false;
async function ownedAudio(candidate: string): Promise<string> {
  const root = process.env.AINAD_AUDIO_ROOT;
  if (!root) throw new SafeError("audio_root", "Audio storage is unavailable.");
  const actual = await realpath(candidate),
    allowed = await realpath(root);
  if (
    path.dirname(actual) !== allowed ||
    !/^recording-[a-f0-9-]+\.wav$/.test(path.basename(actual))
  )
    throw new SafeError("invalid_audio", "Invalid recording reference.");
  return actual;
}
async function handle(request: Request) {
  let audio: string | undefined;
  try {
    switch (request.method) {
      case "initialize":
        await controller.initialize();
        break;
      case "snapshot":
        break;
      case "begin":
        controller.begin(LanguageSchema.parse(request.params.language));
        break;
      case "transcribe":
        audio = await ownedAudio(z.string().parse(request.params.audioPath));
        await controller.transcribe(audio);
        break;
      case "edit":
        controller.edit(z.string().max(20000).parse(request.params.text));
        break;
      case "parse":
        await controller.parse();
        break;
      case "confirm":
        controller.confirm(
          z.number().int().nonnegative().parse(request.params.revision),
        );
        break;
      case "cancel":
        controller.cancel();
        break;
      case "capture_error":
        controller.captureError(z.string().parse(request.params.code));
        break;
      case "shutdown":
        closing = true;
        await controller.close();
        break;
    }
    write({ v: 1, id: request.id, ok: true, result: controller.state });
  } catch (error) {
    write({
      v: 1,
      id: request.id,
      ok: false,
      error: {
        code: error instanceof SafeError ? error.code : "invalid_request",
        message:
          error instanceof SafeError
            ? error.message
            : "The request was invalid. Please retry.",
      },
    });
  } finally {
    if (audio) await unlink(audio).catch(() => {});
    if (closing) process.exit(0);
  }
}
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (closing) return;
  try {
    if (line.length > 100000) throw new Error();
    const request = RequestSchema.parse(JSON.parse(line));
    void handle(request);
  } catch {
    write({
      v: 1,
      id: "invalid",
      ok: false,
      error: { code: "invalid_request", message: "Invalid protocol message." },
    });
  }
});
async function shutdown() {
  if (closing) return;
  closing = true;
  await controller.close();
  process.exit(0);
}
lines.on("close", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
process.stdout.on("error", () => void shutdown());
write({ v: 1, event: "ready" });
