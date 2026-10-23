# Alhind extension execution

Alhind tasks now use the same Chrome extension, native host (`org.ainad.flycreative`), private Unix socket and backend task lifecycle as FlyCreative. `extension/alhind.js` owns Alhind DOM operations; FlyCreative keeps its existing handler. The extension ID and native-host registration stay the same. Reload extension version 0.4.0 and allow `https://agents.alhind.com/*`.

`PortalTaskRunner` routes both portal IDs to the shared bridge. An Alhind task starts with `alhind_authenticate`; subsequent credentials, OTP and search commands retain the existing per-task UUID protocol. The handler reuses an Alhind tab, positively checks the Logout marker, waits through manual verification, fills and commits airport suggestions, selects the date, submits one search and handles its OK confirmation. It never changes Specific Airline or clicks BOOK.

Optional `ALHIND_PORTAL_USERNAME` / `ALHIND_PORTAL_PASSWORD` are read only by the backend and sent to the active task when login is required. Without them, sign in manually in Chrome; the same task continues. CAPTCHA remains manual. OTP supports 4–10 characters (spoken digits preserve leading zeroes); `AINAD_ALHIND_OTP_ACTION=fill` disables automatic spoken-OTP submission, otherwise it submits once. Credentials and OTP are not logged or saved by the extension.

Result-card text, pseudo-element text and bounded attributes return through native messaging. `apps/backend/src/alhind-extension.ts` validates that transport and calls the existing `parseAlhindResultCards` parser, followed by the existing offer normalization. Origin and task ID are checked before accepting results.

The Playwright adapter, parser, selectors, utilities, tests and browser configuration are preserved. The active task router does not invoke the Playwright runner. Standalone legacy tooling remains available; switching the active route back would require an explicit code change.

Focused tests cover portal routing, authentication states, OTP, airport commitment, date/search validation, generic OK confirmation, card parsing, stale/cross-portal messages and a real private-socket/native-host round trip. FlyCreative regression tests, type checking and backend build also pass. Live acceptance results are recorded separately; fresh login/OTP must not be inferred from a test using an already signed-in session.

## Live acceptance — 17 October 2026

The installed 0.4.0 extension connected to the real backend/native-host bridge, detected the existing signed-in session, submitted CCJ → DXB for 25 October 2026 and returned normalized offers to the completed task. Example: SpiceJet SG-5154, ₹18,999, 250 minutes, nonstop, 30 KG baggage. No airline filter or booking action was used.

Initial attempts exposed the focus-driven airport widget and an unscoped OK confirmation; both were corrected and covered by focused tests before the successful clean run. Fresh credential/OTP submission is tested with synthetic fixtures and transport tests, but was not repeated live because the user had already signed in. Restart aiNad with `npm run dev` to load the rebuilt task router.

## Requests naming both portals

A flight command naming both Alhind and FlyCreative starts both handlers concurrently over the same native connection. Each handler has independent state and a task UUID. The backend retains their progress and fares in one search session; failure of one portal does not discard the other’s results. A single-portal command still starts only that portal. OTP recording is scoped to the displayed portal prompt and stays pinned to that portal until the recording is consumed.

Example: “30th October, Dubai to Calicut, check on Alhind and FlyCreative.” Reload the extension after updating its worker scripts, then restart aiNad with `npm run dev`. No additional host permission is required.
