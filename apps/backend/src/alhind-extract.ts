import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { parseAlhindResultCards } from "./alhind-result-parser";

const DiagnosticSchema = z.object({
  cards: z.array(
    z.object({
      text: z.string(),
      pseudoText: z.string(),
      attributes: z.object({
        airline: z.string().nullable(),
        flightNumber: z.string().nullable(),
        departure: z.string().nullable(),
        arrival: z.string().nullable(),
        price: z.string().nullable(),
        currency: z.string().nullable(),
      }),
    }),
  ),
});

const input = process.argv[2];
if (!input) {
  process.stderr.write(
    "Usage: npm run alhind:extract -- /path/to/diagnostic.json\n",
  );
  process.exitCode = 1;
} else {
  const diagnostic = DiagnosticSchema.parse(
    JSON.parse(await readFile(path.resolve(input), "utf8")),
  );
  process.stdout.write(
    JSON.stringify(parseAlhindResultCards(diagnostic.cards), null, 2) + "\n",
  );
}
