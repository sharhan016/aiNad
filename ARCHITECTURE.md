# aiNad — master roadmap

Status: V0 working end to end (English, user validated); V1 now includes Jev, deterministic portal/IATA resolution, open-portal tasks and an Alhind-specific Playwright adapter validated against a controlled fixture. macOS development; Windows 11 is the primary deployment target at V1. Windows support is **not validated**. Windows 10 needs a separate compatibility investigation. The original research is preserved here; sequencing changes do not reduce the long-term vision.

## Product and runtime boundaries

Voice → speech recognition → intent/task → bounded decision → browser/desktop interaction → observe/verify → results → text/voice response. Consequential actions always require explicit, action-specific confirmation.

React ↔ restricted Tauri commands/events ↔ Rust host ↔ private versioned JSONL stdio ↔ Node/TypeScript backend ↔ private JSONL stdio ↔ persistent Python faster-whisper worker.

- React owns presentation, transcript correction, review and confirmation. It never receives keys or arbitrary process/file capabilities.
- Rust owns CPAL microphone capture, private temporary WAVs and process supervision. Audio callbacks do not perform network calls. Native behavior remains isolated.
- Node owns the generic task controller, validation, OpenAI parsing, deterministic portal/IATA registries and Jev/automation adapters. SDK types remain within adapters.
- Python owns speech inference only. Its environment excludes provider credentials. No HTTP listener is needed.
- JSONL messages include protocol version, IDs, validated operations/results and explicit errors. stdout is protocol-only; diagnostics exclude user content and keys. Cancellation invalidates work and late replies. Shutdown closes/kills owned children.

Interfaces: SpeechToText (audio → original-language transcript), IntentParser (transcript/context → task or clarification), Clock (timestamp/timezone), EventSink (operational metadata), DecisionProvider (observation/candidates → choice/review), AutomationDriver (observe/candidates/execute/verify). The last two are contracts only in V0. A generic task envelope carries identity, revision, task type and lifecycle; `OpenPortalTask` and `FlightSearchTask` are registered payloads, not the application's entire task model.

## V0 — foundation

Deliver microphone → STT → intent → structured task → review/confirmation. Confirmation explicitly ends with “Task confirmed; no search executed.” No browser/desktop execution exists.

Tauri 2/React/Vite; Node 24/TypeScript/OpenAI/Zod; Rust CPAL/WAV; Python 3.11/faster-whisper. Model stays warm. Explicit click-to-record, 30-second cap, default microphone at supported sample rate. Private WAV files are deleted on success/failure/cancellation and stale owned files cleaned at startup. API keys belong in the backend environment, never VITE variables, frontend IPC or worker environment.

English is the quality priority, but Unicode English/Malayalam/mixed transcripts are preserved end to end. Multilingual small is an initial CPU baseline, not a permanent choice. Model/device/compute type/language/hints/VAD/decoding are configurable. Auto language detection is default; English and Malayalam overrides exist. STT transcribes, not translates. Intent parsing normalizes entities; keep original spoken forms and distinguish cities from airports. Missing origin requires clarification. Relative dates use command timestamp/timezone and show the resolved date. Edits invalidate prior tasks and confirmations.

States: initializing, idle, recording, transcribing, parsing, clarification, awaiting confirmation, confirmed, cancelled, error. Keep content in memory; operational logs omit audio, transcripts and provider bodies.

Acceptance: automated contract/controller/provider/worker/UI tests; English flow; basic Malayalam/mixed audio evaluation plus deterministic mixed transcript fixtures; date boundaries; missing fields; refusal/network/worker/model/microphone failures; stale replies; shutdown/audio cleanup; secret isolation. Measure cold model load, warm transcription, parser latency and task-field accuracy. Clearly distinguish measured checks from unavailable hardware/live-provider checks.

## V1 — computer use / browser automation

Use the completed research, not a new architecture research phase. The first Jev adapter uses OpenRouter because direct TypeSafe signups are paused. A future direct TypeSafe adapter may use the official TypeScript SDK without changing the provider-neutral controller or contracts. Implement a Playwright browser driver with an isolated aiNad profile. First workflow: FlightSearchTask → portal → origin/destination/date → search → observe → structured flight results with source/provenance → UI.

### Implemented V1 foundation

`OpenRouterJev` implements `DecisionProvider` in the Node backend with native Node fetch; no additional SDK dependency is required. It uses the [OpenRouter Decisions API](https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request), `POST /api/alpha/decisions`, with model `typesafe/jev-1.13` and `OPENROUTER_API_KEY`. This is a typed Choice request, not chat completions. The alpha API's wire format is isolated in the adapter. No direct TypeSafe credential is required. The model is configurable through `AINAD_JEV_MODEL`.

