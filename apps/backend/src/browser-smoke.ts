import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { AutomationStepController, DecisionGate, SafeError } from "@ainad/core";
import type { FlightSearchTask, TaskEnvelope } from "@ainad/contracts";
import { createDecisionProvider } from "./jev";
import { PlaywrightFlightSearchDriver } from "./playwright-flight";
import { flightSearchFixture } from "./flight-fixture";

try {
  process.loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const cancellation = new AbortController();
process.once("SIGINT", () => cancellation.abort());
const profile = await mkdtemp(path.join(tmpdir(), "ainad-browser-smoke-"));
let context: Awaited<
  ReturnType<typeof chromium.launchPersistentContext>
> | null = null;
try {
  context = await chromium.launchPersistentContext(profile, { headless: true });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.setContent(flightSearchFixture);
  const payload: FlightSearchTask = {
    type: "flight_search",
    portal: { id: "alhind", spoken: "Alhind" },
    origin: { kind: "airport", canonical: "CCJ", spoken: "CCJ" },
    destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
    dateExpression: "2026-10-01",
    departureDate: "2026-10-01",
    timePreference: "any",
    timezone: "Asia/Kolkata",
  };
  const task: TaskEnvelope<FlightSearchTask> = {
    id: "browser-smoke",
    revision: 1,
    type: "flight_search",
    status: "confirmed",
    payload,
  };
  const driver = new PlaywrightFlightSearchDriver(page);
  const gate = new DecisionGate(createDecisionProvider(), {
    now: () => new Date(),
    timezone: () => payload.timezone,
  });
  const controller = new AutomationStepController(gate, driver);
  const actions: string[] = [];
  let resultSet = driver.extractResultSet(
    await driver.observe(cancellation.signal),
    payload,
  );
  for (let step = 0; step < 6 && resultSet.results.length === 0; step++) {
    const outcome = await controller.run(task, cancellation.signal);
    if (outcome.kind !== "advanced")
      throw new SafeError(
        "browser_smoke_review",
        `${outcome.kind}: ${outcome.reason}`,
      );
    actions.push(outcome.candidateId);
    resultSet = driver.extractResultSet(outcome.observation, payload);
  }
  if (!resultSet.results.length)
    throw new SafeError(
      "browser_smoke_stalled",
      "The controlled flight search did not produce results within six steps.",
    );
  console.log(
    JSON.stringify({
      workflow: "controlled-flight-search",
      actions,
      resultSet: { ...resultSet, sourceUrl: "local-fixture://flight-search" },
      bookingExecuted: false,
    }),
  );
} catch (error) {
  console.error(
    error instanceof SafeError
      ? error.message
      : "Controlled browser check failed.",
  );
  process.exitCode = 1;
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
