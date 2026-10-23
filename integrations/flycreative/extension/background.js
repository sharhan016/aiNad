importScripts('flight-search.js');
importScripts('alhind.js');
const HOST = 'org.ainad.flycreative';
const HOME = 'https://www.flycreative.in/b2bweb/info';
let port, run, timer, busy = false;
let connection = 'disconnected';
const allowed = raw => {
  try { const url = new URL(raw); return ['https://www.flycreative.in', 'https://flycreative.in'].includes(url.origin) && /^\/(?:b2bweb|wlweb)(?:\/|$)/i.test(url.pathname); } catch { return false; }
};
function report(status) {
  if (!run) return;
  run.status = status;
  if (run.lastReported !== status) { port?.postMessage({ id: run.id, status }); run.lastReported = status; }
}
function clear() { clearInterval(timer); timer = undefined; run = undefined; }
function connect() {
  if (port) return;
  try {
    port = chrome.runtime.connectNative(HOST);
    connection = 'connecting';
    port.onMessage.addListener(message => { void handle(message).catch(error => { if (typeof alhindRun !== 'undefined' && alhindRun?.id === message.id) alhindReport(alhindFailureStatus(error)); else if (run?.id === message.id) report('error'); }); });
    port.onDisconnect.addListener(() => {
      // Consume the native error without logging any messages or payloads.
      const unavailable = !!chrome.runtime.lastError;
      connection = unavailable ? 'native-host-unavailable' : 'disconnected';
      port = undefined; clear(); if (typeof alhindClear === 'function') alhindClear();
    });
  } catch { connection = 'native-host-unavailable'; port = undefined; }
}

