# aiNad active implementation plan

This is the active execution sequence for the existing `ARCHITECTURE.md` master roadmap. It does not replace or reduce the V0 → V1 → V2 architecture. Finish each phase's acceptance gate before moving to the next phase unless a production-blocking defect requires a narrow fix.

## Current position

- **V0 foundation — complete:** push-to-talk audio, faster-whisper, intent parsing, structured tasks, lifecycle handling and consequence-based confirmation.
- **V1 phase 1 — complete:** companion/full-mode transition, avatar hold-to-talk, global push-to-talk, automatic execution of supported low-risk tasks and persistent browser ownership.
- **V1 phase 2 — functionally complete, UI polish deferred:** Alhind login/manual-authentication pause, automatic resume, Notes-dialog handling, search execution and structured fare extraction. The compact feedback panel works but still needs a later visual pass.
- **V1 phase 3 — implemented, live validation pending:** session working memory, deterministic contextual follow-ups, partial clarification merging and context-aware semantic parsing/cache isolation.
- **V1 phase 4 — in progress:** the normalized offer contract and Alhind migration are implemented; the FlyCreative search adapter and live authentication validation remain.
- **V1 phase 5 — foundation started:** deterministic lowest-overall and configured preferred-airline ranking are implemented for normalized offers. Cross-portal comparison, persistence and customer quote policy follow after FlyCreative works.
- **V1 phase 6 — after result intelligence:** recovery hardening and focused companion feedback cleanup.
- **V1 release phase — last:** package runtimes and validate the complete flow on a clean Windows 11 machine.

## Phase 3 — conversational working memory

Implementation status: the in-memory boundary, portal/date/route follow-ups, pending-slot answers, resolved-date preservation, bounded semantic context and context-aware cache keys are implemented. Live voice validation remains. A dedicated user-facing “clear previous context” interaction remains deferred until the companion control surface is revised; the memory boundary already exposes clearing and app restart clears it.

### Problem

Each recording is currently parsed as an independent command. Starting a new request clears the active task, so a follow-up such as “check FlyCreative also” has no origin, destination or date even when the immediately preceding task contained them.

### Intended behavior

Given this completed task:

```text
Search Calicut to Dubai tomorrow on Alhind
→ CCJ → DXB, resolved departure date, portal alhind
```

the next command:

```text
Check FlyCreative also
```

must become a new task with:

```text
origin CCJ + destination DXB + same resolved departure date + portal flycreative
```

Explicit new details override remembered details. For example, “same search on FlyCreative for Friday” keeps the route, replaces the date and replaces the portal.

### Memory boundary

Add a provider-independent `ConversationMemory` interface with an in-memory V1 implementation. Keep it separate from the intent cache:

- **Intent cache:** reuses a parser result for the same transcript/date context to reduce provider cost.
- **Conversation memory:** holds typed facts from prior turns so a different transcript can refer to them.

V1 memory is session-scoped and disappears when aiNad exits. SQLite persistence belongs to V2 and can later implement the same interface.

Store only:

- last validated task and task type;
- canonical task fields plus original spoken forms;
- the already-resolved absolute departure date and timezone;
- last portal;
- pending clarification draft and which fields are missing;
- completion status and a bounded result summary;
- turn timestamp and revision/provenance for every inherited field.

Do not store audio, credentials, OTPs, cookies, full page content, provider payloads or confirmation grants.

### Follow-up resolution rules

1. Parse explicit fields in the new utterance first.
2. Treat phrases such as “also”, “same search”, “there too” and their supported Malayalam equivalents as follow-up signals.
3. Inherit only missing fields from a recent compatible task of the same type.
4. While clarification is pending, treat the next short answer as a candidate value for the specifically missing field.
5. Explicit values always replace inherited values.
6. Reuse the previous absolute departure date; do not recalculate its original relative phrase on a later day.
7. Never inherit authorization or confirmation. Consequential actions require a new action-specific confirmation.
8. Never infer across incompatible task types or after memory expiry; ask a focused clarification instead.
9. Record field provenance (`explicit`, `inherited`, or `default`) so the UI can explain the interpreted task when needed.

### Implementation sequence

1. Define `ConversationMemory`, a typed flight-task memory record and an in-memory implementation behind the core/backend boundary.
2. Add a contextual intent adapter ahead of provider parsing. It should resolve common follow-ups deterministically, including portal-only follow-ups, without an OpenAI call.
3. Preserve partial task drafts when clarification is required and merge the next answer only into the missing slots.
4. Include bounded structured context in the semantic parser only when deterministic continuation cannot resolve the turn. Update the intent-cache key with a hash of that context so responses cannot leak across conversations.
5. Commit validated tasks and completion outcomes to memory; cancellation must stop execution without erasing the last successfully completed task.
6. Add a user command and internal API to clear conversational memory. App shutdown clears V1 memory automatically.
7. Show a concise interpretation before/during execution, for example `Using previous route: CCJ → DXB · 2026-10-01 · FlyCreative`, without adding a new confirmation step.

### Phase 3 acceptance gate

