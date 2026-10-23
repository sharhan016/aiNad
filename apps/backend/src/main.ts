import { SearchSessions } from "./search-sessions";
import { createInterface } from "node:readline";
import { realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { RequestSchema, LanguageSchema, type FlightSearchTask, type Request } from "@ainad/contracts";
import {
  Controller,
  SafeError,
  flightHandler,
  openPortalHandler,
  resolvePortalName,
  InMemoryConversationMemory,
  DEFAULT_PREFERRED_AIRLINES,
  withFlightOfferSummary,
} from "@ainad/core";
import { OpenAIIntentParser } from "./openai";
import { KnownFirstIntentParser } from "./deterministic-intent";
import { CachedIntentParser } from "./intent-cache";
import { ContextualIntentParser } from "./contextual-intent";
import { PythonSpeech } from "./speech";
import { BrowserSession } from "./browser-session";
import { BrowserTaskRunner } from "./browser-runner";
import { PortalTaskRunner } from "./task-runner";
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
const defaultPortalDefinition = resolvePortalName(
  process.env.AINAD_DEFAULT_PORTAL || "alhind",
);
if (!defaultPortalDefinition)
  throw new Error(
    "AINAD_DEFAULT_PORTAL must name a portal registered by aiNad.",
  );
const defaultPortal = {
  id: defaultPortalDefinition.id,
  spoken: defaultPortalDefinition.name,
};
const preferredAirlines = (
  process.env.AINAD_PREFERRED_AIRLINES?.split(",") ?? [
    ...DEFAULT_PREFERRED_AIRLINES,
  ]
)
  .map((airline) => airline.trim())
  .filter(Boolean);
const sessions = new SearchSessions(undefined, preferredAirlines);
const snapshotWithSession = () => ({
  ...controller.state,
  searchSession: sessions.snapshot(),
});
const controller = new Controller(
  speech,
  new ContextualIntentParser(
    new KnownFirstIntentParser(
      new CachedIntentParser(
        new OpenAIIntentParser(
          process.env.OPENAI_API_KEY,
          process.env.OPENAI_MODEL,
        ),
        process.env.AINAD_INTENT_CACHE_PATH,
        `${process.env.OPENAI_MODEL || "gpt-4o-mini"}:intent-v3:schema-v1`,
      ),
      defaultPortal,
    ),
    new InMemoryConversationMemory(),
  ),
  {
    now: () => new Date(),
    timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  { emit: (event) => process.stderr.write(JSON.stringify(event) + "\n") },
  [flightHandler, openPortalHandler],
  (snapshot) => write({
    v: 1,
    event: "state",
    snapshot: { ...snapshot, searchSession: sessions.snapshot() },
  }),
  !!process.env.OPENAI_API_KEY,
);
const browser = new PortalTaskRunner(new BrowserTaskRunner(
  new BrowserSession(process.env.AINAD_BROWSER_PROFILE_DIR),
));
function automationDiagnostic(
  status: "running" | "waiting" | "completed" | "failed",
  taskType: string,
  actions: string[],
) {
  process.stderr.write(
    JSON.stringify({
      name: "automation",
      status,
      taskType,
      actionCount: actions.length,
      lastAction: actions.at(-1) ?? null,
    }) + "\n",
  );
}
function startAutomationIfReady() {
  const task = controller.state.task;
  if (
    !task ||
    task.status !== "confirmed" ||
    controller.state.automation.taskId !== task.id ||
    controller.state.automation.status !== "idle"
  )
    return;
  if (task.type === "flight_search")
    sessions.begin(task.id, task.payload as FlightSearchTask);
  const parallel = task.type === "flight_search" && new Set((task.payload as FlightSearchTask).portals).size > 1;
  browser.start(task, {
    portalUpdate: (portal,status,result,error) => sessions.update(task.id,status,result,error,portal),
    running: (actions) => {
      automationDiagnostic("running", task.type, actions);
      if (!parallel) sessions.update(task.id, "searching");
      if (!controller.isSensitiveRecording) controller.automationRunning(task.id, actions);
    },
    waiting: (message, actions, portal) => {
      automationDiagnostic("waiting", task.type, actions);
      if (!parallel) sessions.update(task.id, "waiting_for_user");
      if (!controller.isSensitiveRecording) controller.automationWaiting(task.id, message, actions, portal);
    },
    completed: (actions, resultSet) => {
      automationDiagnostic("completed", task.type, actions);
      if (!parallel) sessions.update(task.id, resultSet ? "completed" : "cancelled", resultSet);
      controller.automationCompleted(
        task.id,
        actions,
        resultSet
          ? withFlightOfferSummary(resultSet, preferredAirlines)
          : resultSet,
      );
    },
    failed: (message, actions) => {
      automationDiagnostic("failed", task.type, actions);
      if (!parallel) sessions.update(task.id, "failed", null, message);
      controller.automationFailed(task.id, message, actions);
    },
  });
}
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
        sessions.cancel();
        browser.cancel();
        await controller.initialize();
        break;
      case "snapshot":
        break;
      case "begin":
        if (controller.state.task && browser.canRecordOtp(controller.state.task.id)) {
          controller.beginSensitiveInput(LanguageSchema.parse(request.params.language));
        } else {
          sessions.cancel();
          browser.cancel();
          controller.begin(LanguageSchema.parse(request.params.language));
        }
        break;
      case "transcribe":
        audio = await ownedAudio(z.string().parse(request.params.audioPath));
        if (controller.isSensitiveRecording) {
          await controller.transcribeSensitiveInput(audio, (taskId, text) => {
            const code = browser.provideSpokenOtp(taskId, text);
            controller.showOtpPreview(taskId, code);
          });
        } else {
          await controller.transcribe(audio);
          startAutomationIfReady();
        }
        break;
      case "edit":
        sessions.cancel();
        browser.cancel();
        controller.edit(z.string().max(20000).parse(request.params.text));
        break;
      case "parse":
        sessions.cancel();
        browser.cancel();
        await controller.parse();
        startAutomationIfReady();
        break;
      case "confirm":
        controller.confirm(
          z.number().int().nonnegative().parse(request.params.revision),
        );
        startAutomationIfReady();
        break;
      case "cancel_otp_dialog":
        browser.cancelOtpDialog(z.string().parse(request.params.taskId));
        break;
      case "provide_otp":
        browser.provideOtp(z.string().parse(request.params.taskId), z.string().regex(/^[A-Za-z0-9]{4,10}$/).parse(request.params.code), z.boolean().default(false).parse(request.params.submit));
        break;
      case "resume_automation":
        browser.resume();
        break;
      case "cancel":
        sessions.cancel();
        browser.cancel();
        controller.cancel();
        break;
      case "capture_error":
        if (controller.isSensitiveRecording) { controller.abortSensitiveInput(); break; }
        sessions.cancel();
        browser.cancel();
        controller.captureError(z.string().parse(request.params.code));
        break;
      case "shutdown":
        closing = true;
        await browser.close();
        await controller.close();
        break;
    }
    write({ v: 1, id: request.id, ok: true, result: snapshotWithSession() });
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
  await browser.close();
  await controller.close();
  process.exit(0);
}
lines.on("close", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
process.stdout.on("error", () => void shutdown());
write({ v: 1, event: "ready" });
