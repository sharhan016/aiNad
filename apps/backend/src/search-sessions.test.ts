import { describe, expect, it } from "vitest";
import type { FlightOffer, FlightSearchTask, PortalId } from "@ainad/contracts";
import { normalizeFlightOffers, compareFlightOffers } from "@ainad/core";
import { InMemorySearchSessionStore, SearchSessions } from "./search-sessions";
export const task = (
  portal: PortalId = "alhind",
  date = "2026-10-25",
): FlightSearchTask => ({
  type: "flight_search",
  portal: { id: portal, spoken: portal },
  origin: { canonical: "CCJ", spoken: "Calicut", kind: "airport" },
  destination: { canonical: "DXB", spoken: "Dubai", kind: "airport" },
  departureDate: date,
  dateExpression: null,
  timePreference: "any",
  timezone: "Asia/Kolkata",
});
export function fare(portal: PortalId = "alhind", price = 24176): FlightOffer {
  return normalizeFlightOffers(
    [
      {
        airline: "Air India Express",
        flightNumber: "IX-391",
        departure: "14:10",
        arrival: "17:05",
        currency: "INR",
        price,
        stops: 0,
        durationMinutes: 175,
        cabin: "Economy",
        baggage: "30 KG",
        fareFamily: "Standard",
        refundable: false,
      },
    ],
    task(portal),
    {
      portalId: portal,
      observedAt: "2026-10-17T10:00:00.000Z",
      sourceUrl: "https://example.test/results",
    },
  )[0];
}
const result = (portal: PortalId, price?: number) => ({
  results: [fare(portal, price)],
  sourceUrl: "https://example.test/results",
  observedAt: "2026-10-17T10:00:00.000Z",
});
describe("in-memory search sessions", () => {
  it("joins sequential portals with identical criteria and derives savings", () => {
    const sessions = new SearchSessions();
    sessions.begin("a", task());
    sessions.update("a", "completed", result("alhind"));
    const id = sessions.snapshot()!.id;
    sessions.begin("b", task("flycreative"));
    sessions.update("b", "completed", result("flycreative", 23500));
    expect(sessions.snapshot()!.id).toBe(id);
    expect(sessions.snapshot()!.comparison.rows[0].savings).toBe(676);
    expect(sessions.snapshot()!.portals.alhind.status).toBe("completed");
  });
  it("isolates changed dates and ignores stale task events", () => {
    const sessions = new SearchSessions();
    sessions.begin("a", task());
    sessions.update("a", "completed", result("alhind"));
    const old = sessions.snapshot()!.id;
    sessions.begin("b", task("flycreative", "2026-10-26"));
    sessions.update("a", "completed", result("alhind"));
    expect(sessions.snapshot()!.id).not.toBe(old);
    expect(sessions.snapshot()!.portals.alhind.fares).toEqual([]);
  });
  it.each(["origin", "destination", "timePreference", "timezone"] as const)(
    "isolates a changed %s",
    (field) => {
      const sessions = new SearchSessions();
      sessions.begin("a", task());
      sessions.update("a", "completed", result("alhind"));
      const old = sessions.snapshot()!.id,
        next = task("flycreative");
      if (field === "origin" || field === "destination")
        next[field] = { ...next[field], canonical: "COK" };
      else if (field === "timePreference") next.timePreference = "morning";
      else next.timezone = "UTC";
      sessions.begin("b", next);
      expect(sessions.snapshot()!.id).not.toBe(old);
      expect(sessions.snapshot()!.portals.alhind.fares).toEqual([]);
    },
  );
  it("starts a fresh session on a repeated completed portal", () => {
    const sessions = new SearchSessions();
    sessions.begin("a", task());
    sessions.update("a", "completed", result("alhind"));
    const id = sessions.snapshot()!.id;
    sessions.begin("b", task());
    expect(sessions.snapshot()!.id).not.toBe(id);
  });
  it("retains successful results through failure, cancellation and retry", () => {
    const sessions = new SearchSessions();
    sessions.begin("a", task());
    sessions.update("a", "completed", result("alhind"));
    sessions.begin("b", task("flycreative"));
    sessions.update("b", "failed", null, "Disconnected");
    expect(sessions.snapshot()!.portals.alhind.fares).toHaveLength(1);
    expect(sessions.snapshot()!.portals.flycreative.error).toBe("Disconnected");
    const id = sessions.snapshot()!.id;
    sessions.begin("c", task("flycreative"));
    sessions.cancel();
    expect(sessions.snapshot()!.id).toBe(id);
    expect(sessions.snapshot()!.portals.flycreative.status).toBe("cancelled");
  });
  it("rejects result provenance or criteria from another search", () => {
    const sessions = new SearchSessions();
    sessions.begin("a", task());
    sessions.update("a", "completed", result("flycreative"));
    expect(sessions.snapshot()!.portals.alhind.status).toBe("failed");
    expect(sessions.snapshot()!.comparison.rows).toEqual([]);
  });
  it("storage snapshots cannot mutate retained sessions", () => {
    const sessions = new SearchSessions(new InMemorySearchSessionStore());
    sessions.begin("a", task());
    sessions.snapshot()!.portals.alhind.status = "completed";
    expect(sessions.snapshot()!.portals.alhind.status).toBe("searching");
  });
});
describe("cross-portal matching", () => {
  it("normalizes flight numbers and clock formatting", () => {
    const other = {
      ...fare("flycreative", 23500),
      flightNumbers: ["IX 391"],
      departure: "2:10 PM",
    };
    const comparison = compareFlightOffers(
      [fare(), other],
      ["Air India Express"],
    );
    expect(comparison.rows[0]).toMatchObject({
      comparable: true,
      savings: 676,
    });
    expect(comparison.summary.lowestByPreferredAirline[0].offer.portalId).toBe(
      "flycreative",
    );
  });
  it.each(["currency", "priceScope", "passengers"] as const)(
    "does not claim savings for different %s",
    (field) => {
      const other = fare("flycreative", 23500);
      const changes = {
        baggage: "20 KG",
        fareFamily: "Flex",
        refundable: true,
        currency: "USD",
        priceScope: "per_passenger",
        passengers: { adults: 2, children: 0, infants: 0 },
        arrival: "18:05",
        stops: 1,
        durationMinutes: 235,
      };
      Object.assign(other, { [field]: changes[field] });
      expect(
        compareFlightOffers([fare(), other]).rows.every(
          (row) => row.savings === null,
        ),
      ).toBe(true);
    },
  );
  it("compares matching flight numbers even with unknown fare conditions", () => {
    const offers = [fare(), fare("flycreative", 23500)].map((f) => ({
      ...f,
      fareFamily: null,
    }));
    const row = compareFlightOffers(offers).rows[0];
    expect(row.offers).toHaveLength(2);
    expect(row.comparable).toBe(true);
    expect(row.savings).toBe(676);
  });
  it("uses the lowest listed price per portal regardless of fare labels", () => {
    const comparison = compareFlightOffers([
      fare(),
      fare("alhind", 25000),
      fare("flycreative", 23500),
      { ...fare("flycreative", 22000), fareFamily: "Light" },
    ]);
    expect(comparison.rows.find((row) => row.comparable)?.savings).toBe(2176);
    expect(comparison.summary.lowestOverall?.price).toBe(22000);
  });
});

