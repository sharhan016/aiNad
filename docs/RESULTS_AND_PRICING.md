# Flight results, comparison and agency pricing

## Decision

This capability is a deterministic data and policy system, not primarily a RAG system.

RAG is useful later for finding and explaining unstructured company manuals. It must not decide which fare is cheapest, calculate margins, change a customer quote or enforce a price commitment. Those operations use typed records, versioned rules and auditable calculations. An LLM may summarize the outcome in natural language after the calculation is complete.

## Why the current result is insufficient

The current V1 result proves that portal extraction works, but a list such as “19 flights found” is not the useful product result. aiNad must turn raw portal offers into an agency shortlist:

1. the lowest eligible price overall;
2. the best eligible option for each configured preferred airline, initially including IndiGo, SpiceJet and Air India where available;
3. the cheapest portal for the same itinerary when multiple portals return it;
4. the current cost, previously quoted customer amount and expected profit or loss when a quote exists.

“Popular airline” is configuration, not an LLM opinion. The preferred-airline list and order must be changeable without editing extraction code.

## Processing layers

```text
Portal-specific page
  → raw portal offer
  → normalized itinerary and fare
  → cross-portal offer groups
  → deterministic ranking/policy evaluation
  → agency shortlist and quote position
  → concise assistant presentation
```

### 1. Portal extraction

Each portal adapter extracts all useful visible fare facts and attaches provenance. It does not decide what to recommend.

Extend the result contract to include, where the portal exposes them:

- portal ID and portal-local offer reference;
- search/task ID and observation timestamp;
- origin and destination IATA codes;
- departure and arrival date-times with timezone;
- marketing/operating airline and every segment flight number;
- stops, duration and connection airports;
- cabin, fare family, refundability, baggage and seats remaining;
- passenger counts and whether the price is total or per passenger;
- base/total price, currency and any visible fees;
- source URL and extraction confidence/completeness flags.

Unknown fields remain explicitly unknown. Adapters must not invent them.

### 2. Normalization and itinerary identity

Normalize airline codes, flight numbers, timestamps, currency and passenger scope outside the portal adapters. Build a stable itinerary key from route, travel date, ordered segments and departure times. This lets aiNad recognize the same flight sold through different portals.

Keep separate offers when fare conditions differ. Two rows for the same flight can have different baggage, refundability or fare family and must not be treated as identical merely because their flight number matches.

### 3. Aggregation and ranking

`OfferAggregator` groups normalized offers by itinerary and fare conditions. `OfferRanker` then produces:

- `lowestOverall` — cheapest eligible offer across searched portals;
- `lowestByPreferredAirline` — cheapest eligible offer for each configured preferred airline;
- `lowestByItinerary` — cheapest portal offer for each matching itinerary;
- optional direct-flight and time-window picks when the task requests them.

Ranking is deterministic. The initial order is total acquisition cost, then fewer stops, then departure-time fit, then stable portal/flight tie-breakers. Any change to this order is a versioned business-policy change.

Every recommendation includes its source portal and `observedAt`. Fares are snapshots and must be labelled stale once the configured freshness window passes. Booking preparation always refreshes the chosen fare.

## Customer quote ledger

A customer quote is a business record separate from a portal offer. It must survive application restarts, so this is operational persistence introduced before general V2 personal memory. Use SQLite behind a `QuoteRepository` boundary; do not place quotes in conversational memory or the intent cache.

There is no assumed fixed markup or profit ratio. The promised customer amount is an explicit business input recorded with the quote. A future configurable recommendation may suggest a selling amount, but it must never silently replace the amount an agent actually committed to the customer.

A quote record contains at least:

- quote ID and optional external customer/reference ID;
- exact route, travel date, passenger mix and itinerary/fare constraints;
- amount promised to the customer and currency;
- portal acquisition price observed when the quote was created;
- source portal/offer and observation time;
- created time, status and any applicable validity metadata;
- policy version used when the quote was created;
- later refresh snapshots and final outcome.

Do not store portal credentials or payment data with the quote.

## Business policy engine

Add a provider-independent `BusinessPolicyProvider`. Start with a versioned local configuration and later place an administrative UI over the same interface. The policy includes:

- preferred airlines and their display order;
- eligible cabin/fare/refundability conditions;
- fare freshness window;
- comparison/ranking rules;
- the quoted-price commitment rule.

The stated company commitment is:

```text
Once the agency has committed a customer price for the recorded quote scope,
do not raise that customer price solely because the acquisition fare increased.
```

For a refreshed offer:

```text
expected margin = promised customer total - current acquisition total
```

Example:

```text
Promised customer total: INR 31,000
Current cheapest eligible acquisition offer: INR 32,000
Expected margin: INR -1,000
Customer total remains: INR 31,000
```

aiNad should recommend the cheapest currently eligible portal, show the loss clearly and keep the recorded customer amount unchanged. A changed itinerary, passenger mix or fare condition is outside the original quote scope and requires review rather than silent inheritance.

Search, comparison and quote calculation are read-only. Booking and payment remain consequential actions and require explicit confirmation tied to the exact itinerary, portal, current acquisition price, promised customer amount and expected margin. Negative margin never becomes automatic booking authority.

## Presentation

The default result should be a shortlist, not all extracted rows:

```text
Best available
SpiceJet · 18:40–21:10 · direct · Alhind · INR 21,999

Preferred airlines
IndiGo · best fare INR 22,977 · Alhind
Air India · best fare INR 25,400 · FlyCreative

Portal comparison for selected flight
Alhind INR 21,999 · FlyCreative INR 22,350
```

The detailed full list remains available on demand. When a customer quote exists, the summary adds the promised amount, current cheapest acquisition amount and expected profit/loss.

## Implementation order

1. **Implemented:** before implementing FlyCreative, expand the normalized result schema and migrate the current Alhind adapter without changing its working search flow.
2. **Partially implemented:** add deterministic deduplication, itinerary grouping and ranking with configurable preferred airlines. Lowest-overall and preferred-airline ranking are complete; cross-portal itinerary/fare-condition grouping remains.
3. **Implemented for the current result set:** change the companion/main UI to show the shortlist and retain a detailed-results view.
4. After FlyCreative works, aggregate both portal result sets under one search session and compare matching offers.
5. Introduce SQLite-backed search snapshots and `QuoteRepository` records.
6. Add the versioned `BusinessPolicyProvider` and quoted-price commitment calculation.
7. Add quote creation/lookup commands and refreshed-fare variance reporting.
8. Keep booking/payment outside this phase; later booking preparation must consume the policy result and request exact confirmation.

## Acceptance gate

- The lowest eligible total is correct regardless of portal result order.
- The best available fare for every configured preferred airline is shown when present.
- Equivalent itineraries across portals are grouped without merging different fare conditions.
- Each displayed price shows portal provenance and observation time.
- A stored INR 31,000 customer quote compared with a refreshed INR 32,000 acquisition fare reports INR -1,000 expected margin and retains INR 31,000 as the customer total.
- No LLM or Jev response can alter arithmetic, preferred-airline configuration, quote scope or quoted-price policy.
- No search, comparison or negative-margin calculation starts a booking or payment action.
