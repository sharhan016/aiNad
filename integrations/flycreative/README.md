# aiNad → ordinary Chrome: FlyCreative authentication POC

This integration authenticates only. It does not implement flight searching or reuse Alhind's Playwright browser. The original sibling read-only extension remains separate.

## Flow

aiNad's existing parser and confirmed task dispatch route FlyCreative requests to `FlyCreativeAuthRunner`. Chrome's extension opens or activates the FlyCreative tab, checks the page, receives credentials from the backend only for an active login task, fills the two known fields, and submits once. With CAPTCHA, it fills the fields then waits for the human to complete verification and explicitly Resume. It watches for a positive Logout/Sign out marker before reporting authentication success. An unknown page never counts as authenticated.

The extension uses Chrome native messaging, not an HTTP listener. A single allowlisted extension origin connects to a Node native host, which relays to aiNad over a same-user Unix socket in a mode-0700 directory, with a mode-0600 socket. Credentials come only from `FLYCREATIVE_PORTAL_USERNAME` and `FLYCREATIVE_PORTAL_PASSWORD` in backend configuration. No credentials in logs, command-line arguments, Chrome storage, popup messages, or saved reports. Values are necessarily entered into the intended FlyCreative page for login. The native host never loads `.env` itself.

## macOS setup

1. From the aiNad root, run `node integrations/flycreative/install-host.mjs`. This registers `org.ainad.flycreative` in the current user's Chrome NativeMessagingHosts directory. Its allowlist is derived from the extension's committed public manifest key. The generated launcher uses the current absolute Node path.
2. In normal Chrome's `chrome://extensions`, Load unpacked → `integrations/flycreative/extension`. Grant this extension the requested FlyCreative/native-messaging access. No automation flags, protection changes, or debug protocols are used.
3. Restart aiNad's backend after building (`npm run build:backend`). Say “Open FlyCreative”, or run `node integrations/flycreative/smoke.mjs` from the repo root for the actual backend protocol → parser → dispatcher test.
4. Complete CAPTCHA yourself in Chrome, then choose Resume in aiNad or **Resume login after manual CAPTCHA** in the extension. In the smoke terminal, type `resume`. A human may instead complete verification and submit manually; aiNad continues observing for the positive authentication marker.
5. The aiNad snapshot reports `waiting_for_user`, `completed`, or `failed`. The smoke prints only stage/status and fixed safe messages. Type `cancel` to stop. Timeout is five minutes; cancellation stops future actions and the browser tab stays open.

If Chrome is already open but the bridge is disconnected, open the extension and choose **Connect to aiNad**. Only one aiNad process can own this POC socket at a time; stop a previous smoke before starting the desktop workflow.

## Scope and limits

- Native-host installation currently supports macOS only.
- A trusted same-user local process can access local app resources; this is not a boundary against malicious code running as the OS user. The extension itself is privileged and must remain trusted.
- Signed-in detection requires observed visible Logout/Sign out controls. A changed website may return unknown and require an adapter update.
- No automatic CAPTCHA solving or retry after login submission. A submitted request without a positive authenticated marker remains unverified and times out.
- Cancellation cannot undo an already-dispatched click or revoke credentials already entered into the intended page.
- No global cleanup of entered login fields on cancellation, no password storage integration, and no production credential transport lifecycle has been claimed.
- FlyCreative flight requests currently stop after authentication with the explicit message that no search was executed.

## Checks

`npx vitest run apps/backend/src/flycreative-auth.test.ts apps/backend/src/flycreative-extension.test.ts apps/backend/src/browser-runner.test.ts apps/backend/src/automation-factory.test.ts`

`npm run typecheck && npm run build:backend`

Tests use synthetic credentials only, including stale/cancelled task rejection, single credential delivery, CAPTCHA pause/resume, single submission, unknown-page handling, positive authentication detection, and origin rejection.

## Remove

Remove **aiNad FlyCreative Auth POC** in Chrome, then remove only the user manifest `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/org.ainad.flycreative.json`. The original read-only inspector is a different extension.

## CAPTCHA OCR field-fill test (no login)

Run `node integrations/flycreative/smoke.mjs --captcha-test` after building the backend and reloading the extension. This sets `AINAD_FLYCREATIVE_CAPTCHA_TEST=1` for the test backend. In this mode aiNad does not send username/password, and both native and popup Resume actions cannot submit. The worker sends only the visible CAPTCHA PNG through the private native bridge. Local `/opt/homebrew/bin/tesseract` reads the image in memory; no image is written to disk or sent to a remote OCR service. Install Tesseract separately with Homebrew if needed.

There is one OCR attempt per task. The extension compares the current image pixels against the captured image before filling and rejects changed images. A tainted/unreadable canvas, ambiguous image/field selection, missing OCR executable, unsupported OCR output or timeout produces a fixed failure status. Recognized output is limited to 4–8 uppercase alphanumeric characters; this is format validation, not a confidence guarantee. It may be wrong. Filling does not establish that FlyCreative accepts the value. The smoke cancels and exits after a fill/failure status, leaving the field visible for inspection. It never clicks Login.