- “Check FlyCreative also” inherits route and date from the last completed Alhind search and changes only the portal.
- “Same search tomorrow” retains route/portal and changes the date.
- “Use AUH instead” updates only the destination when the reference is unambiguous.
- A reply to a pending missing-origin clarification fills the origin without asking again for known destination/date fields.
- An unrelated new command does not silently inherit flight fields.
- Expired or ambiguous context produces one focused question.
- Follow-ups resolved deterministically do not call OpenAI; semantic follow-ups use a context-aware cache key.
- No inherited field can carry confirmation or permission to a consequential action.

## Phase 4 — normalized offer contract and FlyCreative adapter

First define the richer normalized offer contract from [`docs/RESULTS_AND_PRICING.md`](docs/RESULTS_AND_PRICING.md) and migrate Alhind extraction to it without changing the working search flow. Then use the existing configured `FLYCREATIVE_PORTAL_URL` and the same `AutomationDriver` boundary. Inspect the authenticated portal workflow when implementation begins, then add portal-specific observation, form filling, submission, interruption handling and normalized result extraction. Do not add a generic travel-site workflow. The future third portal must plug into this contract rather than changing the comparison layer.

Implementation status: the first normalized `FlightOffer` contract, provenance fields and Alhind migration are complete. Alhind now preserves visible duration, stop count, baggage, refundability and remaining-seat data when available, while explicitly marking unavailable comparison fields. FlyCreative remains the next adapter; its portal-specific selectors and result model must be based on an authenticated session rather than guessed before OTP access is available.

Use `npm run flycreative:inspect` with the aiNad desktop app closed to open the configured FlyCreative URL in the persistent aiNad Chrome profile. It defaults to the inspection target `CCJ → DXB · 2026-10-01`; optional `--origin`, `--destination` and `--date` arguments replace it. This command deliberately launches ordinary Chrome without Playwright or a DevTools Protocol connection because FlyCreative's public `jsNoDevTools.js` terminates sessions when its console timing probe detects that connection (restriction code `P`). Page inspection is therefore manual.

The FlyCreative automation adapter cannot use the current Playwright/CDP driver. Keep the controller and `AutomationDriver` contract unchanged, but implement this portal through a non-CDP mechanism after the authenticated workflow is documented. Evaluate an aiNad Chrome content-extension bridge first because it remains DOM-aware and cross-platform; keep native Windows UI Automation and macOS Accessibility as isolated fallbacks. Do not block, alter or bypass the portal's protection script.

Acceptance requires a live search, typed fare extraction, authentication pause/resume, no booking/payment action and the contextual follow-up from phase 3 executing against FlyCreative.

## Phase 5 — result intelligence and agency pricing

Follow [`docs/RESULTS_AND_PRICING.md`](docs/RESULTS_AND_PRICING.md). Replace the raw “N flights found” output with a deterministic shortlist: lowest overall, best fare for each configured preferred airline and cheapest portal for matching itineraries. Preserve the full result list as details.

Implementation status: normalized offers now produce a deterministic lowest-overall selection and the lowest available fare for each airline configured through `AINAD_PREFERRED_AIRLINES`. The companion and full window show this shortlist while retaining all extracted fares. Offers in different currencies are explicitly left unranked until a currency policy exists. Cross-portal grouping, stored fare snapshots and quote policy remain pending.

Introduce normalized offers with portal/time provenance, cross-portal itinerary grouping and configurable ranking. Add a persistent customer quote ledger and versioned business-policy provider. If a refreshed acquisition fare exceeds the amount already committed to the customer, retain the committed customer amount, report the expected loss and recommend the cheapest eligible portal. No model may perform or override this arithmetic.

General personal memory remains V2, but customer quotes and fare snapshots are operational business records and therefore require SQLite persistence in this phase behind repository interfaces.

Acceptance includes correct lowest/preferred-airline picks, matching itinerary comparison across portals, staleness handling and the documented negative-margin scenario. Booking/payment remain outside this phase and confirmation-gated.

## Phase 6 — V1 product hardening

- Improve bounded recovery for ordinary navigation/session failures.
- Calibrate Jev confidence and review behavior with real multi-candidate cases.
- Refine the companion feedback layout after workflow correctness is stable; keep feedback below the avatar and avoid blocking browser controls.
- Replace the technical placeholder avatar asset/animation when the final rigged character is available; preserve the current replaceable VRM renderer.
- Finish multilingual command fixtures and latency/accuracy measurements.

## V1 release phase — Windows 11

- Bundle Node, Python/faster-whisper, model assets and Playwright/Chrome requirements.
- Validate microphone, global push-to-talk, WebView2, process cleanup, persistent browser profile, authentication and both portal workflows on a clean Windows 11 machine.
- Test DPI scaling, multiple monitors and companion always-on-top behavior.
- Do not claim Windows support until this gate passes.

## V2 remains planned

Persistent SQLite-backed personal history/preferences, long-running resumable tasks, Windows desktop UI Automation, file/email/calendar adapters, wake word, continuous listening, TTS and broader consequence-gated autonomy remain V2 work. Persistent personal memory must implement the same memory boundary introduced in phase 3 rather than replacing the controller architecture. The V1 quote ledger is separate operational business storage and does not become general assistant memory.
