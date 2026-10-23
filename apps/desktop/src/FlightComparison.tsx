import { AIRPORTS } from "../../../packages/core/src/locations";
import { useState } from "react";
import type {
  FlightOffer,
  FlightSearchSession,
  PortalId,
} from "@ainad/contracts";
import "./comparison.css";
const airportLabel = (iata: string) => {
  const airport = AIRPORTS.find((item) => item.iata === iata);
  return airport
    ? airport.aliases[0].replace(/(^|\s)\S/g, (letter) => letter.toUpperCase())
    : iata;
};
const names: Record<PortalId, string> = {
  alhind: "Alhind",
  flycreative: "FlyCreative",
};
const labels = {
  not_started: "Not searched",
  searching: "Searching…",
  waiting_for_user: "Needs your input",
  completed: "Results ready",
  failed: "Search failed",
  cancelled: "Search stopped",
};
const money = (offer: FlightOffer, price = offer.price) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: offer.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(price);
const sameOffer = (a: FlightOffer, b: FlightOffer | null) =>
  !!b &&
  a.portalId === b.portalId &&
  a.itineraryKey === b.itineraryKey &&
  a.price === b.price &&
  a.currency === b.currency &&
  a.fareFamily === b.fareFamily &&
  a.baggage === b.baggage &&
  a.refundable === b.refundable &&
  a.priceScope === b.priceScope &&
  a.cabin === b.cabin &&
  a.passengers.adults === b.passengers.adults &&
  a.passengers.children === b.passengers.children &&
  a.passengers.infants === b.passengers.infants &&
  a.arrival === b.arrival &&
  a.durationMinutes === b.durationMinutes &&
  a.stops === b.stops;
