import { expect, it } from "vitest";
import type { RememberedFlight } from "@ainad/contracts";
import { InMemoryConversationMemory } from "./conversation";

const flight: RememberedFlight = {
  draft: {
    type: "flight_search",
    portal: { id: "alhind", spoken: "Alhind" },
    origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
    destination: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
    dateExpression: "2026-09-29",
    departureDate: "2026-09-29",
    timePreference: "any",
  },
  state: "validated",
  updatedAt: "2026-09-28T12:00:00Z",
  provenance: {},
};

it("expires session flight context and returns defensive copies", () => {
  const memory = new InMemoryConversationMemory(60_000);
  memory.remember(flight);
  const active = memory.context(new Date("2026-09-28T12:00:30Z"));
  active.lastFlight!.draft.origin!.canonical = "CHANGED";
  expect(
    memory.context(new Date("2026-09-28T12:00:40Z")).lastFlight!.draft.origin!
      .canonical,
  ).toBe("CCJ");
  expect(
    memory.context(new Date("2026-09-28T12:02:00Z")).lastFlight,
  ).toBeNull();
});
