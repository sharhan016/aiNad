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
  const direct = FlightResultSchema.safeParse({
    ...card.attributes,
    price:
      card.attributes.price === null
        ? Number.NaN
        : Number(card.attributes.price.replace(/,/g, "")),
  });
  if (direct.success) return direct.data;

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
  const parsed = FlightResultSchema.safeParse({
    airline,
    flightNumber: flight?.[1].replace(/\s+/g, ""),
    departure: times[0],
    arrival: times[1],
    price: prices.length > 0 ? Math.min(...prices) : Number.NaN,
    currency: "INR",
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