Each request contains an explicit task payload, sanitized observation facts and 1–32 candidates. Opaque labels map responses back to application-owned IDs. Runtime checks reject unknown choices, malformed confidence/probabilities and incomplete distributions. Candidate probabilities retain their original mass; review/stop probabilities are omitted rather than renormalized in the generic result. Provider errors are redacted; requests have a 15-second timeout, cancellation and no automatic retries. Only the Node process receives the key. Callers must supply allowlisted observation facts and task fields, excluding sensitive values; arbitrary page dumps must not be passed to this boundary.

`DecisionGate` is provider independent: confirmed task, matching observation IDs, freshness before/after the call, unchanged task revision/state, candidate membership, confidence and consequence checks. The initial 0.8 confidence threshold and 30-second observation age are provisional constructor policies, not calibrated production guarantees. Selection grants no execution permission.

`AutomationStepController` runs one bounded observe → decide → execute → verify cycle. `PlaywrightFlightSearchDriver` implements the browser boundary for a known flight-search form: it observes allowlisted fields/results, detects password/OTP/CAPTCHA controls without reading their values, emits application-owned candidates, keeps Playwright locators private, rejects stale observations and extracts typed results with source/time provenance. Form fields use deterministic origin → destination → date ordering; Jev still chooses between the bounded next action, review and stop. This avoids using model confidence to choose among equivalent operations.

The portal registry maps canonical `alhind`/`flycreative` IDs and spoken aliases to `ALHIND_PORTAL_URL`/`FLYCREATIVE_PORTAL_URL`. It accepts HTTPS URLs without embedded credentials. URLs never enter intent or Jev payloads. The IATA registry independently maps supported codes, English aliases and Malayalam aliases to canonical airport codes while retaining the original wording. Unknown aliases require clarification rather than model inference.

`OpenPortalTask` uses a generic configured-portal opener. Portal-aware `FlightSearchTask` dispatches through an adapter factory: Alhind is implemented; FlyCreative search returns an explicit not-implemented result until its adapter exists. The Alhind adapter reuses the sibling POC's verified form knowledge conceptually: visible duplicate-aware selectors, exact airport autocomplete selection, datepicker/direct-field handling, passenger/cabin defaults, optional search confirmation and conservative result parsing. It strengthens the POC boundaries by excluding credential values, refusing nonmatching airport suggestions, avoiding blanket confirmation clicks and requiring fresh action verification. Login/password/OTP states pause for manual handling. Booking is absent from the candidate set.

`npm run decision:smoke` makes one real provider request with synthetic state and cannot execute anything. `npm run browser:smoke` uses a temporary Playwright profile and a local fixture to exercise the generic loop through structured results. Alhind's adapter has a separate complete Chromium fixture test. The desktop confirmation still stops before browser execution. Persistent browser lifecycle, live authenticated Alhind validation, navigation recovery, desktop progress/results UI and Windows packaging/deployment remain unimplemented and unvalidated.

Loop: observe DOM/accessibility → deterministic state enrichment → capped executable candidates → Jev choice/review → membership/confidence/freshness/policy checks → action-specific confirmation if needed → deterministic execution → new observation and outcome verification. Candidate IDs bind action, target and arguments; private driver target handles never become model-generated JavaScript or shell. Confidence is not permission. Select/evaluate confidence thresholds for aiNad; do not blindly reuse the reference's threshold.

General reasoning handles intent, clarification and bounded replanning, never every action. Navigation recovery has retry/time/step limits and stall detection. Page content is untrusted. Sensitive controls are excluded from provider state/logs. CAPTCHA/OTP/MFA/passwords pause for manual handling and resume from fresh state. Booking/payment are not automated in V1; related navigation requires explicit review/manual handoff. Alhind is the first search portal; FlyCreative is next. Generic Google Flights/Skyscanner integration is outside this workflow.

Windows 11 is the first deployment validation target: native Windows builds, clean-machine installer tests, bundled Node/Python/native libraries, model provisioning, Chromium and WebView2. No claim of Windows support before these pass.

## V2 — personal computer assistant

Add browser workflows, Windows UI Automation desktop driver with OCR/input fallback, macOS adapter where needed, file/email/calendar adapters, SQLite-backed preferences/history, persistent/resumable long-running tasks, better recovery, wake-word/continuous listening, TTS and broader authorized autonomy. Reuse task handlers and existing boundaries. Preserve consequence-based confirmation and bounded execution.

## Preserved reference findings