it("matches multiple portal flights despite duration discrepancies, dates and flight-number padding", () => {
  const pairs = [
    ["SG-5154", "SG 05154", "18:40", 250, 255],
    ["IX-391", "IX0391", "14:10", 265, 260],
    ["6E-1473", "6E1473", "01:35", 240, 240],
  ] as const;
  const offers = pairs.flatMap(
    ([a, b, time, firstDuration, secondDuration]) => [
      {
        ...fare(),
        flightNumbers: [a],
        departure: time,
        durationMinutes: firstDuration,
        fareFamily: null,
      },
      {
        ...fare("flycreative", 23500),
        flightNumbers: [b],
        departure: `2026-10-25 ${time}`,
        durationMinutes: secondDuration,
        baggage: null,
      },
    ],
  );
  const rows = compareFlightOffers(offers).rows;
  expect(rows).toHaveLength(3);
  expect(
    rows.every((row) => row.offers.length === 2 && row.priceDifference === 676),
  ).toBe(true);
  expect(rows.every((row) => row.savings === 676)).toBe(true);
});
it("shows the reported Indigo price difference based on its flight number", () => {
  const first = {
    ...fare("alhind", 25771),
    flightNumbers: ["6E-1473"],
    baggage: "30 KG",
    fareFamily: null,
  };
  const second = {
    ...fare("flycreative", 23972),
    flightNumbers: ["6E1473"],
    baggage: null,
  };
  expect(compareFlightOffers([first, second]).rows[0]).toMatchObject({
    priceDifference: 1799,
    savings: 1799,
    comparable: true,
    cheapest: expect.objectContaining({ portalId: "flycreative" }),
  });
});
it("never calculates a price difference across incompatible currency, passenger or price scope", () => {
  for (const change of [
    { currency: "USD" },
    { passengers: { adults: 2, children: 0, infants: 0 } },
    { priceScope: "per_passenger" as const },
  ]) {
    const row = compareFlightOffers([
      fare(),
      { ...fare("flycreative", 23500), ...change },
    ]).rows[0];
    expect(row.priceDifference).toBeNull();
    expect(row.cheapest).toBeNull();
  }
});

it("matches by flight number even when portal arrival details differ", () => {
  const first = { ...fare(), arrival: "17:05 (+1 day)" };
  expect(
    compareFlightOffers([
      first,
      { ...fare("flycreative", 23500), arrival: "17:05 (+2 days)" },
    ]).rows[0].priceDifference,
  ).toBe(676);
  expect(
    compareFlightOffers([
      first,
      { ...fare("flycreative", 23500), arrival: "17:05 next day" },
    ]).rows[0].savings,
  ).toBe(676);
});

it("retains concurrently arriving portal results in one session and isolates their statuses",()=>{
  const sessions=new SearchSessions();sessions.begin("both",{...task(),portals:["alhind","flycreative"]});
  expect(sessions.snapshot()!.portals.alhind.status).toBe("searching");
  expect(sessions.snapshot()!.portals.flycreative.status).toBe("searching");
  sessions.update("both","completed",result("flycreative",23500),undefined,"flycreative");
  expect(sessions.snapshot()!.portals.alhind.status).toBe("searching");
  sessions.update("both","failed",null,"Disconnected","alhind");
  expect(sessions.snapshot()!.portals.flycreative.fares).toHaveLength(1);
  expect(sessions.snapshot()!.portals.alhind.status).toBe("failed");
});
