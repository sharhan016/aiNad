import {
  FlightOfferSchema,
  type FlightOffer,
  type FlightOfferSummary,
  type FlightResult,
  type FlightResultSet,
  type FlightSearchTask,
  type PortalId,
} from "@ainad/contracts";

export interface OfferProvenance {
  portalId: PortalId;
  sourceUrl: string;
  observedAt: string;
}

export const DEFAULT_PREFERRED_AIRLINES = [
  "IndiGo",
  "SpiceJet",
  "Air India",
] as const;

function flightNumbers(value: string) {
  return value
    .split(",")
    .map((item) => item.trim().replace(/\s+/g, ""))
    .filter(Boolean);
}

function itineraryKey(
  task: FlightSearchTask,
  numbers: string[],
  departure: string,
) {
  return [
    task.origin.canonical.toUpperCase(),
    task.destination.canonical.toUpperCase(),
    task.departureDate,
    numbers.join("+"),
    departure.trim(),
  ].join("|");
}

export function normalizeFlightOffers(
  results: readonly FlightResult[],
  task: FlightSearchTask,
  provenance: OfferProvenance,
): FlightOffer[] {
  return results.map((result) => {
    const numbers = flightNumbers(result.flightNumber);
    const normalized = {
      ...result,
      portalId: provenance.portalId,
      offerRef: null,
      itineraryKey: itineraryKey(task, numbers, result.departure),
      origin: task.origin.canonical.toUpperCase(),
      destination: task.destination.canonical.toUpperCase(),
      departureDate: task.departureDate,
      flightNumbers: numbers,
      marketingAirline: result.airline,
      operatingAirlines: [],
      durationMinutes: result.durationMinutes ?? null,
      stops: result.stops ?? (numbers.length > 0 ? numbers.length - 1 : null),
      cabin: result.cabin ?? "Economy",
      fareFamily: result.fareFamily ?? null,
      refundable: result.refundable ?? null,
      baggage: result.baggage ?? null,
      seatsRemaining: result.seatsRemaining ?? null,
      passengers: { adults: 1, children: 0, infants: 0 },
      priceScope: "total" as const,
      sourceUrl: provenance.sourceUrl,
      observedAt: provenance.observedAt,
      missingFields: [
        !result.durationMinutes && "durationMinutes",
        result.refundable === undefined || result.refundable === null
          ? "refundable"
          : null,
        !result.baggage && "baggage",
        result.seatsRemaining === undefined || result.seatsRemaining === null
          ? "seatsRemaining"
          : null,
        !result.fareFamily && "fareFamily",
        "operatingAirlines",
      ].filter((field): field is string => !!field),
    };
    return FlightOfferSchema.parse(normalized);
  });
}

function normalizedAirline(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("en");
}

function compareOffers(left: FlightOffer, right: FlightOffer) {
  return (
    left.price - right.price ||
    (left.stops ?? Number.MAX_SAFE_INTEGER) -
      (right.stops ?? Number.MAX_SAFE_INTEGER) ||
    left.departure.localeCompare(right.departure) ||
    left.portalId.localeCompare(right.portalId) ||
    left.flightNumber.localeCompare(right.flightNumber)
  );
}

export function summarizeFlightOffers(
  offers: readonly FlightOffer[],
  preferredAirlines: readonly string[] = DEFAULT_PREFERRED_AIRLINES,
): FlightOfferSummary {
  const currencies = [...new Set(offers.map((offer) => offer.currency))];
  const comparable = currencies.length <= 1;
  const ordered = comparable ? [...offers].sort(compareOffers) : [];
  const uniquePreferences = [
    ...new Map(
      preferredAirlines
        .map((airline) => airline.trim())
        .filter(Boolean)
        .map((airline) => [normalizedAirline(airline), airline]),
    ).entries(),
  ];

  return {
    lowestOverall: ordered[0] ?? null,
    lowestByPreferredAirline: uniquePreferences.flatMap(
      ([normalizedPreference, displayAirline]) => {
        const offer = ordered.find(
          (candidate) =>
            normalizedAirline(candidate.marketingAirline) ===
            normalizedPreference,
        );
        return offer ? [{ airline: displayAirline, offer }] : [];
      },
    ),
    comparedCurrency: comparable ? (currencies[0] ?? null) : null,
    warnings: comparable
      ? []
      : ["Offers in different currencies were not compared."],
  };
}

export function withFlightOfferSummary(
  resultSet: FlightResultSet,
  preferredAirlines: readonly string[] = DEFAULT_PREFERRED_AIRLINES,
): FlightResultSet {
  return {
    ...resultSet,
    summary: summarizeFlightOffers(resultSet.results, preferredAirlines),
  };
}

// Match schedules independently of portal-specific itinerary keys and formatting.
function canonical(value: string) {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}
// This MVP matches the complete flight-number sequence within route/date.
// Portal-specific timing and fare labels do not split the same flight.
export function compareFlightOffers(
  offers: readonly FlightOffer[],
  preferredAirlines: readonly string[] = DEFAULT_PREFERRED_AIRLINES,
): import("@ainad/contracts").FlightComparison {
  const groups = new Map<string, FlightOffer[]>();
  for (const offer of offers) {
    const key = JSON.stringify([
      offer.origin,
      offer.destination,
      offer.departureDate,
      offer.flightNumbers.map((number) =>
        canonical(number).replace(/^([A-Z0-9]{2})0+(\d)/, "$1$2"),
      ),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), offer]);
  }
  const rows = [...groups.entries()].map(([id, fares]) => {
    const byPortal = [...new Set(fares.map((f) => f.portalId))].map(
      (portal) =>
        fares.filter((f) => f.portalId === portal).sort(compareOffers)[0],
    );
    const priceBasis = (f: FlightOffer) =>
      JSON.stringify([
        f.currency,
        f.priceScope,
        f.passengers.adults,
        f.passengers.children,
        f.passengers.infants,
      ]);
    const comparable =
      byPortal.length === 2 &&
      byPortal.every((f) => f.priceScope !== "unknown") &&
      new Set(byPortal.map(priceBasis)).size === 1;
    const ordered = [...byPortal].sort(compareOffers);
    const priceDifference = comparable
      ? Number((ordered.at(-1)!.price - ordered[0].price).toFixed(3))
      : null;
    return {
      id,
      offers: byPortal,
      comparable,
      reasons:
        byPortal.length < 2
          ? []
          : comparable
            ? []
            : [
                "Currency, passenger count or price basis differs; no price difference calculated.",
              ],
      cheapest: comparable ? ordered[0] : null,
      priceDifference,
      savings: priceDifference,
    };
  });
  return { rows, summary: summarizeFlightOffers(offers, preferredAirlines) };
}
