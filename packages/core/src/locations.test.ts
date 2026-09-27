import { describe, expect, it } from "vitest";
import { normalizeLocation, resolveAirport } from "./locations";

describe("deterministic IATA registry", () => {
  it.each([
    ["Calicut", "CCJ"],
    ["Kozhikode", "CCJ"],
    ["കോഴിക്കോട്", "CCJ"],
    ["Dubai", "DXB"],
    ["ദുബായ്", "DXB"],
    ["Abu Dhabi", "AUH"],
    ["Cochin", "COK"],
    ["DOH", "DOH"],
  ])("resolves %s to %s", (value, iata) => {
    expect(resolveAirport(value)?.iata).toBe(iata);
  });

  it("preserves the user's wording while canonicalizing to an airport", () => {
    expect(
      normalizeLocation({
        kind: "city",
        canonical: "Kozhikode",
        spoken: "കോഴിക്കോട്",
      }),
    ).toEqual({ kind: "airport", canonical: "CCJ", spoken: "കോഴിക്കോട്" });
  });

  it("does not guess unknown cities or codes", () => {
    expect(resolveAirport("Somewhere")).toBeNull();
    expect(resolveAirport("ZZZ")).toBeNull();
  });

  it("uses preserved user wording ahead of an LLM normalization", () => {
    expect(
      normalizeLocation({
        kind: "city",
        canonical: "Dubai",
        spoken: "Abu Dhabi",
      })?.canonical,
    ).toBe("AUH");
  });
});
