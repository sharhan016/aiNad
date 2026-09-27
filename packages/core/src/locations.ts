import type { z } from "zod";
import { LocationSchema } from "@ainad/contracts";

type Location = z.infer<typeof LocationSchema>;
type Airport = {
  iata: string;
  name: string;
  city: string;
  aliases: readonly string[];
};

export const AIRPORTS: readonly Airport[] = [
  {
    iata: "CCJ",
    name: "Calicut International Airport",
    city: "Kozhikode",
    aliases: ["calicut", "kozhikode", "കോഴിക്കോട്", "കരിപ്പൂർ", "karipur"],
  },
  {
    iata: "AUH",
    name: "Zayed International Airport",
    city: "Abu Dhabi",
    aliases: ["abu dhabi", "abudhabi", "അബുദാബി"],
  },
  {
    iata: "DXB",
    name: "Dubai International Airport",
    city: "Dubai",
    aliases: ["dubai", "ദുബായ്", "ദുബായി"],
  },
  {
    iata: "COK",
    name: "Cochin International Airport",
    city: "Kochi",
    aliases: ["kochi", "cochin", "കൊച്ചി"],
  },
  {
    iata: "CNN",
    name: "Kannur International Airport",
    city: "Kannur",
    aliases: ["kannur", "കണ്ണൂർ"],
  },
  {
    iata: "TRV",
    name: "Thiruvananthapuram International Airport",
    city: "Thiruvananthapuram",
    aliases: ["thiruvananthapuram", "trivandrum", "തിരുവനന്തപുരം"],
  },
  {
    iata: "DOH",
    name: "Hamad International Airport",
    city: "Doha",
    aliases: ["doha", "ദോഹ"],
  },
  {
    iata: "SHJ",
    name: "Sharjah International Airport",
    city: "Sharjah",
    aliases: ["sharjah", "ഷാർജ"],
  },
] as const;

function key(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ");
}

const lookup = new Map<string, Airport>();
for (const airport of AIRPORTS) {
  for (const alias of [
    airport.iata,
    airport.name,
    airport.city,
    ...airport.aliases,
  ]) {
    const normalized = key(alias);
    const existing = lookup.get(normalized);
    if (existing && existing.iata !== airport.iata)
      throw new Error(`Ambiguous airport alias: ${alias}`);
    lookup.set(normalized, airport);
  }
}

export function resolveAirport(value: string): Airport | null {
  return lookup.get(key(value)) ?? null;
}

export function normalizeLocation(location: Location): Location | null {
  const airport =
    resolveAirport(location.spoken) ?? resolveAirport(location.canonical);
  if (!airport) return null;
  return { kind: "airport", canonical: airport.iata, spoken: location.spoken };
}
