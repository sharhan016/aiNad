# V0 validation

## Automated checks

TypeScript tests cover task states, original/mixed-language preservation, city vs airport payloads, missing origin, date/timezone boundaries, silence, model failure/retry, microphone error state, late-result cancellation, transcript revision invalidation, schema/refusal/network errors, key isolation and review UI behavior.

Python tests exercise lazy segment consumption, Unicode output, transcription (not translation), model reuse, compute fallback, configuration constraints and audio-path containment. Native tests cover audio conversion. These are not claims of real microphone or bilingual accuracy.

## Live validation and metrics

Updated during implementation. The environment has no OPENAI_API_KEY, so live OpenAI semantic accuracy and parser latency cannot be measured here. Controlled provider-response fixtures validate integration only.

The development Mac is ARM64 with 8 GB RAM. Local synthetic English audio is used for a smoke benchmark; it does not replace user-spoken English or Malayalam/mixed-language recordings. No Malayalam voice is installed in the system speech synthesizer. Human-recorded bilingual acceptance fixtures remain required.

Run a speech benchmark with an untracked local JSON manifest:

```json
[
  {"audio":"english.wav","language":"en","expectedTerms":["tomorrow"]},
  {"audio":"malayalam.wav","language":"ml","expectedTerms":["നാളെ"]},
  {"audio":"mixed.wav","language":"auto","expectedTerms":["Dubai"]}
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
