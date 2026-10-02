import { describe, expect, it } from "vitest";
import type { FlightSearchTask } from "@ainad/contracts";
import { normalizeFlightOffers, summarizeFlightOffers } from "./offers.js";

const task: FlightSearchTask = {
  type: "flight_search",
  portal: { id: "alhind", spoken: "Alhind" },
  origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
  destination: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
  dateExpression: "tomorrow",
  departureDate: "2026-10-01",
  timePreference: "any",
  timezone: "Asia/Kolkata",
};

describe("normalizeFlightOffers", () => {
  it("adds comparable itinerary, passenger, and provenance fields", () => {
    const [offer] = normalizeFlightOffers(
      [
        {
          airline: "SpiceJet",
          flightNumber: "SG-5154",
          departure: "18:40",
          arrival: "21:10",
          price: 21_999,
          currency: "INR",
          durationMinutes: 240,
          stops: 0,
          cabin: "Economy",
          fareFamily: null,
          refundable: false,
          baggage: "30 KG",
          seatsRemaining: 2,
        },
      ],
      task,
      {
        portalId: "alhind",
        sourceUrl: "https://agents.alhind.com/AirSearch/SearchResult/example",
        observedAt: "2026-09-29T12:00:00.000Z",
      },
    );

    expect(offer).toMatchObject({
      portalId: "alhind",
      itineraryKey: "CCJ|DXB|2026-10-01|SG-5154|18:40",
      origin: "CCJ",
      destination: "DXB",
      departureDate: "2026-10-01",
      flightNumbers: ["SG-5154"],
      marketingAirline: "SpiceJet",
      passengers: { adults: 1, children: 0, infants: 0 },
      priceScope: "total",
      observedAt: "2026-09-29T12:00:00.000Z",
    });
    expect(offer.missingFields).toEqual(["fareFamily", "operatingAirlines"]);
  });

  it("keeps unavailable data explicit and infers a connection from segments", () => {
    const [offer] = normalizeFlightOffers(
      [
        {
          airline: "IndiGo",
          flightNumber: "6E-153, 6E-1485",
          departure: "07:45",
          arrival: "10:25",
          price: 22_977,
          currency: "INR",
        },
      ],
      task,
      {
        portalId: "alhind",
        sourceUrl: "https://agents.alhind.com/results",
        observedAt: "2026-09-29T12:00:00.000Z",
      },
    );

    expect(offer.flightNumbers).toEqual(["6E-153", "6E-1485"]);
    expect(offer.stops).toBe(1);
    expect(offer.durationMinutes).toBeNull();
    expect(offer.refundable).toBeNull();
    expect(offer.missingFields).toContain("durationMinutes");
  });
});

describe("summarizeFlightOffers", () => {
  const offers = normalizeFlightOffers(
    [
      {
        airline: "IndiGo",
        flightNumber: "6E-100",
        departure: "08:00",
        arrival: "12:00",
        price: 23_000,
        currency: "INR",
        stops: 0,
      },
      {
        airline: "SpiceJet",
        flightNumber: "SG-200",
        departure: "18:00",
        arrival: "22:00",
        price: 21_000,
        currency: "INR",
        stops: 0,
      },
      {
        airline: "IndiGo",
        flightNumber: "6E-300",
        departure: "10:00",
        arrival: "16:00",
        price: 22_000,
        currency: "INR",
        stops: 1,
      },
    ],
    task,
    {
      portalId: "alhind",
      sourceUrl: "https://agents.alhind.com/results",
      observedAt: "2026-09-29T12:00:00.000Z",
    },
  );

  it("selects the cheapest overall and cheapest preferred-airline offers", () => {
    const summary = summarizeFlightOffers(offers, [
      "IndiGo",
      "SpiceJet",
      "Air India",
    ]);

    expect(summary.lowestOverall?.flightNumber).toBe("SG-200");
    expect(summary.lowestByPreferredAirline).toEqual([
      expect.objectContaining({
        airline: "IndiGo",
        offer: expect.objectContaining({ flightNumber: "6E-300" }),
      }),
      expect.objectContaining({
        airline: "SpiceJet",
        offer: expect.objectContaining({ flightNumber: "SG-200" }),
      }),
    ]);
    expect(summary.comparedCurrency).toBe("INR");
  });

  it("does not compare prices across currencies", () => {
    const mixed = [offers[0], { ...offers[1], currency: "AED", price: 900 }];
    const summary = summarizeFlightOffers(mixed);

    expect(summary.lowestOverall).toBeNull();
    expect(summary.lowestByPreferredAirline).toEqual([]);
    expect(summary.warnings).toEqual([
      "Offers in different currencies were not compared.",
    ]);
  });
});
