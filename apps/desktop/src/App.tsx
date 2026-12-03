import { FlightComparison } from "./FlightComparison";
import { useEffect, useRef, useState } from "react";
import type {
  FlightSearchTask,
  Language,
  OpenPortalTask,
  Snapshot,
} from "@ainad/contracts";
import { desktop, type Bridge } from "./bridge";

const initial: Snapshot = {
  stage: "initializing",
  revision: 0,
  transcript: "",
  originalTranscript: "",
  language: "auto",
  context: null,
  task: null,
  message: "Starting speech…",
  speech: null,
  timings: {},
  parserConfigured: false,
  automation: {
    status: "idle",
    taskId: null,
    portalId: null,
    actions: [],
    resultSet: null,
  },
};
const status: Record<Snapshot["stage"], string> = {
  initializing: "Starting",
  idle: "Ready",
  recording: "Listening",
  transcribing: "Processing",
  parsing: "Processing",
  clarification: "Needs clarification",
  awaiting_confirmation: "Waiting for confirmation",
  confirmed: "Acting",
  opening_portal: "Acting",
  searching: "Acting",
  waiting_for_user: "Waiting for you",
  results: "Completed",
  cancelled: "Ready",
  error: "Error",
};
// A release sooner than this is a tap: keep listening hands-free and stop on silence.
const TAP_MS = 350;
function Mic() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
    </svg>
  );
}