function Flight({ offer }: { offer: FlightOffer }) {
  return (
    <div className="comparison-flight">
      <strong>{offer.airline}</strong>
      <small>{offer.flightNumber}</small>
    </div>
  );
}
export function FlightComparison({
  session,
}: {
  session: FlightSearchSession;
}) {
  const [tab, setTab] = useState<"matched" | "all">("matched");
  const { criteria, portals, comparison } = session;
  const complete = Object.values(portals).every(
    (p) => p.status === "completed",
  );
  const working = Object.values(portals).some((p) =>
    ["searching", "waiting_for_user"].includes(p.status),
  );
  const best = comparison.summary.lowestOverall;
  const bestMatch =
    best &&
    comparison.rows.find((row) =>
      row.offers.some((offer) => sameOffer(offer, best)),
    );
  const otherBestFare = bestMatch?.offers.find(
    (offer) => offer.portalId !== best?.portalId,
  );
  const otherPortal = best?.portalId === "alhind" ? "flycreative" : "alhind";
  const missingBestMessage =
    bestMatch?.offers.length === 2
      ? "Price difference unavailable for these price bases."
      : portals[otherPortal].status === "completed"
        ? `Flight not found in ${names[otherPortal]}.`
        : portals[otherPortal].status === "failed" ||
            portals[otherPortal].status === "cancelled"
          ? `${names[otherPortal]} search incomplete.`
          : `Waiting for ${names[otherPortal]} results.`;
  const matched = comparison.rows.filter((row) => row.offers.length > 1);
  const all = Object.values(portals)
    .flatMap((p) => p.fares)
    .sort((a, b) => a.currency.localeCompare(b.currency) || a.price - b.price);
  const uncertain = comparison.rows.filter((row) => !row.comparable).length;
  const date = new Date(
    `${criteria.departureDate}T12:00:00Z`,
  ).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <section className="comparison" aria-label="Cross-portal flight comparison">
      <span className="comparison-eyebrow">
        {complete
          ? "Search complete"
          : working
            ? "Search in progress"
            : "Partial results"}
      </span>
      <h1>
        {airportLabel(criteria.origin)} <span>→</span>{" "}
        {airportLabel(criteria.destination)}
      </h1>
      <p className="comparison-meta">
        {date}
        <span>|</span>
        {criteria.passengers.adults} adult
        {criteria.passengers.adults !== 1 ? "s" : ""}
        <span>·</span>
        {criteria.cabin}
      </p>
      <div className="comparison-portals">
        {(["alhind", "flycreative"] as const).map((id) => (
          <article
            key={id}
            className={`portal-card portal-${portals[id].status}`}
            title={
              portals[id].observedAt
                ? `Extracted ${portals[id].observedAt}`
                : undefined
            }
          >
            <div>
              <strong>{names[id]}</strong>
              <small>{labels[portals[id].status]}</small>
            </div>
            <span>{portals[id].fares.length} fares</span>
            {portals[id].error && <p>{portals[id].error}</p>}
          </article>
        ))}
      </div>
      {!complete && (
        <p className="comparison-notice" role="status">
          Comparison incomplete. Available fares are retained; both portals must
          finish for a complete comparison.
        </p>
      )}
      {best && (
        <article className="comparison-best">
          <span className="best-badge">Lowest available fare</span>
          <div className="best-content">
            <Flight offer={best} />
            <div>
              <b>{money(best)}</b>
              <small>via {names[best.portalId]}</small>
            </div>
            {otherBestFare && (
              <div className="best-alternative">
                <small>{names[otherBestFare.portalId]}</small>
                <strong>{money(otherBestFare)}</strong>
              </div>
            )}
            {bestMatch?.priceDifference != null &&
            bestMatch.priceDifference >= 0 ? (
              <div className="savings-callout">
                <strong>
                  {bestMatch.comparable ? "Save " : "Price difference "}
                  {money(best, bestMatch.priceDifference)}
                </strong>
                <small>
                  {bestMatch.comparable
                    ? "for this flight number"
                    : "Fare conditions not verified"}
                </small>
              </div>
            ) : (
              <p>{missingBestMessage}</p>
            )}
          </div>
        </article>
      )}
      <div className="comparison-toolbar">
        <div role="tablist" aria-label="Fare views">
          {(["matched", "all"] as const).map((value) => (
            <button
              key={value}
              role="tab"
              id={`tab-${value}`}
              aria-selected={tab === value}
              aria-controls="fare-panel"
              tabIndex={tab === value ? 0 : -1}
              onKeyDown={(event) => {
                if (
                  ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
                ) {
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? "matched"
                      : event.key === "End"
                        ? "all"
                        : tab === "matched"
                          ? "all"
                          : "matched";
                  setTab(next);
                  event.currentTarget.parentElement
                    ?.querySelector<HTMLButtonElement>(`#tab-${next}`)
                    ?.focus();
                }
              }}
              onClick={() => setTab(value)}
            >
              {value === "matched" ? "Matched Flights" : "All Fares"}
            </button>
          ))}
        </div>
        <small>
          {uncertain
            ? `${uncertain} flight${uncertain === 1 ? "" : "s"} without a price comparison`
            : "Flights matched by flight number"}
        </small>
      </div>
      <div
        id="fare-panel"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className="fare-panel"
      >
        {tab === "matched" ? (
          <>
            <div
              className="comparison-table"
              role="table"
              aria-label="Matched flight prices"
            >
              <div className="comparison-row comparison-heading" role="row">
                <span role="columnheader">Flight</span>
                <span role="columnheader">Route & timing</span>
                <span role="columnheader">Alhind</span>
                <span role="columnheader">FlyCreative</span>
                <span role="columnheader">Savings / difference</span>
              </div>
              {matched.map((row) => {
                const offer = row.offers[0];
                return (
                  <div key={row.id} className="comparison-row" role="row">
                    <div role="cell">
                      <Flight offer={offer} />
                    </div>
                    <div role="cell">
                      <strong>
                        {offer.departure} → {offer.arrival}
                      </strong>
                      <small>
                        {offer.origin} → {offer.destination} ·{" "}
                        {offer.durationMinutes == null
                          ? "Duration unknown"
                          : `${Math.floor(offer.durationMinutes / 60)}h ${offer.durationMinutes % 60}m`}
                      </small>
                      <small>
                        {offer.stops === 0
                          ? "Non-stop"
                          : `${offer.stops ?? "Unknown"} stop(s)`}
                      </small>
                    </div>
                    {(["alhind", "flycreative"] as const).map((id) => {
                      const fare = row.offers.find((f) => f.portalId === id);
                      return (
                        <div
                          role="cell"
                          key={id}
                          className={
                            fare && sameOffer(fare, row.cheapest)
                              ? "cheapest-price"
                              : ""
                          }
                        >
                          {fare ? (
                            <>
                              <b>{money(fare)}</b>
                              {fare && sameOffer(fare, row.cheapest) && (
                                <small>
                                  {row.comparable ? "Cheapest" : "Lower price"}
                                </small>
                              )}
                            </>
                          ) : (
                            "Unavailable"
                          )}
                        </div>
                      );
                    })}
                    <div role="cell" className="comparison-saving">
                      {row.priceDifference !== null ? (
                        <>{money(offer, row.priceDifference)}</>
                      ) : (
                        <small>Not verified</small>
                      )}
                    </div>
                    {row.reasons.length > 0 && (
                      <div role="cell" className="comparison-reasons">
                        {row.reasons.join(" ")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {!matched.length && (
              <p className="comparison-empty">
                No equivalent flights found across both portals yet. See All
                Fares for extracted prices and missing fare conditions.
              </p>
            )}
          </>
        ) : (
          <div className="all-fares">
            {all.map((offer, index) => (
              <article key={`${offer.portalId}-${index}`}>
                <Flight offer={offer} />
                <div>
                  <strong>
                    {offer.departure} → {offer.arrival}
                  </strong>
                  <small>
                    {names[offer.portalId]} ·{" "}
                    {offer.stops === 0
                      ? "Non-stop"
                      : `${offer.stops ?? "Unknown"} stop(s)`}
                  </small>
                  <small>
                    {offer.baggage ?? "Baggage unknown"} ·{" "}
                    {offer.fareFamily ?? "Fare family unknown"} ·{" "}
                    {offer.refundable === null
                      ? "Refundability unknown"
                      : offer.refundable
                        ? "Refundable"
                        : "Non-refundable"}
                  </small>
                </div>
                <b>{money(offer)}</b>
              </article>
            ))}
            {!all.length && (
              <p className="comparison-empty">No fares extracted yet.</p>
            )}
          </div>
        )}
      </div>
      {comparison.summary.lowestByPreferredAirline.length > 0 && (
        <details className="preferred-fares">
          <summary>Lowest fares for preferred airlines</summary>
          {comparison.summary.lowestByPreferredAirline.map(
            ({ airline, offer }) => (
              <p key={airline}>
                {airline} · {money(offer)} via {names[offer.portalId]}
              </p>
            ),
          )}
        </details>
      )}
      <p className="comparison-footnote">
        Flights are matched by flight number within the same route and date.
        Price differences use each portal’s lowest listed fare.{" "}
        {comparison.summary.warnings.join(" ")}
      </p>
    </section>
  );
}