TypeSafe Computer Use inspected at commit `2fc5efaaab692122df23e312fe9ba6e87753b3fc`:

- [Decision state](https://github.com/awlevin/typesafe-computer-use/blob/2fc5efaaab692122df23e312fe9ba6e87753b3fc/typesafe_computer_use/decide.py): OCR/accessibility/focused-field/date/history facts, separate action/target choices. Reuse deterministic enrichment and bounded choices.
- [Controller](https://github.com/awlevin/typesafe-computer-use/blob/2fc5efaaab692122df23e312fe9ba6e87753b3fc/typesafe_computer_use/runner.py): low-confidence/stall/step stops, fresh-state verification and occasional writer handoffs. Do not turn every action into general reasoning.
- [macOS adapter](https://github.com/awlevin/typesafe-computer-use/blob/2fc5efaaab692122df23e312fe9ba6e87753b3fc/typesafe_computer_use/macos.py): Quartz, AppleScript, ApplicationServices and Vision/ocrmac. Isolate, never import into cross-platform core.
- [Windows notes](https://github.com/awlevin/typesafe-computer-use/blob/2fc5efaaab692122df23e312fe9ba6e87753b3fc/docs/windows.md): UI Automation/SendInput/Windows OCR is experimental and explicitly untested on Windows; English OCR with synthetic confidence, primary-monitor capture. Not a production-ready Windows driver.
- [Browser backend](https://github.com/awlevin/typesafe-computer-use/blob/2fc5efaaab692122df23e312fe9ba6e87753b3fc/docs/browser-backend.md): custom CDP, DOM extraction/input events, limited frame/shadow coverage. aiNad uses Playwright instead. Do not copy the repository wholesale.
- [Supplied Jev guide](https://www.typesafeai.org/guides/jev-typescript) is independent and its example was not live-tested; verified against [official SDK](https://docs.typesafe.ai/sdk/javascript): `@typesafe-ai/sdk`, `TypeSafeClient.systemOne`, `choice`, typed confidence/probability results.
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper): persistent WhisperModel; consume segment generator; PyAV bundles FFmpeg; CPU int8, optional CUDA float16/int8_float16. macOS ARM64/Windows x64 wheels via [CTranslate2](https://opennmt.net/CTranslate2/installation.html); no documented Metal/MPS route. CUDA/cuDNN documentation differs between sources, so any future GPU stack needs pinning and validation. Long-audio throughput is not command latency.
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs): schema-constrained intent, refusals/incomplete responses still handled.
- [Tauri sidecars](https://v2.tauri.app/develop/sidecar/): Node and Python are explicit runtimes, requiring per-platform packaging.
- [Playwright requirements](https://playwright.dev/docs/intro#system-requirements): Windows 11 first; [CDP](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp) has lower fidelity than native Playwright connection.
- Sibling Alhind Search POC (`../alhind-search-poc`, inspected read-only): isolated persistent Chrome profile, manual OTP pause, visible duplicate desktop/mobile controls, airport autocomplete, `DD/MM/YYYY` date behavior, one-way passenger/cabin controls and provisional result-card parsing. Its Alhind URL matches aiNad's configured URL. It contains no FlyCreative adapter and no preserved successful result artifact; aiNad treats selectors/parsing as adapter-specific evidence requiring live validation.

## Platform risk matrix

| Component         | Differences and validation                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| UI                | WKWebView vs WebView2: rendering, IPC, provisioning                                                |
| Microphone        | CoreAudio vs Windows audio: permissions, sample formats, unplugging                                |
| Processes         | executable paths, quoting, stdio, tree shutdown; use argument arrays                               |
| Speech            | ARM64 Mac vs x64 Windows wheels/libraries, model paths, CPU compute support                        |
| Files/keys        | OS data/cache directories, locking, permissions; later OS credential store; never ship shared keys |
| Browser           | binary/profile paths, provisioning, cleanup, OS support                                            |
| Native automation | AX/Quartz/Vision vs UIA/SendInput/OCR; adapter-only                                                |
| Observation       | DPI, multi-monitor, focus, integrity/UAC/protected screens                                         |
| Installer         | build native Windows artifacts and verify on clean Windows 11                                      |

Main risks: multilingual/mixed command quality on an 8 GB CPU Mac, cold model download/startup, three-runtime packaging, stale targets, candidate completeness. Bounded choices alone do not guarantee safety.

The original V0 boundary remains unchanged: no Jev or Playwright calls, Chromium launch, OCR, SQLite, desktop actions, wake-word or TTS in the voice-to-review flow. The separately invoked V1 foundation above is the current implemented increment; all other V1/V2 capabilities remain planned.
