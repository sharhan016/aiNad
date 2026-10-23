// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

async function extension(html: string, captchaTestOnly = false, fillCredentials = false) {
  document.body.innerHTML = html;
  const sent: unknown[] = [];
  let handler: (message: unknown) => Promise<void> = async () => {};
  const click = vi.fn(); document.querySelector("button,a")?.addEventListener("click", click);
  const runtime = {
    id: "test-extension", lastError: undefined,
    connectNative: () => ({ postMessage: (message: unknown) => sent.push(message), onMessage: { addListener: (fn: typeof handler) => { handler = fn; } }, onDisconnect: { addListener: vi.fn() } }),
    onMessage: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() },
  };
  const context = vm.createContext({
    chrome: { runtime, tabs: { query: async () => [{ id: 1, windowId: 2, url: "https://www.flycreative.in/b2bweb/info" }], update: async () => ({ id: 1, windowId: 2 }), get: async () => ({ status: "complete", url: "https://www.flycreative.in/b2bweb/info" }) }, windows: { update: vi.fn() }, scripting: { executeScript: async ({ func, args }: { func: (...args: unknown[]) => unknown; args: unknown[] }) => [{ result: await func(...args) }] } },
    importScripts: () => {},
    document, location: { origin: "https://www.flycreative.in", pathname: "/b2bweb/info" },
    getComputedStyle, HTMLInputElement, Event, URL, setTimeout, setInterval: () => 1, clearInterval: vi.fn(),
  });
  if (captchaTestOnly) for (const image of document.querySelectorAll('img')) {
    Object.defineProperty(image, 'naturalWidth', { value: 100 });
    Object.defineProperty(image, 'naturalHeight', { value: 30 });
    Object.defineProperty(image, 'complete', { value: true });
  }
  // jsdom has no layout; give elements deterministic visible rectangles.
  for (const el of document.querySelectorAll("*")) Object.defineProperty(el, "getClientRects", { configurable: true, value: () => [{ width: 100, height: 20 }] });
  vm.runInContext(readFileSync("integrations/flycreative/extension/background.js", "utf8"), context);
  // The native listener intentionally returns immediately; flush async work.
  const deliver = async (message: unknown) => { handler(message); for (let i = 0; i < 20; i++) await Promise.resolve(); };
  await deliver({ command: "authenticate", id: "run", captchaTestOnly, fillCredentials });
  return { deliver, sent, click, context };
}
it("fills known fields, pauses for CAPTCHA, and submits once only after explicit resume", async () => {
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><input placeholder="Captcha"><img alt="Captcha"><button>Login</button>');
  expect(f.sent).toContainEqual({ id: "run", status: "login_required" });
  await f.deliver({ command: "credentials", id: "run", username: "fixture-user", password: "fixture-secret" });
  expect((document.querySelector("#txtPassword") as HTMLInputElement).value).toBe("fixture-secret");
  expect(f.sent).toContainEqual({ id: "run", status: "waiting_captcha" });
  expect(f.click).not.toHaveBeenCalled();
  await f.deliver({ command: "resume", id: "run" });
  expect(f.click).not.toHaveBeenCalled();
  (document.querySelector('[placeholder="Captcha"]') as HTMLInputElement).value = "human-completed";
  await f.deliver({ command: "resume", id: "run" });
  await f.deliver({ command: "resume", id: "run" });
  expect(f.click).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.sent)).not.toContain("fixture-secret");
});
it("does not treat absent login fields as successful authentication", async () => {
  const f = await extension('<p>Loading...</p>');
  expect(f.sent).toContainEqual({ id: "run", status: "unknown" });
  expect(f.sent).not.toContainEqual({ id: "run", status: "authenticated" });
});
it("requires a positive signed-in marker", async () => {
  const f = await extension('<a href="/b2bweb/Logout">Logout</a>');
  expect(f.sent).toContainEqual({ id: "run", status: "authenticated" });
});
it("refuses credential use after navigation away from the allowlisted origin", async () => {
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><button>Login</button>');
  vm.runInContext('location.origin = "https://other.example"', f.context);
  await f.deliver({ command: "credentials", id: "run", username: "fixture-user", password: "fixture-secret" });
  expect((document.querySelector("#txtPassword") as HTMLInputElement).value).toBe("");
  expect(f.click).not.toHaveBeenCalled();
});

