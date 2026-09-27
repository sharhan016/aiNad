# aiNad

A personal, voice-first assistant. **V0 is a reviewable voice-to-task foundation:** microphone → local speech recognition → OpenAI intent parsing → review → confirmation. It does not search, book, pay, or operate other applications.

The full V0 → V1 → V2 master roadmap and preserved research are in [ARCHITECTURE.md](ARCHITECTURE.md). Windows 11 is the primary deployment target at V1; this implementation is being validated on macOS. Windows support is not yet claimed.

## Run locally on macOS

Prerequisites: Node **24**, Rust stable (`rustup`), Xcode Command Line Tools (`xcode-select --install`), and `uv`. `uv` provisions Python 3.11 for the worker.

```sh
npm ci
uv sync --project services/stt --group dev --locked
cp .env.example .env
# Set OPENAI_API_KEY in .env using your editor. Never use VITE_ variables for keys.
npm run dev
```

On first start, faster-whisper downloads its multilingual `small` checkpoint into the normal Hugging Face cache. This can take several minutes and needs internet access; subsequent speech inference is local. Set `AINAD_STT_MODEL` to a local CTranslate2 model directory for offline model loading. OpenAI intent parsing still requires a network connection and a valid API key.

The app can record/transcribe without an API key, but parsing displays an explicit configuration error. There is no fake parser or fallback that invents a successful task.

Click **Record a request**, speak, then **Stop recording**. Capture automatically stops at 30 seconds. Review the transcript, correct it if necessary, choose **Understand request**, then **Confirm task**. Confirmation displays “Task confirmed; no search executed.”

Allow microphone access when macOS asks. For denied access, use System Settings → Privacy & Security → Microphone and enable the application/terminal hosting your development run, then restart it. Never grant screen recording/accessibility permissions for V0: it does not need them.

`npm run dev:ui` runs a **visual-only browser preview**. Recording and backend actions are deliberately disabled there. `npm run dev` starts the actual desktop app.

## Configuration

Only the Node backend reads the root `.env`. Restart after changes. It passes an allowlisted environment to the speech worker and never forwards provider keys.

| Setting                                | Default             | Purpose                                                                      |
| -------------------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| `OPENAI_API_KEY`                       | none                | Required to parse tasks; backend only                                        |
| `OPENAI_MODEL`                         | `gpt-4o-mini`       | Structured Outputs-capable parser model                                      |
| `OPENROUTER_API_KEY`                   | none                | Required for Jev decisions; backend only                                     |
| `AINAD_JEV_MODEL`                      | `typesafe/jev-1.13` | OpenRouter Jev model                                                         |
| `ALHIND_PORTAL_URL`                    | configured example  | Alhind URL resolved by the portal registry                                   |
| `FLYCREATIVE_PORTAL_URL`               | configured example  | FlyCreative URL resolved by the portal registry                              |
| `AINAD_STT_MODEL`                      | `small`             | Multilingual checkpoint or local model directory; `.en` checkpoints rejected |
| `AINAD_STT_DEVICE`                     | `cpu`               | `cpu` or `cuda`; CUDA is optional and unvalidated                            |
| `AINAD_STT_COMPUTE_TYPE`               | `int8`              | Checked against device support; reported `float32` fallback if supported     |
| `AINAD_STT_LANGUAGE`                   | `auto`              | Default hint: `auto`, `en`, `ml`; UI explicit choice overrides               |
| `AINAD_STT_VAD`                        | `true`              | Filter silence                                                               |
| `AINAD_STT_BEAM_SIZE`                  | `5`                 | Decoding beam, 1–10                                                          |
| `AINAD_STT_CONDITION_ON_PREVIOUS_TEXT` | `false`             | Previous-segment conditioning                                                |
| `AINAD_STT_HOTWORDS`                   | none                | Optional speech vocabulary hint; not a correctness guarantee                 |
| `AINAD_PYTHON`                         | project `.venv`     | Alternate Python executable                                                  |
| `AINAD_NODE`                           | `node`              | Host environment override for Node executable; set before launch             |

English is the initial accuracy priority. Malayalam and mixed-language transcripts are preserved, not translated by STT. The intent parser retains the spoken entity, while a deterministic registry resolves supported city/airport aliases to IATA codes: Calicut/Kozhikode/കോഴിക്കോട് → CCJ and Dubai/ദുബായ് → DXB, for example. Unknown locations require clarification. Portal names similarly resolve to `alhind` or `flycreative`; the parser never supplies a URL.

