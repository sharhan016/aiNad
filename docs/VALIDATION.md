# V0 validation

## Automated checks

TypeScript tests cover task states, original/mixed-language preservation, city vs airport payloads, missing origin, date/timezone boundaries, silence, model failure/retry, microphone error state, late-result cancellation, transcript revision invalidation, schema/refusal/network errors, key isolation and review UI behavior.

Python tests exercise lazy segment consumption, Unicode output, transcription (not translation), model reuse, compute fallback, configuration constraints and audio-path containment. Native tests cover audio conversion. These are not claims of real microphone or bilingual accuracy.

## Live validation and metrics

V0 was initially checked without an OpenAI key. The user has since configured it and confirmed that real English voice → STT → intent parsing works well. Quantitative live parser latency and task-field accuracy have not been recorded. Controlled provider-response fixtures validate integration only.

The development Mac is ARM64 with 8 GB RAM. Local synthetic English audio is used for a smoke benchmark; it does not replace user-spoken English or Malayalam/mixed-language recordings. No Malayalam voice is installed in the system speech synthesizer. Human-recorded bilingual acceptance fixtures remain required.

Run a speech benchmark with an untracked local JSON manifest:

```json
[
  { "audio": "english.wav", "language": "en", "expectedTerms": ["tomorrow"] },
  { "audio": "malayalam.wav", "language": "ml", "expectedTerms": ["നാളെ"] },
  { "audio": "mixed.wav", "language": "auto", "expectedTerms": ["Dubai"] }
]
```

```sh
npm run speech:benchmark -- /absolute/path/to/manifest.json
```

The benchmark reports cold model load, per-recording warm inference, p50/p95 and expected-term hits. Term hits are **not task-field accuracy**. Evaluate route/date/time fields with a configured OpenAI key and the reviewed fixtures in `tests/fixtures/intents.json`; never claim canned fixture outputs measure the live model.

## Manual release gate

- Record a real English command through CPAL; verify transcription, parse, review and confirm.
- Record Malayalam and mixed Malayalam/English commands; record quality failures without erasing the original transcript.
- Deny microphone access, unplug/change the input device, cancel model loading/inference, and close the app during work.
- Verify the 30-second auto-stop and no orphan Node/Python processes or abandoned active recordings.
- With a real key, check city/airport distinction, missing-origin clarification, API refusal and network failure.
- V1: validate the Windows 11 installer, microphone, runtime/model provisioning and real browser workflow. Windows is not validated in V0.

## V1 decision foundation — 2026-09-27

- `npm run build` passed (type checking, Node bundles, frontend production build).
- `npm test`: 121 passed across 16 files. Coverage includes automatic low-risk authorization, consequential-action confirmation, global hotkey event handling in the UI, deterministic English and mixed-language known intents, OpenAI fallback, deterministic sole-candidate execution, Jev multi-candidate policy, persistent browser ownership, the readonly Alhind calendar and real headless Chromium adapter tests.
- Python worker tests: 7 passed. Native Rust tests: 2 passed.
- Jev tests use injected HTTP responses matching the documented Decisions API. They cover wire labels, Unicode preservation, choice/review/stop, invalid distributions, unknown choices, HTTP/network error redaction, missing credentials, timeout, cancellation, stale candidates, low confidence, changed task revisions and consequential-action review.
- Speech-worker environment tests now explicitly exclude `OPENROUTER_API_KEY`.
- The user configured OpenRouter and `npm run decision:smoke` returned `fill-origin` at 0.93 confidence with `executed: false`, confirming the live Decisions API response shape.
- `npm run browser:smoke` passed against a local controlled fixture. Jev selected `fill-origin`, `fill-destination`, `fill-departure-date` and `submit-flight-search`; Playwright verified fresh state after every action and extracted one typed CCJ → AUH result. `bookingExecuted` remained false.
- Presenting three equivalent fill candidates initially produced a low-confidence review, proving the confidence gate. Field ordering is now deterministic so model confidence is reserved for whether the bounded next step should proceed, pause or stop.
- Driver tests cover allowlisted observations, private action execution, stale observation rejection, fresh verification, typed result extraction and password/OTP/CAPTCHA pauses without sensitive values.
- Portal tests verify that Alhind/FlyCreative aliases resolve only through their existing environment variables, reject unsafe URLs and never place URLs in tasks.
- The Alhind fixture test selects CCJ/AUH from autocomplete, commits the date, submits and accepts the read-only search confirmation, then extracts a typed result. Login tests prove username/password values are excluded from observations. The adapter refuses FlyCreative tasks.
- Global push-to-talk is registered in the Rust host as Control+Space without requiring Input Monitoring permission. Press/release events drive the existing capture lifecycle even when the window is unfocused. Unit/UI tests verify press/release behavior, the minimal surface, automatic low-risk execution, consequential confirmation and result rendering. Rust passes the OS application-data profile path to Node; the UI never receives it.
- A live authenticated Alhind run filled the requested route and date and reached a populated results page after its Notes/search interruption. No booking or payment action exists. Structured in-app extraction uses the observed BOOK-card shape and is covered by the browser fixture; a clean rerun will validate the complete UI result handoff. FlyCreative search automation, packaged Playwright runtime and Windows validation have not been performed.