The normal authentication workflow still pauses for manual CAPTCHA completion. The OCR test is a separate, explicit mode and is not wired into normal login submission. Live CAPTCHA solving/filling requires action-time user confirmation under the computer-use policy.

To also fill the configured backend credentials while keeping Login disabled, run `node integrations/flycreative/smoke.mjs --captcha-test --fill-credentials`. This explicitly enables `AINAD_FLYCREATIVE_CAPTCHA_TEST_FILL_CREDENTIALS=1` for that test. The worker fills credentials first, then captures/recognizes/fills CAPTCHA; Resume and submission stay disabled.

## OTP handoff

The live login OTP dialog contains a masked four-character input with Angular binding `ng-model="LoginOTP"` and no id/name. The integration targets the unique visible `input[ng-model="LoginOTP"]` with `maxlength="4"`, independently from login password and forgot-password OTP fields. A unique visible Submit control is required before an explicit verification action.

Normal tasks report `waiting_otp` to aiNad. In the main desktop window, enter a valid four-character code in **One-time code**, then select **Fill OTP only** or **Verify OTP**. `provide_otp` is a dedicated Tauri/backend request with the current task ID, ephemeral code and an explicit submit boolean; it does not use speech parsing, transcript/context memory, `.env`, logs or status payloads. The React input clears immediately. Cancelled/stale tasks, invalid format, non-OTP state and duplicate submission are rejected. Only one OTP submit attempt is allowed per task; a retry requires a new task. CAPTCHA test and read-only inspection modes reject OTP entry/submission.

A code entered directly in Chrome can still be submitted by the human, while aiNad observes for the authenticated marker. No inbox/SMS retrieval, fabricated live OTP, automatic resend or code guessing is implemented. Actual OTP correctness, expiry/rejection behavior and authentication completion need a real-code acceptance test. Rebuild/restart the desktop app to load the new native command and UI; reload the integrated Chrome extension after source changes. In companion mode, return to the main window for the OTP-entry controls.

`node integrations/flycreative/smoke.mjs --otp-inspect` performs a read-only existing-dialog check through the real aiNad pipeline and cancels/exits after detecting OTP or an unknown state. It neither fills fields nor submits. The normal authentication smoke remains interactive and must be cancelled when no real OTP is available.

`node integrations/flycreative/smoke.mjs --otp-fill-test` is a fixed-fixture test supplying the assumed code 1234, not a real code lookup. It enables `AINAD_FLYCREATIVE_OTP_FILL_ONLY=1`, fills without submitting, and cancels/exits after the fill status. Do not use this fixture as a real authentication attempt.

`node integrations/flycreative/smoke.mjs --login-otp-cancel-test` runs the explicitly authorized test sequence: environment credentials → local CAPTCHA OCR → Login → assumed OTP 1234 → Cancel. It blocks OTP submission. This uses a fixed OTP fixture, never a real verification code. Cancel is an anchor with ng-click="CloseOTPModal();". The runner scopes to the OTP dialog, waits for opening animations, invokes Cancel and verifies dismissal before reporting success.

### Cancel regression fix

Do not assume the styled Cancel control is a button: the live OTP Cancel is an anchor. The adapter matches the exact `CloseOTPModal();` binding within the OTP modal content, supports anchor/button controls, waits for modal opening animation and polls visibility after cancellation. It does not hide DOM elements directly. A cleared field with a still-visible popup fails the test. OTP Submit remains blocked in the login/OTP-cancel test. The smoke exits nonzero on automation failure.

Add `--visual` to the login/OTP-cancel smoke for approximately 2.5-second pauses at the main milestones. These pauses are limited to the test, check cancellation before further work, and never enable OTP submission. Normal Verify OTP continues to require an explicit task-bound code and submit=true.

## Companion-mode spoken OTP

Launch aiNad with `AINAD_FLYCREATIVE_AUTO_CAPTCHA=true AINAD_FLYCREATIVE_OTP_ACTION=cancel npm run dev` for the current interactive test. These are ordinary backend settings; they can also be set in the ignored `.env` before restarting. Accepted OTP actions are `fill` (default), `cancel` (fill and verify cancellation) and `submit` (fill and explicitly submit a genuine code). Do not use assumed codes in submit mode.

Make a complete spoken flight request naming FlyCreative. This currently runs authentication only, not a flight search. After the OTP prompt, hold Companion again and say four digits, e.g. “five four three one” or “OTP is five four three one”. The special local-speech path preserves the existing task and passes the spoken digits to it without invoking the intent parser/LLM or recording the code in transcript, conversation memory, snapshots or diagnostics. Ambiguous/non-four-digit speech is rejected and can be retried. It does not use any hardcoded OTP.

In cancel mode the backend waits for the extension's OTP-fill acknowledgement before requesting Cancel. It completes the test only after verified popup dismissal and displays that no flight search or OTP submission occurred. Submission is blocked in both backend and extension while this mode is active. In submit mode the same task-scoped voice route can submit a supplied code once; real-code acceptance has not been tested.

## Airline selector preference

Leave the pre-search airline selector untouched at its default All Airlines setting. Do not open the picker, type an airline, select a carrier, or click Reset during automation. Airline preferences may be applied to extracted results without changing this search control.