No password storage, SQLite, OCR, wake-word or TTS implementation is included. Their future boundaries remain documented and typed.

## V1 Jev and controlled browser foundation

The backend includes an OpenRouter Jev adapter behind `DecisionProvider`, provider-independent selection checks, a one-step automation controller, deterministic portal/IATA registries and Playwright portal adapters. The desktop voice flow parses and reviews `open_portal` and portal-aware `flight_search` tasks, but confirmation still stops before browser execution.

Add `OPENROUTER_API_KEY` to your existing root `.env` (keep `OPENAI_API_KEY` for intent parsing). Optionally set `AINAD_JEV_MODEL=typesafe/jev-1.13`. No direct TypeSafe account/key is needed. Do not overwrite your existing `.env` with the example.

```sh
npm run decision:smoke
```

This explicitly makes **one paid OpenRouter request** using a synthetic flight-search task and observation. It prints the decision with `executed: false`; no browser opens or action runs. Missing credentials, timeouts, invalid replies and provider failures produce a redacted error and nonzero exit. A review/stop response is a valid decision, not a search result.

The adapter uses OpenRouter's typed Decisions API. `DecisionGate` checks confirmed task status, fresh state, candidate membership, a provisional confidence threshold and consequential-action review. Threshold calibration and real-portal evaluation are still required before production automation. Provider credentials and payloads are not logged or forwarded to the UI/speech worker.

Install the pinned Chromium build once, then exercise the bounded browser loop:

```sh
npm run browser:setup
npm run browser:smoke
```

The smoke uses a temporary browser profile and a local flight-search fixture. It makes up to four small paid Jev calls, fills origin/destination/date, submits a read-only search, verifies fresh page state and prints typed example results with provenance. It never visits a travel site, books or pays. Password, OTP and CAPTCHA controls pause the workflow without sending their values to Jev.

Playwright remains an external runtime dependency beside the backend bundle because it resolves browser binaries and protocol assets at runtime. Packaging those assets for Windows is still outstanding.

## Portal adapters

`OpenPortalTask` supports “Open Alhind” and “Open FlyCreative”. The backend resolves the canonical portal ID through `ALHIND_PORTAL_URL` or `FLYCREATIVE_PORTAL_URL`; task/provider payloads contain no URL. The generic portal opener is available for both configured portals.

The first search adapter is Alhind. It is based on the existing sibling POC's observed controls and supports the one-way form, exact airport autocomplete selection, ISO-to-portal date handling, default 1 adult / 0 children / 0 infants / Economy, search confirmation, fresh-state verification and conservative structured result extraction. Login, password and OTP pages pause without reading credential values. Booking controls are never candidates.

The Alhind adapter has passed a full Chromium workflow against a portal-shaped fixture. It has not been run against the live authenticated portal in aiNad, and the desktop process does not yet own a persistent browser session. FlyCreative search automation remains the next portal adapter.

## Checks

```sh
npm run build
npm test
npm run test:python
npm run test:native
```

Native tests require built frontend assets (`npm run build`). Dependency locks: `package-lock.json`, `services/stt/uv.lock`, `apps/desktop/src-tauri/Cargo.lock`.

See [docs/VALIDATION.md](docs/VALIDATION.md) for actual measured checks and remaining acceptance work. Mocked parser/worker tests prove contracts and lifecycle, not speech accuracy or OpenAI semantic accuracy.

## Privacy and lifecycle

Audio is written to a private per-run temporary directory under the OS application cache, removed after transcription/cancellation/failure, and the session directory is removed at normal exit. Abandoned session directories older than 24 hours are cleaned at startup. Transcripts and tasks remain in memory; the transcript is sent to OpenAI with `store: false`. That API option is not a claim of zero provider-side retention. Operational diagnostics exclude content and credentials.

Cancel invalidates the task revision, aborts the parser request or terminates the active speech worker, and ignores late results. The speech model reloads on the next recording if cancellation terminated inference. Python exits when its parent's pipe closes, including while inference runs. App exit closes the backend and owned speech worker.

A standalone installer is deliberately deferred. Current native builds refer to this development checkout for the Node bundle/Python environment. V1 must replace that development resolver with bundled per-platform resources and validate on a clean Windows 11 machine.
