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
  message: "Starting the local speech engine…",
  speech: null,
  timings: {},
  parserConfigured: false,
};
const names: Record<Snapshot["stage"], string> = {
  initializing: "Warming up",
  idle: "Ready to listen",
  recording: "Listening",
  transcribing: "Transcribing",
  parsing: "Understanding",
  clarification: "A little more detail",
  awaiting_confirmation: "Ready for review",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  error: "Needs attention",
};
function Mic() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
    </svg>
  );
}
export function App({ bridge = desktop }: { bridge?: Bridge }) {
  const [state, setState] = useState<Snapshot>(initial),
    [draft, setDraft] = useState(""),
    [language, setLanguage] = useState<Language>("auto"),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [seconds, setSeconds] = useState(0);
  const edits = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let disposed = false,
      unsubscribe: undefined | (() => void);
    if (!bridge.available) {
      setError(
        "Open the aiNad desktop app to use the microphone and local speech engine.",
      );
      return;
    }
    void (async () => {
      try {
        unsubscribe = await bridge.subscribe(
          (s) => {
            if (!disposed) setState(s);
          },
          (message) => {
            if (!disposed) setError(message);
          },
        );
        if (disposed) {
          unsubscribe();
          return;
        }
        const s = await bridge.snapshot();
        if (!disposed) setState(s);
        if (s.stage === "initializing") {
          const ready = await bridge.initialize();
          if (!disposed) setState(ready);
        }
      } catch {
        if (!disposed)
          setError("Could not connect to the local backend. Restart aiNad.");
      }
    })();
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [bridge]);
  useEffect(() => {
    setDraft(state.originalTranscript);
    setDirty(false);
  }, [state.originalTranscript]);
  useEffect(() => {
    if (state.stage !== "recording") {
      setSeconds(0);
      return;
    }
    const timer = setInterval(
      () => setSeconds((s) => Math.min(s + 1, 30)),
      1000,
    );
    return () => clearInterval(timer);
  }, [state.stage]);
  const busy = ["initializing", "transcribing", "parsing"].includes(
      state.stage,
    ),
    recording = state.stage === "recording";
  async function act(action: () => Promise<unknown>) {
    setPending(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        typeof e === "string" ? e : "The operation failed. Please retry.",
      );
    } finally {
      setPending(false);
    }
  }
  function edit(text: string) {
    setDraft(text);
    setDirty(true);
    edits.current = edits.current
      .catch(() => {})
      .then(() => bridge.edit(text))
      .catch(() =>
        setError("Could not save the transcript edit. Please retry."),
      );
  }
  const reviewedTask = !dirty ? state.task : null;
  const task =
    reviewedTask?.type === "flight_search"
      ? (reviewedTask.payload as FlightSearchTask)
      : null;
  const portalTask =
    reviewedTask?.type === "open_portal"
      ? (reviewedTask.payload as OpenPortalTask)
      : null;
  const canRecord = bridge.available && !!state.speech && !busy && !pending;
  return (
    <main className="workspace">
      <header className="masthead">
        <a className="wordmark" href="#" aria-label="aiNad home">
          ai<span>Nad</span>
          <i />
        </a>
        <span className="edition">PERSONAL ASSISTANT / V0</span>
        <div className="local">
          <span /> Speech stays on this device
        </div>
      </header>
      <section className="intro">
        <div className="eyebrow">A LITTLE CLOSER TO UNDERSTOOD</div>
        <h1>
          Your voice.
          <br />
          <em>A clear next step.</em>
        </h1>
        <p>
          Say what you have in mind. Review what aiNad understood.
          <br className="desktop-break" /> You’re always the one who confirms.
        </p>
      </section>
      <div className="panels">
        <section className="capture panel" aria-labelledby="capture-title">
          <div className="panel-heading">
            <span className="step">01</span>
            <h2 id="capture-title">Speak naturally</h2>
            <span className={`status-dot ${recording ? "live" : ""}`} />
          </div>
          <div className={`listening ${recording ? "is-recording" : ""}`}>
            <div className="orbit">
              <div className="voice-mark">
                <Mic />
              </div>
            </div>
            <div className="wave" aria-hidden="true">
              {Array.from({ length: 27 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    height: `${10 + Math.sin(i * 0.8) ** 2 * 22}px`,
                    animationDelay: `${i * 0.045}s`,
                  }}
                />
              ))}
            </div>
            <p className="listen-title">
              {bridge.available ? names[state.stage] : "Desktop preview"}
            </p>
            <p className="listen-description">
              {recording
                ? `00:${seconds.toString().padStart(2, "0")} / 00:30`
                : "One request. In your own words."}
            </p>
          </div>
          <label className="language">
            Speech language
            <select
              aria-label="Speech language"
              value={language}
              disabled={busy || recording || pending}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              <option value="auto">Auto · English + മലയാളം</option>
              <option value="en">English</option>
              <option value="ml">മലയാളം · Malayalam</option>
            </select>
          </label>
          <button
            className={`record-button ${recording ? "stop" : ""}`}
            disabled={!canRecord}
            onClick={() =>
              void act(() =>
                recording ? bridge.stop() : bridge.start(language),
              )
            }
          >
            {recording ? (
              <>
                <span className="stop-square" /> Stop recording
              </>
            ) : (
              <>
                <Mic /> Record a request
              </>
            )}
          </button>
          <div className="suggestion">
            <span>TRY SAYING</span>
            <p>“Search CCJ to AUH tomorrow morning.”</p>
            <p lang="ml">“നാളെ കോഴിക്കോട് to Dubai flights check ചെയ്യ്”</p>
          </div>
          <div className="privacy">
            Audio is processed locally. Your transcript is sent to OpenAI to
            understand the request.
          </div>
        </section>
        <section className="review panel" aria-labelledby="review-title">
          <div className="panel-heading">
            <span className="step">02</span>
            <h2 id="review-title">Make sure it’s right</h2>
            <span className="review-tag">REVIEW FIRST</span>
          </div>
          <div className="transcript-heading">
            <label htmlFor="transcript">YOUR WORDS</label>
            <span>Editable</span>
          </div>
          <textarea
            id="transcript"
            value={draft}
            onChange={(e) => edit(e.target.value)}
            maxLength={20000}
            disabled={
              !bridge.available || recording || state.stage === "initializing"
            }
            placeholder="Your transcript will appear here. You can correct a name, a date, or anything else."
          />
          {state.originalTranscript && draft !== state.originalTranscript && (
            <details className="original">
              <summary>Original transcript</summary>
              <p>{state.originalTranscript}</p>
            </details>
          )}
          <div className="parse-row">
            <span>
              {state.timings.transcriptionMs !== undefined
                ? `Speech · ${(state.timings.transcriptionMs / 1000).toFixed(1)}s`
                : "English first. Mixed language welcome."}
            </span>
            <button
              className="text-button"
              disabled={
                !bridge.available ||
                !draft.trim() ||
                busy ||
                recording ||
                pending
              }
              onClick={() =>
                void act(async () => {
                  await edits.current;
                  await bridge.edit(draft);
                  setDirty(false);
                  await bridge.parse();
                })
              }
            >
              Understand request <span aria-hidden="true">↗</span>
            </button>
          </div>
          <div className="task-area">
            {task ? (
              <div className="task-card">
                <div className="task-label">
                  <span>FLIGHT SEARCH</span>
                  <span>↗</span>
                </div>
                <div className="flight-meta">
                  <div>
                    <span>PORTAL</span>
                    <b>
                      {task.portal?.id === "flycreative"
                        ? "FlyCreative"
                        : task.portal?.id === "alhind"
                          ? "Alhind"
                          : "Choose before running"}
                    </b>
                    <small>
                      {task.portal?.spoken ?? "No portal specified"}
                    </small>
                  </div>
                </div>
                <div className="route">
                  <div>
                    <strong>{task.origin.canonical}</strong>
                    <small>
                      {task.origin.spoken === task.origin.canonical
                        ? "Airport code · please verify"
                        : `${task.origin.spoken} · resolved airport`}
                    </small>
                  </div>
                  <span className="route-arrow">→</span>
                  <div>
                    <strong>{task.destination.canonical}</strong>
                    <small>
                      {task.destination.spoken === task.destination.canonical
                        ? "Airport code · please verify"
                        : `${task.destination.spoken} · resolved airport`}
                    </small>
                  </div>
                </div>
                <div className="flight-meta">
                  <div>
                    <span>DEPARTURE</span>
                    <b>{task.departureDate}</b>
                    <small>{task.dateExpression}</small>
                  </div>
                  <div>
                    <span>TIME OF DAY</span>
                    <b>
                      {task.timePreference === "any"
                        ? "Any time"
                        : task.timePreference}
                    </b>
                    <small>{task.timezone}</small>
                  </div>
                </div>
                <details className="json">
                  <summary>Structured task</summary>
                  <pre>{JSON.stringify(state.task, null, 2)}</pre>
                </details>
              </div>
            ) : portalTask ? (
              <div className="task-card">
                <div className="task-label">
                  <span>OPEN PORTAL</span>
                  <span>↗</span>
                </div>
                <div className="route">
                  <div>
                    <strong>
                      {portalTask.portal.id === "flycreative"
                        ? "FlyCreative"
                        : "Alhind"}
                    </strong>
                    <small>{portalTask.portal.spoken} · configured URL</small>
                  </div>
                </div>
                <details className="json">
                  <summary>Structured task</summary>
                  <pre>{JSON.stringify(state.task, null, 2)}</pre>
                </details>
              </div>
            ) : (
              <div className="empty-task">
                <div className="empty-icon">↗</div>
                <h3>
                  {dirty
                    ? "Your words changed."
                    : "A request, ready to review."}
                </h3>
                <p>
                  {dirty
                    ? "Understand the edited request again to update its details."
                    : "Your route, date and preferences will appear here after aiNad understands your words."}
                </p>
              </div>
            )}
          </div>
          <div
            className={`notice ${state.stage === "confirmed" ? "success" : ""}`}
            role="status"
            aria-live="polite"
          >
            <span>{state.stage === "confirmed" ? "✓" : "·"}</span>
            {bridge.available
              ? state.message
              : "Launch the desktop app to try the voice pipeline."}
          </div>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <div className="actions">
            <button
              className="secondary"
              disabled={!bridge.available || state.stage === "idle" || pending}
              onClick={() => void act(() => bridge.cancel())}
            >
              Cancel
            </button>
            {state.stage !== "initializing" && !state.speech ? (
              <button
                className="primary"
                disabled={pending || !bridge.available}
                onClick={() => void act(() => bridge.initialize())}
              >
                Retry speech engine
              </button>
            ) : (
              <button
                className="primary"
                disabled={
                  !bridge.available ||
                  dirty ||
                  state.stage !== "awaiting_confirmation" ||
                  pending
                }
                onClick={() => void act(() => bridge.confirm(state.revision))}
              >
                {state.stage === "confirmed" ? "Confirmed ✓" : "Confirm task"}
              </button>
            )}
          </div>
          <p className="boundary">
            Foundation preview — confirmation does not run a search.
          </p>
        </section>
      </div>
      <footer>
        <span>
          <i />{" "}
          {state.speech
            ? `${state.speech.model} / ${state.speech.device} / ${state.speech.computeType}${state.speech.fallback ? " (fallback)" : ""}`
            : "LOCAL SPEECH ENGINE"}
        </span>
        <span>
          {state.parserConfigured
            ? "Intent parser connected to your configuration"
            : "OpenAI key required for intent parsing"}{" "}
          · No automation in V0
        </span>
      </footer>
    </main>
  );
}