it("OCR test fills CAPTCHA but ignores credentials and all submit paths", async () => {
  const image = 'data:image/png;base64,c3ludGhldGlj';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><input placeholder="Captcha"><img alt="Captcha"><button>Login</button>', true);
  expect(f.sent).toContainEqual({ id: 'run', status: 'captcha_image', image });
  await f.deliver({ command: 'credentials', id: 'run', username: 'ignored', password: 'ignored' });
  await f.deliver({ command: 'captcha_result', id: 'run', value: 'TEST', image });
  expect((document.querySelector('[placeholder="Captcha"]') as HTMLInputElement).value).toBe('TEST');
  expect((document.querySelector('#txtPassword') as HTMLInputElement).value).toBe('');
  await f.deliver({ command: 'resume', id: 'run' });
  await vm.runInContext('submit(run)', f.context);
  expect(f.click).not.toHaveBeenCalled();
  expect(f.sent).toContainEqual({ id: 'run', status: 'captcha_filled_test' });
});
it("OCR test rejects an image changed after capture", async () => {
  const image = 'data:image/png;base64,c3ludGhldGlj';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  const capture = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><input placeholder="Captcha"><img alt="Captcha"><button>Login</button>', true);
  capture.mockReturnValue('data:image/png;base64,bmV3');
  await f.deliver({ command: 'captcha_result', id: 'run', value: 'TEST', image });
  expect((document.querySelector('[placeholder="Captcha"]') as HTMLInputElement).value).toBe('');
  expect(f.sent).toContainEqual({ id: 'run', status: 'captcha_ocr_failed' });
  expect(f.click).not.toHaveBeenCalled();
});

it("explicit credential-fill test fills all fields and still cannot submit", async () => {
  const image = 'data:image/png;base64,c3ludGhldGlj';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><input placeholder="Captcha"><img alt="Captcha"><button>Login</button>', true, true);
  expect(f.sent).toContainEqual({ id: 'run', status: 'login_required' });
  await f.deliver({ command: 'credentials', id: 'run', username: 'fixture-user', password: 'fixture-secret' });
  expect((document.querySelector('#txtMobileNumber') as HTMLInputElement).value).toBe('fixture-user');
  expect((document.querySelector('#txtPassword') as HTMLInputElement).value).toBe('fixture-secret');
  expect(f.sent).toContainEqual({ id: 'run', status: 'captcha_image', image });
  await f.deliver({ command: 'captcha_result', id: 'run', value: 'TEST', image });
  await f.deliver({ command: 'resume', id: 'run' });
  await vm.runInContext('submit(run)', f.context);
  expect(f.click).not.toHaveBeenCalled();
  expect((document.querySelector('[placeholder="Captcha"]') as HTMLInputElement).value).toBe('TEST');
  expect(JSON.stringify(f.sent)).not.toContain('fixture-secret');
});

it("targets the observed anonymous Angular OTP field and fills without submitting", async () => {
  const f = await extension('<p>Enter the OTP to sign in.</p><input ng-model="LoginOTP" type="password" maxlength="4"><button>Submit</button>');
  expect(f.sent).toContainEqual({ id: 'run', status: 'waiting_otp' });
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'A1B2', submit: false });
  expect((document.querySelector('[ng-model="LoginOTP"]') as HTMLInputElement).value).toBe('A1B2');
  expect(f.sent).toContainEqual({ id: 'run', status: 'otp_filled' });
  expect(f.click).not.toHaveBeenCalled();
  expect(JSON.stringify(f.sent)).not.toContain('A1B2');
});
it("submits an OTP once only when explicitly requested", async () => {
  const f = await extension('<input ng-model="LoginOTP" type="password" maxlength="4"><button>Submit</button>');
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'A1B2', submit: true });
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'C3D4', submit: true });
  expect(f.click).toHaveBeenCalledOnce();
  expect(f.sent).toContainEqual({ id: 'run', status: 'otp_submitted' });
});
it("refuses OTP filling in CAPTCHA-only test mode", async () => {
  const f = await extension('<input ng-model="LoginOTP" type="password" maxlength="4"><button>Submit</button>', true);
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'A1B2', submit: true });
  expect((document.querySelector('[ng-model="LoginOTP"]') as HTMLInputElement).value).toBe('');
  expect(f.click).not.toHaveBeenCalled();
});

it("OTP fill-only mode fills a supplied test code and rejects every submit path", async () => {
  const f = await extension('<input ng-model="LoginOTP" type="password" maxlength="4"><button>Submit</button>');
  vm.runInContext('run.otpFillOnly = true', f.context);
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: true });
  expect((document.querySelector('[ng-model="LoginOTP"]') as HTMLInputElement).value).toBe('');
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: false });
  expect((document.querySelector('[ng-model="LoginOTP"]') as HTMLInputElement).value).toBe('1234');
  await f.deliver({ command: 'resume', id: 'run' });
  await vm.runInContext('submit(run)', f.context);
  expect(f.click).not.toHaveBeenCalled();
});

