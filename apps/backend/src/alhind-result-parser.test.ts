import { describe, expect, it } from "vitest";
import { parseAlhindResultCard } from "./alhind-result-parser.js";

describe("parseAlhindResultCard", () => {
  it("extracts the comparison fields visible on an Alhind result card", () => {
    const result = parseAlhindResultCard({
      text: [
        "SpiceJet SG-5154",
        "Kozhikode (CCJ) 18:40 Thu Oct 1, 2026",
        "4 Hrs 0 Min 30 KG",
        "Dubai (DXB) 21:10 Thu Oct 1, 2026",
        "NonRefundable 2 Seats left ₹21999.00",
      ].join(" "),
      pseudoText: "",
      attributes: {
        airline: null,
        flightNumber: null,
        departure: null,
        arrival: null,
        price: null,
        currency: null,
      },
    });

    expect(result).toMatchObject({
      airline: "SpiceJet",
      flightNumber: "SG-5154",
      departure: "18:40",
      arrival: "21:10",
      price: 21_999,
      currency: "INR",
      durationMinutes: 240,
      refundable: false,
      baggage: "30 KG",
      seatsRemaining: 2,
    });
  });

  it("combines trusted data attributes with metadata from visible text", () => {
    const result = parseAlhindResultCard({
      text: "Direct 1 Stop Refundable 25 Kilograms 4 Seats left 5 Hrs 30 Min",
      pseudoText: "",
      attributes: {
        airline: "IndiGo",
        flightNumber: "6E-153,6E-1485",
        departure: "07:45",
        arrival: "10:25",
        price: "22,977",
        currency: "INR",
      },
    });

    expect(result).toMatchObject({
      airline: "IndiGo",
      price: 22_977,
      durationMinutes: 330,
      stops: 1,
      refundable: true,
      baggage: "25 Kilograms",
      seatsRemaining: 4,
    });
  });
});
