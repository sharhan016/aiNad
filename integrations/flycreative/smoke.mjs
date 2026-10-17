// Exercise the real aiNad request parser -> task dispatcher -> extension bridge.
// No credentials in arguments, output, or saved results. CAPTCHA stays manual.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const visual = process.argv.includes('--visual');
const loginOtpCancelTest = process.argv.includes('--login-otp-cancel-test');
let otpCancelRequested = false;
const otpFillTest = process.argv.includes('--otp-fill-test');
let otpDelivered = false;
const otpInspect = process.argv.includes('--otp-inspect');
const captchaTest = process.argv.includes('--captcha-test');
const child = spawn(process.execPath, ['apps/backend/dist/main.mjs'], { cwd: process.cwd(), env: { ...process.env, ...(visual ? { AINAD_FLYCREATIVE_VISUAL_TEST: '1' } : {}), ...(loginOtpCancelTest ? { AINAD_FLYCREATIVE_LOGIN_OTP_CANCEL_TEST: '1' } : {}), ...(otpFillTest ? { AINAD_FLYCREATIVE_OTP_FILL_ONLY: '1' } : {}), ...(otpInspect ? { AINAD_FLYCREATIVE_OTP_INSPECT: '1' } : {}), ...(captchaTest ? { AINAD_FLYCREATIVE_CAPTCHA_TEST: '1', AINAD_FLYCREATIVE_CAPTCHA_TEST_FILL_CREDENTIALS: process.argv.includes('--fill-credentials') ? '1' : '0' } : {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
let sequence = 0, last = '', stopped = false, testFailed = false;
const send = (method, params = {}) => child.stdin.write(JSON.stringify({ v: 1, id: String(++sequence), method, params }) + '\n');
const sendVisual = (method, params) => { if (!visual) send(method, params); else setTimeout(() => { if (!stopped && child.exitCode === null) send(method, params); }, 2500); };
const lines = createInterface({ input: child.stdout });
lines.on('line', line => {
  let message; try { message = JSON.parse(line); } catch { return; }
  if (message.event === 'ready') send('initialize');
  if (message.id === '1' && message.ok) { send('edit', { text: 'Open FlyCreative' }); send('parse'); }
  if (message.ok === false) testFailed = true;
  if (message.ok === false) console.log(JSON.stringify({ error: message.error?.code }));
  const state = message.snapshot || (message.ok && message.result);
  if (!state) return;
  if (state.automation?.status === 'failed') testFailed = true;
  const next = JSON.stringify({ stage: state.stage, automation: state.automation?.status, message: state.message });
  if (next !== last) { console.log(next); last = next; }
  if (loginOtpCancelTest && !otpDelivered && /requires a four-character OTP/.test(state.message || '')) { otpDelivered = true; sendVisual('provide_otp', { taskId: state.task.id, code: '1234', submit: false }); }
  if (loginOtpCancelTest && !otpCancelRequested && /OTP filled in FlyCreative/.test(state.message || '')) { otpCancelRequested = true; sendVisual('cancel_otp_dialog', { taskId: state.task.id }); }
  if (loginOtpCancelTest && /OTP test code filled and Cancel verified/.test(state.message || '')) { stopped = true; send('cancel'); send('shutdown'); return; }
  if (otpFillTest && !otpDelivered && /requires a four-character OTP/.test(state.message || '')) { otpDelivered = true; sendVisual('provide_otp', { taskId: state.task.id, code: '1234', submit: false }); }
  if (otpFillTest && /OTP filled in FlyCreative/.test(state.message || '')) { stopped = true; send('cancel'); send('shutdown'); return; }
  if (otpInspect && /requires a four-character OTP|authentication is unverified/.test(state.message || '')) { stopped = true; send('cancel'); send('shutdown'); return; }
  if (captchaTest && /CAPTCHA OCR test/.test(state.message || '')) { stopped = true; send('cancel'); send('shutdown'); return; }
  if (state.automation?.status === 'completed' || state.automation?.status === 'failed') {
    stopped = true; send('shutdown');
  }
});
// Backend diagnostics are deliberately discarded here; no raw child output.
child.stderr.resume();
process.stdin.setEncoding('utf8');
process.stdin.on('data', text => { if (text.trim() === 'resume') send('resume_automation'); if (text.trim() === 'cancel') { stopped = true; send('cancel'); send('shutdown'); } });
child.on('exit', code => { console.log(JSON.stringify({ backendExited: code, terminalStatusObserved: stopped })); process.exit(testFailed ? 1 : code ?? 1); });
process.on('SIGINT', () => { send('cancel'); send('shutdown'); });
console.log(loginOtpCancelTest ? 'aiNad login/OTP Cancel test: OTP Submit is blocked. Success requires verified popup dismissal.' : otpFillTest ? 'aiNad OTP fill-only test: Login and OTP Submit are blocked.' : otpInspect ? 'aiNad read-only OTP dialog inspection.' : captchaTest ? 'aiNad CAPTCHA OCR field-fill test: Login submission is disabled. The test exits after fill or failure.' : 'aiNad authentication smoke: complete CAPTCHA in Chrome, then use extension Resume or type resume here. Type cancel to stop.');
