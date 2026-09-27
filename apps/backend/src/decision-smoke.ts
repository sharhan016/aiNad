import { DecisionGate, SafeError } from "@ainad/core";
import { createDecisionProvider } from "./jev";

// Explicit developer probe: one paid request with synthetic state, no driver.
try {
  process.loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const cancellation = new AbortController();
process.once("SIGINT", () => cancellation.abort());
try {
  const gate = new DecisionGate(createDecisionProvider(), {
    now: () => new Date(),
    timezone: () => "UTC",
  });
  const decision = await gate.select(
    {
      id: "smoke",
      revision: 1,
      type: "flight_search",
      status: "confirmed",
      payload: {
        origin: { kind: "airport", canonical: "CCJ" },
        destination: { kind: "airport", canonical: "AUH" },
        departureDate: "2026-10-01",
      },
    },
    {
      id: "smoke-observation",
      capturedAt: new Date().toISOString(),
      facts: {
        page: "Synthetic flight search form",
        origin: "",
        destination: "",
        date: "",
      },
    },
    [
      {
        id: "fill-origin",
        observationId: "smoke-observation",
        description: "Enter CCJ in the empty origin field.",
        consequence: "reversible",
      },
    ],
    cancellation.signal,
  );
  console.log(JSON.stringify({ decision, executed: false }));
} catch (error) {
  console.error(
    error instanceof SafeError
      ? error.message
      : "Decision check failed or was cancelled.",
  );
  process.exitCode = 1;
}
