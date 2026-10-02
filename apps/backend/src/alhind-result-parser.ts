import { FlightResultSchema, type FlightResult } from "@ainad/contracts";

export interface AlhindResultCard {
  text: string;
  pseudoText: string;
  attributes: {
    airline: string | null;
    flightNumber: string | null;
    departure: string | null;
    arrival: string | null;
    price: string | null;
    currency: string | null;
  };
}

const AIRLINES = [
  "Air India Express",
  "Air India",
  "IndiGo",
  "SpiceJet",
  "Akasa Air",
  "Emirates",
  "Qatar Airways",
  "Etihad Airways",
  "Air Arabia",
  "FlyNas",
  "Flydubai",
  "Gulf Air",
  "Oman Air",
  "Saudia",
] as const;

export function parseAlhindResultCard(
  card: AlhindResultCard,
): FlightResult | null {
  const text = card.text.normalize("NFKC").replace(/\s+/g, " ").trim();
  const combined = `${text} ${card.pseudoText}`;
  const currencyPrices = [
    ...combined.matchAll(/(?:₹|INR|)\s*([\d,]+(?:\.\d{1,2})?)/gi),
  ].map((match) => Number(match[1].replace(/,/g, "")));
  const decimalPrices = [...text.matchAll(/\b([\d,]{4,9}\.\d{2})\b/g)]
    .map((match) => Number(match[1].replace(/,/g, "")))
    .filter((value) => value >= 1000);
  const prices = currencyPrices.length ? currencyPrices : decimalPrices;
  const flight =
    /\b([A-Z0-9]{2,3}[-\s]?\d{1,4}(?:\s*,\s*[A-Z0-9]{2,3}[-\s]?\d{1,4})*)\b/.exec(
      text,
    );
  const times = [...text.matchAll(/\b(\d{1,2}:\d{2})\b/g)].map(
    (match) => match[1],
  );
  const airline = AIRLINES.find((value) =>
    text.toLocaleLowerCase("en").includes(value.toLocaleLowerCase("en")),
  );
  const duration =
    /\b(?:(\d+)\s*D(?:ays?)?\s*)?(?:(\d+)\s*Hrs?\s*)?(?:(\d+)\s*Min(?:s|utes?)?)\b/i.exec(
      text,
    );
  const durationMinutes = duration
    ? Number(duration[1] ?? 0) * 1440 +
      Number(duration[2] ?? 0) * 60 +
      Number(duration[3] ?? 0)
    : null;
  const stop = /\b(\d+)\s*Stops?\b/i.exec(text);
  const baggage = /\b(\d+(?:\.\d+)?\s*(?:KG|Kilograms?))\b/i.exec(text);
  const seats = /\b(\d+)\s*Seats?\s*left\b/i.exec(text);
  const refundable = /\bNon\s*Refundable\b/i.test(text)
    ? false
    : /\bRefundable\b/i.test(text)
      ? true
      : null;
  const parsed = FlightResultSchema.safeParse({
    airline: card.attributes.airline ?? airline,
    flightNumber:
      card.attributes.flightNumber ?? flight?.[1].replace(/\s+/g, ""),
    departure: card.attributes.departure ?? times[0],
    arrival: card.attributes.arrival ?? times[1],
    price:
      card.attributes.price === null
        ? prices.length > 0
          ? Math.min(...prices)
          : Number.NaN
        : Number(card.attributes.price.replace(/,/g, "")),
    currency: card.attributes.currency ?? "INR",
    durationMinutes:
      durationMinutes && durationMinutes > 0 ? durationMinutes : null,
    stops: stop ? Number(stop[1]) : null,
    cabin: "Economy",
    fareFamily: null,
    refundable,
    baggage: baggage?.[1] ?? null,
    seatsRemaining: seats ? Number(seats[1]) : null,
  });
  return parsed.success ? parsed.data : null;
}

export function parseAlhindResultCards(
  cards: readonly AlhindResultCard[],
): FlightResult[] {
  const results: FlightResult[] = [];
  const seen = new Set<string>();
  for (const card of cards.slice(0, 100)) {
    const result = parseAlhindResultCard(card);
    if (!result) continue;
    const key = `${result.flightNumber}-${result.price}-${result.departure}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(result);
  }
  return results;
}