export function App({ bridge = desktop }: { bridge?: Bridge }) {
  const [state, setState] = useState<Snapshot>(initial);
  const [otp, setOtp] = useState("");
  useEffect(() => { setOtp(""); }, [state.task?.id, state.stage]);
  const [language, setLanguage] = useState<Language>("auto");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const handsFreeRef = useRef(false),
    pressedAt = useRef(0),
    talkButton = useRef<HTMLButtonElement>(null);
  const held = useRef(false),
    startOperation = useRef<Promise<void> | null>(null),
    stateRef = useRef(state),
    languageRef = useRef(language);
  stateRef.current = state;
  languageRef.current = language;
  const previousStage = useRef(state.stage);
  useEffect(() => {
    const wasRecording = previousStage.current === "recording";
    previousStage.current = state.stage;
    if (!wasRecording || state.stage === "recording") return;
    handsFreeRef.current = false;
    setHandsFree(false);
    talkButton.current?.style.setProperty("--level", "0");
  }, [state.stage]);

  async function run(action: () => Promise<unknown>) {
    setPending(true);
    setError("");
    try {
      await action();
    } catch (value) {
      setError(
        typeof value === "string"
          ? value
          : "aiNad could not complete that action. Try again.",
      );
    } finally {
      setPending(false);
    }
  }
  function canStart(snapshot: Snapshot) {
    return (
      bridge.available &&
      !!snapshot.speech &&
      !["initializing", "recording", "transcribing", "parsing"].includes(
        snapshot.stage,
      )
    );
  }
  function press() {
    if (handsFreeRef.current) {
      handsFreeRef.current = false;
      setHandsFree(false);
      void run(() => bridge.stop());
      return;
    }
    if (held.current || !canStart(stateRef.current)) return;
    held.current = true;
    pressedAt.current = Date.now();
    const started = bridge.start(languageRef.current);
    startOperation.current = started;
    void run(() => started);
  }
  function release() {
    if (!held.current) return;
    held.current = false;
    const started = startOperation.current;
    startOperation.current = null;
    if (Date.now() - pressedAt.current < TAP_MS) {
      handsFreeRef.current = true;
      setHandsFree(true);
      void run(async () => {
        try {
          await started;
          await bridge.handsFree();
        } catch (value) {
          handsFreeRef.current = false;
          setHandsFree(false);
          throw value;
        }
      });
      return;
    }
    void run(async () => {
      await started;
      await bridge.stop();
    });
  }

  useEffect(() => {
    let disposed = false,
      unsubscribe: undefined | (() => void);
    if (!bridge.available) {
      setError("Open the aiNad desktop app to use push-to-talk.");
      return;
    }
    void (async () => {
      try {
        unsubscribe = await bridge.subscribe(
          (snapshot) => {
            if (!disposed) setState(snapshot);
          },
          (message) => {
            if (!disposed) setError(message);
          },
          (event) => (event === "pressed" ? press() : release()),
          (rms) =>
            talkButton.current?.style.setProperty(
              "--level",
              Math.min(1, rms * 8).toFixed(2),
            ),
        );
        const snapshot = await bridge.snapshot();
        if (disposed) return unsubscribe();
        setState(snapshot);
        if (snapshot.stage === "initializing")
          setState(await bridge.initialize());
      } catch {
        if (!disposed)
          setError("Could not connect to aiNad. Restart the application.");
      }
    })();
    return () => {
      disposed = true;
      held.current = false;
      handsFreeRef.current = false;
      unsubscribe?.();
    };
  }, [bridge]);

  const flight =
    state.task?.type === "flight_search"
      ? (state.task.payload as FlightSearchTask)
      : null;
  const portal =
    state.task?.type === "open_portal"
      ? (state.task.payload as OpenPortalTask)
      : null;
  const listening = state.stage === "recording";
  const active = !["idle", "cancelled", "results", "error"].includes(
    state.stage,
  );
  return (
    <main className={`assistant ${listening ? "is-listening" : ""} ${state.searchSession && state.stage === "results" ? "comparison-settled" : ""}`}>
      <header>
        <div className="brand" aria-label="aiNad">
          ai<span>Nad</span>
          <i />
        </div>
        <div className="header-actions">
          <button
            className="companion-toggle"
            onClick={() => {
              void run(() => bridge.enterCompanionMode());
            }}
          >
            Companion mode
          </button>
          <div className={`state state-${state.stage}`}>
            <i /> {status[state.stage]}
          </div>
        </div>
      </header>
      <section className="presence" aria-live="polite">
        <button
          ref={talkButton}
          className="push-to-talk"
          aria-label={handsFree ? "Tap to stop" : "Hold to talk"}
          disabled={!(canStart(state) || handsFree) || pending}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            press();
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={(event) => {
            if (!event.repeat && (event.key === " " || event.key === "Enter")) {
              event.preventDefault();
              press();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              release();
            }
          }}
        >
          <span className="pulse">
            <Mic />
          </span>
          <strong>
            {listening
              ? handsFree
                ? "Listening… tap to stop"
                : "Listening…"
              : "Hold to talk"}
          </strong>
          <small>Control + Space · tap for hands-free</small>
        </button>
        <label className="language">
          <span>Language</span>
          <select
            aria-label="Speech language"
            value={language}
            disabled={listening || pending}
            onChange={(event) => setLanguage(event.target.value as Language)}
          >
            <option value="auto">Auto</option>
            <option value="en">English</option>
            <option value="ml">Malayalam</option>
          </select>
        </label>
      </section>
      <section className="activity">
        <div className="activity-head">
          <span>{status[state.stage]}</span>
          {active && (
            <button
              className="quiet"
              onClick={() => void run(() => bridge.cancel())}
            >
              Cancel
            </button>
          )}
        </div>
        <p className="message">{error || state.message}</p>
        {state.stage === "waiting_for_user" && ["flycreative", "alhind"].includes(state.automation.portalId ?? "") && /OTP/.test(state.message) && !/submitted/.test(state.message) && (
          <div aria-label={state.automation.portalId === "alhind" ? "Alhind OTP entry" : "FlyCreative OTP entry"}>
            <label>One-time code <input aria-label="One-time code" type="password" autoComplete="one-time-code" maxLength={state.automation.portalId === "alhind" ? 10 : 4} value={otp} onChange={event => setOtp(event.target.value)} /></label>
            <button disabled={pending || !(state.automation.portalId === "alhind" ? /^[A-Za-z0-9]{4,10}$/ : /^[A-Za-z0-9]{4}$/).test(otp)} onClick={() => { const code = otp; setOtp(""); void run(() => bridge.provideOtp(state.task!.id, code, false)); }}>Fill OTP only</button>
            <button disabled={pending || !(state.automation.portalId === "alhind" ? /^[A-Za-z0-9]{4,10}$/ : /^[A-Za-z0-9]{4}$/).test(otp)} onClick={() => { const code = otp; setOtp(""); void run(() => bridge.provideOtp(state.task!.id, code, true)); }}>Verify OTP</button>
          </div>
        )}
        {state.originalTranscript && (
          <blockquote>{state.originalTranscript}</blockquote>
        )}
        {flight && (
          <div className="task-summary">
            <span>
              {flight.portals?.length === 2 ? "Alhind + FlyCreative" : flight.portal?.id === "alhind" ? "Alhind" : "FlyCreative"}
            </span>
            <strong>
              {flight.origin.canonical} <b>→</b> {flight.destination.canonical}
            </strong>
            <span>{flight.departureDate}</span>
          </div>
        )}
        {portal && (
          <div className="task-summary portal-summary">
            <span>Portal</span>
            <strong>
              {portal.portal.id === "alhind" ? "Alhind" : "FlyCreative"}
            </strong>
          </div>
        )}
        {state.stage === "awaiting_confirmation" && (
          <div className="confirmation">
            <p>{state.message}</p>
            <button
              disabled={pending}
              onClick={() => void run(() => bridge.confirm(state.revision))}
            >
              Confirm action
            </button>
          </div>
        )}
        {!state.searchSession && state.automation.resultSet && (
          <section className="results" aria-label="Flight results">
            <div className="results-head">
              <strong>Flights</strong>
              <span>{state.automation.resultSet.results.length}</span>
            </div>
            {state.automation.resultSet.summary?.lowestOverall && (
              <article className="result-highlight">
                <div>
                  <small>Best available</small>
                  <strong>
                    {state.automation.resultSet.summary.lowestOverall.airline}
                  </strong>
                </div>
                <div>
                  <strong>
                    {state.automation.resultSet.summary.lowestOverall.departure}{" "}
                    → {state.automation.resultSet.summary.lowestOverall.arrival}
                  </strong>
                  <small>
                    {state.automation.resultSet.summary.lowestOverall.portalId}
                  </small>
                </div>
                <b>
                  {state.automation.resultSet.summary.lowestOverall.currency}{" "}
                  {state.automation.resultSet.summary.lowestOverall.price.toLocaleString()}
                </b>
              </article>
            )}
            {state.automation.resultSet.summary?.lowestByPreferredAirline.map(
              ({ airline, offer }) => (
                <article
                  className="result-preferred"
                  key={`preferred-${airline}`}
                >
                  <div>
                    <small>Preferred airline</small>
                    <strong>{airline}</strong>
                  </div>
                  <div>
                    <strong>
                      {offer.departure} → {offer.arrival}
                    </strong>
                    <small>{offer.portalId}</small>
                  </div>
                  <b>
                    {offer.currency} {offer.price.toLocaleString()}
                  </b>
                </article>
              ),
            )}
            {state.automation.resultSet.summary?.warnings.map((warning) => (
              <p className="empty-results" key={warning}>
                {warning}
              </p>
            ))}
            {state.automation.resultSet.results.length > 0 &&
              state.automation.resultSet.summary && (
                <div className="results-head results-head--all">
                  <strong>All extracted fares</strong>
                </div>
              )}
            {state.automation.resultSet.results.length ? (
              state.automation.resultSet.results.map((result, index) => (
                <article key={`${result.flightNumber}-${index}`}>
                  <div>
                    <strong>{result.airline}</strong>
                    <small>{result.flightNumber}</small>
                  </div>
                  <div>
                    <strong>
                      {result.departure} → {result.arrival}
                    </strong>
                  </div>
                  <b>
                    {result.currency} {result.price.toLocaleString()}
                  </b>
                </article>
              ))
            ) : (
              <p className="empty-results">No extractable fares found.</p>
            )}
          </section>
        )}
      </section>
      {state.searchSession && <FlightComparison key={state.searchSession.id} session={state.searchSession} />}
    </main>
  );
}