it("login/cancel test clicks Login once, fills OTP, and clicks Cancel without OTP Submit", async () => {
  const image = 'data:image/png;base64,c3ludGhldGlj';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><input placeholder="Captcha"><img alt="Captcha"><button>Login</button>');
  const img = document.querySelector('img')!;
  Object.defineProperties(img, { naturalWidth: { value: 100 }, naturalHeight: { value: 30 }, complete: { value: true } });
  vm.runInContext('run.loginOtpCancelTest = true', f.context);
  await f.deliver({ command: 'credentials', id: 'run', username: 'fixture-user', password: 'fixture-secret' });
  expect(f.sent).toContainEqual({ id: 'run', status: 'captcha_image', image });
  await f.deliver({ command: 'captcha_result', id: 'run', value: 'TEST', image });
  expect(f.click).toHaveBeenCalledOnce();
  document.body.innerHTML = '<div class="modal-content"><input ng-model="LoginOTP" type="password" maxlength="4"><button id="verify">Submit</button><a id="dismiss" ng-click="CloseOTPModal();">Cancel</a></div>';
  for (const el of document.querySelectorAll('*')) Object.defineProperty(el, 'getClientRects', { configurable: true, value: () => [{}] });
  const verify = vi.fn(), dismiss = vi.fn();
  document.querySelector('#verify')!.addEventListener('click', verify);
  document.querySelector('#dismiss')!.addEventListener('click', () => { dismiss(); document.querySelector('.modal-content')!.remove(); });
  await vm.runInContext('observe()', f.context);
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: false });
  expect((document.querySelector('[ng-model="LoginOTP"]') as HTMLInputElement).value).toBe('1234');
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: true });
  await f.deliver({ command: 'cancel_otp', id: 'run' });
  expect(dismiss).toHaveBeenCalledOnce();
  expect(verify).not.toHaveBeenCalled();
  expect(f.sent).toContainEqual({ id: 'run', status: 'otp_cancelled_test' });
});

it("fails cancellation when Cancel merely clears the OTP and leaves its popup visible", async () => {
  const f = await extension('<div class="modal-content"><input ng-model="LoginOTP" type="password" maxlength="4"><a ng-click="CloseOTPModal();">Cancel</a></div>');
  vm.runInContext('run.loginOtpCancelTest = true', f.context);
  document.querySelector('[ng-click]')!.addEventListener('click', () => { (document.querySelector('input') as HTMLInputElement).value = ''; });
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: false });
  await f.deliver({ command: 'cancel_otp', id: 'run' });
  await vi.waitFor(() => expect(f.sent).toContainEqual({ id: 'run', status: 'otp_cancel_failed' }), { timeout: 4000 });
  expect(f.sent).not.toContainEqual({ id: 'run', status: 'otp_cancelled_test' });
});

it("waits for popup opening before Cancel and verifies dismissal", async () => {
  const f = await extension('<div class="modal"><div class="modal-content"><input ng-model="LoginOTP" type="password" maxlength="4"><a ng-click="CloseOTPModal();">Cancel</a></div></div>');
  vm.runInContext('run.loginOtpCancelTest = true', f.context);
  let opening = true;
  setTimeout(() => { opening = false; }, 100);
  document.querySelector('[ng-click]')!.addEventListener('click', () => { if (!opening) document.querySelector('.modal')!.remove(); });
  await f.deliver({ command: 'provide_otp', id: 'run', code: '1234', submit: false });
  await f.deliver({ command: 'cancel_otp', id: 'run' });
  await vi.waitFor(() => expect(f.sent).toContainEqual({ id: 'run', status: 'otp_cancelled_test' }), { timeout: 3000 });
  expect(document.querySelector('.modal')).toBeNull();
});

it("explicit OTP verification supports a styled anchor Submit control", async () => {
  const f = await extension('<div class="modal-content"><input ng-model="LoginOTP" type="password" maxlength="4"><a>Submit</a></div>');
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'A1B2', submit: true });
  expect(f.click).toHaveBeenCalledOnce();
  expect(f.sent).toContainEqual({ id: 'run', status: 'otp_submitted' });
});
it("keeps a filled OTP ready while waiting for an explicit action", async () => {
  const f = await extension('<input ng-model="LoginOTP" type="password" maxlength="4"><button>Submit</button>');
  await f.deliver({ command: 'provide_otp', id: 'run', code: 'A1B2', submit: false });
  await vm.runInContext('observe()', f.context);
  expect(vm.runInContext('run.status', f.context)).toBe('otp_filled');
  expect(f.click).not.toHaveBeenCalled();
});

it('recognizes the signed-in dashboard on the bare FlyCreative origin', async () => {
  const f = await extension('<a>Welcome: fixture agent</a><a>AIRLINE</a>');
  vm.runInContext('location.origin="https://flycreative.in"; location.pathname="/wlweb/Account/Dashboard"',f.context);
  expect(await vm.runInContext('pageOperation(1,"observe")',f.context)).toBe('authenticated');
});
it('does not send credentials into a wlweb page with no positive account marker', async () => {
  const f = await extension('<input id="txtMobileNumber"><input id="txtPassword" type="password"><button>Login</button>');
  vm.runInContext('location.origin="https://flycreative.in"; location.pathname="/wlweb/Account/Dashboard"',f.context);
  expect(await vm.runInContext('pageOperation(1,"fill",{username:"fixture",password:"secret"})',f.context)).toBe('unknown');
  expect((document.querySelector('#txtPassword') as HTMLInputElement).value).toBe('');
});

it('reports session expiry explicitly instead of claiming authentication', async () => {
  const f = await extension('<p>Session expired</p>');
  vm.runInContext('location.origin="https://flycreative.in"; location.pathname="/wlweb/Account/TimeOut"',f.context);
  expect(await vm.runInContext('pageOperation(1,"observe")',f.context)).toBe('session_expired');
});