// This entire function executes inside Chrome's extension isolated world.
// Credentials exist only in the one fill call; they are never returned.
async function pageOperation(tabId, operation, credentials) {
  const tab = await chrome.tabs.get(tabId);
  if (!allowed(tab.url)) throw new Error('Unexpected page');
  const results = await chrome.scripting.executeScript({
    target: { tabId }, world: 'ISOLATED',
    func: async (operation, credentials) => {
      if (!['https://www.flycreative.in', 'https://flycreative.in'].includes(location.origin) || !/^\/(?:b2bweb|wlweb)(?:\/|$)/i.test(location.pathname)) return { state: 'error' };
      const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      if (operation === 'otp_cancel_state') return { state: [...document.querySelectorAll('input[ng-model="LoginOTP"]')].some(visible) ? 'otp_still_visible' : 'otp_cancelled_test' };
      const mobile = [...document.querySelectorAll('#txtMobileNumber')].filter(visible);
      const passwords = [...document.querySelectorAll('#txtPassword')].filter(visible);
      const controls = [...document.querySelectorAll('a,button,input[type="submit"]')].filter(visible);
      const text = el => (el.textContent || el.getAttribute('value') || '').trim();
      // Positive signed-in signal is mandatory; missing login inputs alone is insufficient.
      const portalPage = /^\/wlweb\/(?:Account\/Dashboard|Flight\/Search)$/i.test(location.pathname);
      const portalMarker = [...document.querySelectorAll('a')].some(el => visible(el) && /^Welcome:/i.test(text(el)));
      const signedIn = (portalPage && portalMarker) || controls.some(el => /^(log\s*out|sign\s*out)$/i.test(text(el)) || /\/(logout|signout)(?:[/?#]|$)/i.test(el.getAttribute('href') || ''));
      if (signedIn && mobile.length === 0 && passwords.length === 0) return { state: 'authenticated' };
      if (/^\/wlweb\/Account\/TimeOut$/i.test(location.pathname)) return { state: 'session_expired' };
      if (/^\/wlweb\//i.test(location.pathname)) return { state: 'unknown' };
      const otpFields = [...document.querySelectorAll('input[ng-model="LoginOTP"]')].filter(visible);
      if (otpFields.length > 0) {
        if (otpFields.length !== 1 || otpFields[0].getAttribute('maxlength') !== '4') return { state: 'unknown' };
        if (operation === 'cancel_otp') {
          const dialog = otpFields[0].closest('.modal-content');
          if (!dialog) return { state: 'error' };
          const modal = dialog.closest('.modal');
          if (modal) {
            // Bootstrap ignores hide() while its opening transition is active.
            const animations = modal.getAnimations?.({ subtree: true }) || [];
            await Promise.race([Promise.all(animations.map(animation => animation.finished.catch(() => {}))), new Promise(resolve => setTimeout(resolve, 1500))]);
            await new Promise(resolve => setTimeout(resolve, 500));
            if (!visible(otpFields[0])) return { state: 'otp_cancel_clicked' };
          }
          const cancelButtons = [...dialog.querySelectorAll('button[ng-click],a[ng-click],input[ng-click]')].filter(el => visible(el) && /^cancel$/i.test(text(el)) && /^CloseOTPModal\(\);?$/.test(el.getAttribute('ng-click').trim()));
          if (cancelButtons.length !== 1 || cancelButtons[0].disabled) return { state: 'error' };
          // A Cancel button without type=button may default to submitting its form.
          // Cancellation must never send either the login form or the OTP form.
          const blockSubmit = event => { event.preventDefault(); event.stopImmediatePropagation(); };
          document.addEventListener('submit', blockSubmit, true);
          try {
            cancelButtons[0].click();
          } finally { document.removeEventListener('submit', blockSubmit, true); }
          return { state: 'otp_cancel_clicked' };
        }
        if (operation === 'fill_otp') {
          const field = otpFields[0];
          if (!credentials || !/^[A-Za-z0-9]{4}$/.test(credentials.code) || field.disabled || field.readOnly) return { state: 'error' };
          const submitters = controls.filter(el => /^submit$/i.test(text(el)));
          if (credentials.submit && (submitters.length !== 1 || submitters[0].disabled)) return { state: 'error' };
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(field, credentials.code);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          field.dispatchEvent(new Event('change', { bubbles: true }));
          if (credentials.submit) { submitters[0].click(); return { state: 'otp_submitted' }; }
          return { state: 'otp_filled' };
        }
        return { state: 'waiting_otp' };
      }
      const otp = [...document.querySelectorAll('input')].some(el => visible(el) && /otp|one.time|verification.code/i.test([el.id, el.name, el.autocomplete, el.getAttribute('placeholder')].join(' ')));
      const challengeFrame = [...document.querySelectorAll('iframe')].some(el => visible(el) && /captcha|challenge/i.test([el.title, el.getAttribute('src')].join(' ')));
      if (otp || challengeFrame) return { state: 'waiting_verification' };
      if (mobile.length !== 1 || passwords.length !== 1 || passwords[0].type !== 'password') return { state: 'unknown' };
      const username = mobile[0], password = passwords[0];
      if (username.disabled || password.disabled || username.readOnly || password.readOnly) return { state: 'error' };
      const captcha = [...document.querySelectorAll('input')].filter(el => visible(el) && /captcha/i.test([el.id, el.name, el.getAttribute('placeholder')].join(' ')));
      const captchaImage = [...document.querySelectorAll('img')].some(el => visible(el) && /captcha/i.test([el.alt, el.id, el.getAttribute('src')].join(' ')));
      const captchaPresent = captcha.length > 0 || captchaImage;
      // Only inspect whether the user supplied CAPTCHA text, never its contents.
      const captchaReady = captcha.length === 1 && captcha[0].value.trim().length > 0;
      const buttons = controls.filter(el => /^(login|sign\s*in)$/i.test(text(el)));
      if (operation === 'capture_captcha' || operation === 'fill_captcha') {
        const images = [...document.querySelectorAll('img')].filter(el => visible(el) && /captcha/i.test([el.alt, el.id, el.getAttribute('src')].join(' ')));
        if (images.length !== 1 || captcha.length !== 1 || !images[0].complete || images[0].naturalWidth < 1) return { state: 'captcha_ocr_failed' };
        const image = images[0];
        if (image.naturalWidth > 1000 || image.naturalHeight > 500) return { state: 'captcha_ocr_failed' };
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth * 3; canvas.height = image.naturalHeight * 3;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        let data;
        try { data = canvas.toDataURL('image/png'); } catch { return { state: 'captcha_ocr_failed' }; }
        if (data.length > 180000) return { state: 'captcha_ocr_failed' };
        if (operation === 'capture_captcha') return { state: 'captcha_image', image: data };
        if (!credentials || credentials.image !== data || !/^[A-Z0-9]{4,8}$/.test(credentials.value)) return { state: 'captcha_ocr_failed' };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(captcha[0], credentials.value);
        captcha[0].dispatchEvent(new Event('input', { bubbles: true }));
        captcha[0].dispatchEvent(new Event('change', { bubbles: true }));
        return { state: 'captcha_filled_test' };
      }
      if (operation === 'fill') {
        if (!credentials || typeof credentials.username !== 'string' || typeof credentials.password !== 'string') return { state: 'error' };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(username, credentials.username); setter.call(password, credentials.password);
        for (const el of [username, password]) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
        return { state: captchaPresent ? 'waiting_captcha' : 'filled' };
      }
      if (operation === 'submit') {
        if (captchaPresent && !captchaReady) return { state: 'waiting_captcha' };
        if (!username.value || !password.value || buttons.length !== 1 || buttons[0].disabled) return { state: 'error' };
        // Set the attempt fence before dispatching the click. No automatic retries.
        buttons[0].click();
        return { state: 'submitted' };
      }
      return { state: captchaPresent ? 'waiting_captcha' : 'login_required' };
    },
    args: [operation, credentials || null]
  });
  return operation === 'capture_captcha' ? results[0]?.result : results[0]?.result?.state || 'unknown';
}

async function observe() {
  if (!run || busy) return;
  busy = true;
  const current = run;
  try {
    const tab = await chrome.tabs.get(current.tabId);
    if (tab.status !== 'complete') return;
    if (current.observeOnly || current.otpFillOnly) {
      const state = await pageOperation(current.tabId, 'observe');
      if (run === current) report(state === 'waiting_otp' ? state : 'unknown');
      return;
    }
    if (current.captchaTestOnly) {
      if (current.fillCredentials && !current.filled) { report('login_required'); return; }
      if (current.ocrStarted) return;
      current.ocrStarted = true;
      const result = await pageOperation(current.tabId, 'capture_captcha');
      if (run !== current) return;
      if (result?.state === 'captcha_image') port?.postMessage({ id: current.id, status: 'captcha_image', image: result.image });
      else report('captcha_ocr_failed');
      return;
    }
    const state = await pageOperation(current.tabId, 'observe');
    if (run !== current) return;
    if (state === 'authenticated' || state === 'error' || state === 'session_expired') { report(state); clearInterval(timer); }
    else if (current.otpSubmitted) report(state === 'waiting_verification' ? state : 'otp_submitted');
    else if (current.otpFilled && state === 'waiting_otp') report('otp_filled');
    else if (current.submitted) report(['waiting_verification', 'waiting_otp'].includes(state) ? state : current.otpSubmitted ? 'otp_submitted' : 'submitted');
    else if (state === 'waiting_verification' || state === 'waiting_otp' || state === 'unknown') report(state);
    else if (!current.filled) report('login_required');
    else if (state === 'waiting_captcha') report('waiting_captcha');
  } catch { if (run === current) report('error'); }
  finally { busy = false; }
}
async function submit(current) {
  if (current.captchaTestOnly || current.observeOnly || current.otpFillOnly) return;
  if (run !== current || current.submitted) return;
  const tab = await chrome.tabs.get(current.tabId);
  if (tab.status !== 'complete') return;
  // Fence overlapping Resume commands and polling before the side effect.
  current.submitted = true;
  let state;
  try { state = await pageOperation(current.tabId, 'submit'); } catch { report('error'); return; }
  if (run !== current) return;
  if (state === 'waiting_captcha') current.submitted = false;
  report(state);
}
async function handle(message) {
  if (message.command === 'connected') { connection = 'connected'; return; }
  if (message.command === 'alhind_authenticate') { alhindClear(); await alhindStart(message); return; }
  if (typeof alhindRun !== 'undefined' && alhindRun?.id === message.id && message.command !== 'authenticate') { await alhindHandle(message); return; }
  if (message.command === 'authenticate') {
    clear();
    const current = { id: message.id, status: 'starting', filled: false, submitted: false, visualPauseMs: message.visualPauseMs === 2500 ? 2500 : 0, autoCaptcha: message.autoCaptcha === true, otpAction: message.otpAction, loginOtpCancelTest: message.loginOtpCancelTest === true, otpFillOnly: message.otpFillOnly === true, observeOnly: message.observeOnly === true, captchaTestOnly: message.captchaTestOnly === true, fillCredentials: message.fillCredentials === true };
    run = current;
    const tabs = await chrome.tabs.query({ url: ['https://www.flycreative.in/*', 'https://flycreative.in/*'] });
    const found = tabs.filter(tab => allowed(tab.url) && !/\/Account\/TimeOut/i.test(tab.url)).sort((a,b) => Number(/\/wlweb\//i.test(b.url)) - Number(/\/wlweb\//i.test(a.url)))[0];
    const expired = tabs.find(tab => allowed(tab.url) && /\/Account\/TimeOut/i.test(tab.url));
    const tab = found ? await chrome.tabs.update(found.id, { active: true }) : expired ? await chrome.tabs.update(expired.id, { url: HOME, active: true }) : await chrome.tabs.create({ url: HOME, active: true });
    if (run !== current) return;
    current.tabId = tab.id;
    await chrome.windows.update(tab.windowId, { focused: true });
    timer = setInterval(() => void observe(), 1500);
    await observe(); return;
  }
  if (!run || run.id !== message.id) return;
  if (message.command === 'cancel') { clear(); return; }
  if (message.command === 'flight_search') {
    if (run.searchStarted || run.status !== 'authenticated') return;
    run.searchStarted = true; clearInterval(timer);
    void searchFlight(run, message.task).catch(error => { if (run?.id === message.id) report(error.message === 'session_expired' ? 'session_expired' : 'search_failed'); });
    return;
  }
  const current = run;
  if (current.observeOnly) return;
  if (current.captchaTestOnly) {
    if (message.command === 'credentials' && current.fillCredentials && !current.filled) {
      const state = await pageOperation(current.tabId, 'fill', { username: message.username, password: message.password });
      if (run !== current) return;
      if (!['filled', 'waiting_captcha'].includes(state)) { report('captcha_ocr_failed'); return; }
      current.filled = true;
      await observe();
    }
    if (message.command === 'captcha_result' && !current.ocrFinished) {
      current.ocrFinished = true;
      const state = await pageOperation(current.tabId, 'fill_captcha', { value: message.value, image: message.image });
      if (run === current) report(state);
    }
    return;
  }
  if (current.otpFillOnly && message.command !== 'provide_otp') return;
  if (message.command === 'cancel_otp' && (current.loginOtpCancelTest || current.otpAction === 'cancel') && current.status === 'otp_filled') {
    const state = await pageOperation(current.tabId, 'cancel_otp');
    if (run !== current) return;
    if (state !== 'otp_cancel_clicked') { report('otp_cancel_failed'); return; }
    for (let attempt = 0; attempt < 25 && run === current; attempt++) {
      const observed = await pageOperation(current.tabId, 'otp_cancel_state');
      if (run !== current) return;
      if (observed === 'otp_cancelled_test') { report(observed); return; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (run === current) report('otp_cancel_failed');
    return;
  }
  if (message.command === 'captcha_result' && (current.loginOtpCancelTest || current.autoCaptcha) && !current.ocrFinished) {
    current.ocrFinished = true;
    const state = await pageOperation(current.tabId, 'fill_captcha', { value: message.value, image: message.image });
    if (run !== current) return;
    if (state === 'captcha_filled_test') {
      if (current.visualPauseMs) await new Promise(resolve => setTimeout(resolve, current.visualPauseMs));
      if (run === current) await submit(current);
    } else report('error');
    return;
  }
  if (message.command === 'provide_otp') {
    if ((current.loginOtpCancelTest || current.otpAction === 'cancel') && message.submit) return;
    if (current.otpFillOnly && message.submit) return;
    if (current.otpSubmitted || !['waiting_otp', 'otp_filled'].includes(current.status)) return;
    if (message.submit) current.otpSubmitted = true;
    const state = await pageOperation(current.tabId, 'fill_otp', { code: message.code, submit: message.submit === true });
    if (run === current) { current.otpFilled = state === 'otp_filled'; report(state); }
    return;
  }
  if (message.command === 'credentials' && !current.filled && !current.submitted) {
    current.filled = true;
    const state = await pageOperation(current.tabId, 'fill', { username: message.username, password: message.password });
    if (run !== current) return;
    if (state === 'filled') await submit(current);
    else if (state === 'waiting_captcha' && (current.loginOtpCancelTest || current.autoCaptcha)) {
      if (current.visualPauseMs) await new Promise(resolve => setTimeout(resolve, current.visualPauseMs));
      if (run !== current) return;
      const result = await pageOperation(current.tabId, 'capture_captcha');
      if (run !== current) return;
      if (result?.state === 'captcha_image') port?.postMessage({ id: current.id, status: 'captcha_image', image: result.image }); else report('error');
    } else report(state);
  } else if (message.command === 'resume' && current.filled) await submit(current);
}
async function searchFlight(current, task) {
  if (!task || !/^[A-Z]{3}$/.test(task.origin) || !/^[A-Z]{3}$/.test(task.destination) || !/^\d{4}-\d{2}-\d{2}$/.test(task.date) || typeof task.nonstop !== 'boolean') throw new Error('Invalid search');
  const step = async operation => {
    if (run !== current) throw new Error('Cancelled');
    const tab = await chrome.tabs.get(current.tabId);
    if (!allowed(tab.url)) throw new Error('Unexpected page');
    if (/\/Account\/TimeOut/i.test(tab.url) || /\/b2bweb/i.test(new URL(tab.url).pathname)) throw new Error('session_expired');
    if (tab.status !== 'complete') return { state: 'pending' };
    const result = await chrome.scripting.executeScript({ target: { tabId: current.tabId }, world: 'ISOLATED', func: flycreativeFlightPage, args: [operation, task] });
    if (run !== current) throw new Error('Cancelled');
    return result[0]?.result || { state: 'pending' };
  };
  const wait = async (operation, accepted, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (run === current && Date.now() < end) {
      const result = await step(operation);
      if (accepted.includes(result.state)) return result;
      if (result.state === 'manual' || result.state === 'invalid_form') throw new Error('Form changed');
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error('Search timeout');
  };
  const tab = await chrome.tabs.get(current.tabId);
  if (!/^\/wlweb\/Flight\/Search$/i.test(new URL(tab.url).pathname)) await chrome.tabs.update(current.tabId, { url: new URL('/wlweb/Flight/Search', tab.url).href });
  report('searching');
  await wait('open_form', ['ready']); await wait('trip', ['ready']);
  for (const airport of ['origin', 'destination']) {
    const queried = await wait(airport + '_query', ['ready', 'queried']);
    if (queried.state !== 'ready') await wait(airport + '_select', ['ready']);
  }
  const date = await wait('date_open', ['ready', 'opened']);
  if (date.state !== 'ready') await wait('date_select', ['ready']);
  await wait('submit', ['submitted']);
  let last = '', stableSince = Date.now();
  const end = Date.now() + 90000;
  while (run === current && Date.now() < end) {
    const result = await step('results');
    if (result.state === 'results' || result.state === 'empty') {
      const signature = (result.signature || result.state) + result.header;
      if (signature !== last) { last = signature; stableSince = Date.now(); }
      else if (Date.now() - stableSince >= 6000) {
        port?.postMessage({ id: current.id, status: 'search_completed', results: result.results || [], sourceUrl: result.sourceUrl || new URL('/wlweb/Flight/Search', tab.url).href });
        current.status = 'search_completed'; return;
      }
    } else { last = ''; stableSince = Date.now(); }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('Results timeout');
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.command === 'connect') connect();
  if (message.command === 'resume') { if (typeof alhindRun !== 'undefined' && alhindRun) void alhindHandle({command:'resume',id:alhindRun.id}); if (run) void submit(run); }
  respond({ connection, status: run?.status || (typeof alhindRun !== 'undefined' && alhindRun?.status) || 'idle' });
});
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
