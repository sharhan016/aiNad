import type {
  FlightSearchTask,
  OpenPortalTask,
  Snapshot,
} from "@ainad/contracts";

interface CompanionFeedbackProps {
  snapshot: Snapshot | null;
  error: string;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
  onContinue(): void;
  onOpenDetails(): void;
}

function taskSummary(snapshot: Snapshot) {
  if (snapshot.task?.type === "flight_search") {
    const flight = snapshot.task.payload as FlightSearchTask;
    return `${flight.origin.canonical} → ${flight.destination.canonical} · ${flight.departureDate}`;
  }
  if (snapshot.task?.type === "open_portal") {
    const portal = snapshot.task.payload as OpenPortalTask;
    return portal.portal.id === "alhind" ? "Alhind" : "FlyCreative";
  }
  return "";
}

export function CompanionFeedback({
  snapshot,
  error,
  busy,
  onCancel,
  onConfirm,
  onContinue,
  onOpenDetails,
}: CompanionFeedbackProps) {
  const stopPointer = (event: React.PointerEvent) => event.stopPropagation();
  if (error)
    return (
      <aside
        className="companion-feedback companion-feedback--error"
        onPointerDown={stopPointer}
        onPointerUp={stopPointer}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <strong>Couldn’t continue</strong>
        <p>{error}</p>
        <button type="button" onClick={onCancel}>
          Dismiss
        </button>
      </aside>
    );
  if (!snapshot || ["idle", "cancelled"].includes(snapshot.stage)) return null;

  const summary = taskSummary(snapshot);
  const resultSet = snapshot.automation.resultSet;
  const results = resultSet?.results ?? [];
  const highlightedResults = resultSet?.summary
    ? [
        resultSet.summary.lowestOverall,
        ...resultSet.summary.lowestByPreferredAirline.map(
          (entry) => entry.offer,
        ),
      ]
        .filter((result) => result !== null)
        .filter(
          (result, index, all) =>
            all.findIndex(
              (candidate) =>
                candidate.itineraryKey === result.itineraryKey &&
                candidate.portalId === result.portalId &&
                candidate.price === result.price,
            ) === index,
        )
        .slice(0, 2)
    : results.slice(0, 2);

  return (
    <aside
      className={`companion-feedback companion-feedback--${snapshot.stage}`}
      aria-live="polite"
      onPointerDown={stopPointer}
      onPointerUp={stopPointer}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {snapshot.otpPreview && (
        <div className="companion-otp-preview" role="status">
          <span>OTP heard</span>
          <b>{snapshot.otpPreview.split("").join(" ")}</b>
        </div>
      )}
      {snapshot.stage === "recording" && (
        <>
          <strong>Listening</strong>
          <p>Release when you’re finished.</p>
        </>
      )}

      {snapshot.stage === "initializing" && (
        <>
          <strong>Starting aiNad</strong>
          <p>{snapshot.message}</p>
        </>
      )}

      {snapshot.stage === "transcribing" && (
        <>
          <strong>Processing</strong>
          <p>{snapshot.message}</p>
        </>
      )}

      {snapshot.stage === "parsing" && (
        <>
          <strong>Understanding</strong>
          {snapshot.originalTranscript && <q>{snapshot.originalTranscript}</q>}
        </>
      )}

      {snapshot.stage === "clarification" && (
        <>
          <strong>One detail needed</strong>
          <p>{snapshot.message}</p>
          <small>Hold the avatar to answer.</small>
          <button type="button" className="secondary" onClick={onOpenDetails}>
            Open details
          </button>
        </>
      )}

      {["confirmed", "opening_portal", "searching"].includes(
        snapshot.stage,
      ) && (
        <>
          <strong>Working</strong>
          <p>{snapshot.message}</p>
          {summary && <small>{summary}</small>}
        </>
      )}

      {snapshot.stage === "waiting_for_user" && (
        <>
          <strong>Waiting for you</strong>
          <p>{snapshot.message}</p>
          <button type="button" disabled={busy} onClick={onContinue}>
            {busy ? "Checking…" : "Continue"}
          </button>
        </>
      )}

      {snapshot.stage === "awaiting_confirmation" && (
        <>
          <strong>Confirm action</strong>
          <p>{snapshot.message}</p>
          {summary && <small>{summary}</small>}
          <div className="companion-feedback__actions">
            <button type="button" className="secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={onConfirm}>
              {busy ? "Confirming…" : "Confirm"}
            </button>
          </div>
        </>
      )}

      {snapshot.stage === "results" && (
        <>
          <strong>Completed</strong>
          <p>{snapshot.message}</p>
          {highlightedResults.map((result, index) => (
            <div
              className="companion-result"
              key={`${result.flightNumber}-${index}`}
            >
              <span>
                {index === 0 && resultSet?.summary ? "Best · " : ""}
                {result.airline}
              </span>
              <b>
                {result.currency} {result.price.toLocaleString()}
              </b>
            </div>
          ))}
          {(snapshot.task?.type === "flight_search" || results.length > 0) && (
            <button type="button" className="secondary" onClick={onOpenDetails}>
              Open details
            </button>
          )}
        </>
      )}

      {snapshot.stage === "error" && (
        <>
          <strong>Couldn’t continue</strong>
          <p>{snapshot.message}</p>
          <button type="button" onClick={onCancel}>
            Dismiss
          </button>
        </>
      )}
    </aside>
  );
}
