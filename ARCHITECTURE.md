# aiNad — master roadmap

Status: V0 implementation. macOS development; Windows 11 is the primary deployment target at V1. Windows support is **not validated**. Windows 10 needs a separate compatibility investigation. The original research is preserved here; sequencing changes do not reduce the long-term vision.

## Product and runtime boundaries

Voice → speech recognition → intent/task → bounded decision → browser/desktop interaction → observe/verify → results → text/voice response. Consequential actions always require explicit, action-specific confirmation.

React ↔ restricted Tauri commands/events ↔ Rust host ↔ private versioned JSONL stdio ↔ Node/TypeScript backend ↔ private JSONL stdio ↔ persistent Python faster-whisper worker.

- React owns presentation, transcript correction, review and confirmation. It never receives keys or arbitrary process/file capabilities.
- Rust owns CPAL microphone capture, private temporary WAVs and process supervision. Audio callbacks do not perform network calls. Native behavior remains isolated.
- Node owns the generic task controller, validation, OpenAI parsing and future Jev/automation adapters. SDK types remain within adapters.
- Python owns speech inference only. Its environment excludes provider credentials. No HTTP listener is needed.
- JSONL messages include protocol version, IDs, validated operations/results and explicit errors. stdout is protocol-only; diagnostics exclude user content and keys. Cancellation invalidates work and late replies. Shutdown closes/kills owned children.

Interfaces: SpeechToText (audio → original-language transcript), IntentParser (transcript/context → task or clarification), Clock (timestamp/timezone), EventSink (operational metadata), DecisionProvider (observation/candidates → choice/review), AutomationDriver (observe/candidates/execute/verify). The last two are contracts only in V0. A generic task envelope carries identity, revision, task type and lifecycle; FlightSearchTask is the first registered domain payload, not the application's entire task model.

## V0 — foundation

Deliver microphone → STT → intent → structured task → review/confirmation. Confirmation explicitly ends with “Task confirmed; no search executed.” No browser/desktop execution exists.

Tauri 2/React/Vite; Node 24/TypeScript/OpenAI/Zod; Rust CPAL/WAV; Python 3.11/faster-whisper. Model stays warm. Explicit click-to-record, 30-second cap, default microphone at supported sample rate. Private WAV files are deleted on success/failure/cancellation and stale owned files cleaned at startup. API keys belong in the backend environment, never VITE variables, frontend IPC or worker environment.

English is the quality priority, but Unicode English/Malayalam/mixed transcripts are preserved end to end. Multilingual small is an initial CPU baseline, not a permanent choice. Model/device/compute type/language/hints/VAD/decoding are configurable. Auto language detection is default; English and Malayalam overrides exist. STT transcribes, not translates. Intent parsing normalizes entities; keep original spoken forms and distinguish cities from airports. Missing origin requires clarification. Relative dates use command timestamp/timezone and show the resolved date. Edits invalidate prior tasks and confirmations.

States: initializing, idle, recording, transcribing, parsing, clarification, awaiting confirmation, confirmed, cancelled, error. Keep content in memory; operational logs omit audio, transcripts and provider bodies.

Acceptance: automated contract/controller/provider/worker/UI tests; English flow; basic Malayalam/mixed audio evaluation plus deterministic mixed transcript fixtures; date boundaries; missing fields; refusal/network/worker/model/microphone failures; stale replies; shutdown/audio cleanup; secret isolation. Measure cold model load, warm transcription, parser latency and task-field accuracy. Clearly distinguish measured checks from unavailable hardware/live-provider checks.

## V1 — computer use / browser automation

Use the completed research, not a new architecture research phase. Implement Jev through the official TypeScript SDK and a Playwright browser driver with an isolated aiNad profile. First workflow: FlightSearchTask → portal → origin/destination/date → search → observe → structured flight results with source/provenance → UI.

Loop: observe DOM/accessibility → deterministic state enrichment → capped executable candidates → Jev choice/review → membership/confidence/freshness/policy checks → action-specific confirmation if needed → deterministic execution → new observation and outcome verification. Candidate IDs bind action, target and arguments; private driver target handles never become model-generated JavaScript or shell. Confidence is not permission. Select/evaluate confidence thresholds for aiNad; do not blindly reuse the reference's threshold.

General reasoning handles intent, clarification and bounded replanning, never every action. Navigation recovery has retry/time/step limits and stall detection. Page content is untrusted. Sensitive controls are excluded from provider state/logs. CAPTCHA/OTP/MFA/passwords pause for manual handling and resume from fresh state. Booking/payment are not automated in V1; related navigation requires explicit review/manual handoff. Select the first search portal when implementing the concrete workflow.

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

## Platform risk matrix

| Component | Differences and validation |
|---|---|
| UI | WKWebView vs WebView2: rendering, IPC, provisioning |
| Microphone | CoreAudio vs Windows audio: permissions, sample formats, unplugging |
| Processes | executable paths, quoting, stdio, tree shutdown; use argument arrays |
| Speech | ARM64 Mac vs x64 Windows wheels/libraries, model paths, CPU compute support |
| Files/keys | OS data/cache directories, locking, permissions; later OS credential store; never ship shared keys |
| Browser | binary/profile paths, provisioning, cleanup, OS support |
| Native automation | AX/Quartz/Vision vs UIA/SendInput/OCR; adapter-only |
| Observation | DPI, multi-monitor, focus, integrity/UAC/protected screens |
| Installer | build native Windows artifacts and verify on clean Windows 11 |

Main risks: multilingual/mixed command quality on an 8 GB CPU Mac, cold model download/startup, three-runtime packaging, stale targets, candidate completeness. Bounded choices alone do not guarantee safety.

Implement V0 only now. No Jev, Playwright, Chromium, OCR, SQLite, desktop actions, wake-word or TTS dependencies in V0.
