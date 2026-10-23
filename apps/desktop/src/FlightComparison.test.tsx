// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FlightOffer, FlightSearchSession } from "@ainad/contracts";
import { compareFlightOffers } from "@ainad/core";
import { FlightComparison } from "./FlightComparison";
afterEach(cleanup);
const offer: FlightOffer = {
  airline: "Air India Express",
  flightNumber: "IX391",
  departure: "14:10",
  arrival: "17:05",
  price: 24176,
  currency: "INR",
  portalId: "alhind",
  offerRef: null,
  itineraryKey: "flight",
  origin: "CCJ",
  destination: "DXB",
  departureDate: "2026-10-25",
  flightNumbers: ["IX391"],
  marketingAirline: "Air India Express",
  operatingAirlines: [],
  durationMinutes: 175,
  stops: 0,
  cabin: "Economy",
  fareFamily: "Standard",
  refundable: false,
  baggage: "30 KG",
  seatsRemaining: null,
  passengers: { adults: 1, children: 0, infants: 0 },
  priceScope: "total",
  sourceUrl: "https://example.test",
  observedAt: "2026-10-17T10:00:00.000Z",
  missingFields: [],
};
function session(): FlightSearchSession {
  const other = { ...offer, portalId: "flycreative" as const, price: 23500 };
  const portal = {
    status: "completed" as const,
    startedAt: offer.observedAt,
    finishedAt: offer.observedAt,
    observedAt: offer.observedAt,
    error: null,
  };
  return JSON.parse(
    JSON.stringify({
      id: "s",
      createdAt: offer.observedAt,
      updatedAt: offer.observedAt,
      criteria: {
        origin: "CCJ",
        destination: "DXB",
        departureDate: "2026-10-25",
        timezone: "Asia/Kolkata",
        timePreference: "any",
        passengers: offer.passengers,
        cabin: "Economy",
      },
      portals: {
        alhind: { ...portal, fares: [offer] },
        flycreative: { ...portal, fares: [other] },
      },
      comparison: compareFlightOffers([offer, other]),
    }),
  );
}
it("shows savings after JSON transport and switches fare tabs", () => {
  render(<FlightComparison session={session()} />);
  expect(screen.getByText("Save ₹676")).toBeTruthy();
  expect(screen.getByText("Cheapest")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Matched Flights" }), {
    key: "ArrowRight",
  });
  expect(
    screen
      .getByRole("tab", { name: "All Fares" })
      .getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "All Fares" }));
  expect(screen.getAllByText("Air India Express")).toHaveLength(3);
  expect(
    screen
      .getByRole("tab", { name: "All Fares" })
      .getAttribute("aria-selected"),
  ).toBe("true");
});
it("retains successful fares while showing the other portal failure", () => {
  const value = session();
  value.portals.flycreative = {
    ...value.portals.flycreative,
    status: "failed",
    fares: [],
    error: "Connection lost",
  };
  value.comparison = compareFlightOffers([offer]);
  render(<FlightComparison session={value} />);
  expect(screen.getByText("Partial results")).toBeTruthy();
  expect(screen.getByText("Connection lost")).toBeTruthy();
  expect(screen.getByText(/Comparison incomplete/)).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "All Fares" }));
  expect(screen.getAllByText("Air India Express")).toHaveLength(2);
});
it("shows a numeric difference when matching flight numbers have missing fare conditions", () => {
  const value = session();
  const offers = [
    offer,
    { ...offer, portalId: "flycreative" as const, price: 23500 },
  ].map((f) => ({ ...f, baggage: null }));
  value.comparison = compareFlightOffers(offers);
  render(<FlightComparison session={value} />);
  expect(screen.queryByText("Price difference only")).toBeNull();
  expect(screen.getByText("Save ₹676")).toBeTruthy();
});
it("names the portal missing the best flight only after that search completes", () => {
  const value = session();
  value.portals.flycreative.fares = [];
  value.comparison = compareFlightOffers([offer]);
  const { rerender } = render(<FlightComparison session={value} />);
  expect(screen.getByText("Flight not found in FlyCreative.")).toBeTruthy();
  value.portals.flycreative.status = "searching";
  rerender(<FlightComparison session={value} />);
  expect(screen.queryByText("Flight not found in FlyCreative.")).toBeNull();
  expect(screen.getByText("Waiting for FlyCreative results.")).toBeTruthy();
});
