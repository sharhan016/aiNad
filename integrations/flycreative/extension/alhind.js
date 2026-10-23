// Independent portal state; native transport remains shared with FlyCreative.
let alhindRun,
  alhindTimer,
  alhindBusy = false;
let alhindLastFailure = null;
function alhindReport(status) {
  if (!alhindRun) return;
  alhindRun.status = status;
  if (alhindRun.lastReported !== status) {
    port?.postMessage({ id: alhindRun.id, status });
    alhindRun.lastReported = status;
  }
}
function alhindClear() {
  clearInterval(alhindTimer);
  alhindTimer = undefined;
  alhindRun = undefined;
}
/* Alhind extension adapter. Reference: apps/backend/src/alhind.ts.
 * No Playwright, direct requests, booking, airline-picker changes or credential logs. */
const ALHIND_HOME = "https://agents.alhind.com/Account/Login";
const alhindAllowed = (raw) => {
  try {
    const u = new URL(raw);
    return (
      u.origin === "https://agents.alhind.com" &&
      /^\/(?:Account|AirSearch|SearchResult)(?:\/|$)/i.test(u.pathname)
    );
  } catch {
    return false;
  }
};
async function alhindPage(operation, data) {
  if (
    location.origin !== "https://agents.alhind.com" ||
    !/^\/(?:Account|AirSearch|SearchResult)(?:\/|$)/i.test(location.pathname)
  )
    return { state: "error" };
  const visible = (e) =>
    !!e &&
    e.getClientRects().length > 0 &&
    getComputedStyle(e).display !== "none" &&
    getComputedStyle(e).visibility !== "hidden";
  const all = (s) => [...document.querySelectorAll(s)].filter(visible);
  const one = (s) => {
    const es = all(s);
    return es.length === 1 ? es[0] : null;
  };
  const text = (e) => (e?.innerText || e?.textContent || e?.value || "").trim();
  const click = (e) => {
    if (!e || e.disabled) return false;
    e.click();
    return true;
  };
  const fill = (e, v) => {
    if (!e || e.disabled || e.readOnly) return false;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  };
  const committed = (e, code) =>
    !!e &&
    new RegExp(`(^|\\W)${code}(\\W|$)`, "i").test(e.value) &&
    e.value.trim().toUpperCase() !== code;
  // Check the current authenticated page before looking for login controls.
  // Responsive layouts can hide Logout; the known search page also has a
  // distinctive visible search form. A URL alone is not authentication proof.
  const portalPage =
    /^\/(?:AirSearch\/(?:AgentSearch|SearchResult)|SearchResult)(?:\/|$)/i.test(
      location.pathname,
    );
  const logout = [...document.querySelectorAll("a[href]")].some(
    (e) =>
      (visible(e) || portalPage) &&
      /\/AirSearch\/Logout(?:[/?#]|$)/i.test(e.getAttribute("href") || ""),
  );
  const searchPage = /^\/AirSearch\/AgentSearch\/?$/i.test(location.pathname);
  const searchForm =
    searchPage &&
    !!one("input#source") &&
    !!one("input#destination") &&
    !!one("#fromDate") &&
    !!one("#btnCheckMe");
  const signedIn = logout || searchForm;
  // Navigation may still expose the previous login document briefly.
  if (operation === "search_page")
    return {
      state:
        searchPage &&
        signedIn &&
        document.readyState !== "loading" &&
        !!document.querySelector("#source,#txtSource") &&
        !!document.querySelector("#destination,#txtDestination") &&
        !!one("#fromDate") &&
        !!one("#AdultId") &&
        !!one("#airline_class")
          ? "ready"
          : "pending",
    };
  if (
    signedIn &&
    ["observe", "credentials", "login_submit", "otp"].includes(operation)
  )
    return { state: "authenticated" };

  const otpFields = all(
    'input[name="OTP"],input[autocomplete="one-time-code"],input[name*="otp" i],input[id*="otp" i]',
  ).filter((e) => !["submit", "button", "hidden"].includes(e.type));
  const otp = otpFields.length === 1 ? otpFields[0] : null;
  if (!signedIn && otp) {
    if (operation === "otp") {
      if (
        !data ||
        !/^[A-Za-z0-9]{4,10}$/.test(data.code) ||
        (otp.maxLength > 0 && data.code.length > otp.maxLength) ||
        !fill(otp, data.code)
      )
        return { state: "error" };
      if (data.submit) {
        const submit = one("#BtnOtpSubmit");
        if (!click(submit)) return { state: "error" };
        return { state: "otp_submitted" };
      }
      return { state: "otp_filled" };
    }
    return { state: "waiting_otp" };
  }
  const captcha =
    all('iframe[src*="recaptcha" i],.g-recaptcha,[data-sitekey]').length > 0;
  const username = one('input[name="email"][placeholder="User Name"]');
  const password = one(
    'input#txtPassword[type="password"],input[type="password"]',
  );
  if (
    !signedIn &&
    (username || password || /\/Account\/Login/i.test(location.pathname))
  ) {
    if (operation === "credentials" || operation === "login_submit") {
      if (
        operation === "credentials" &&
        (!fill(username, data?.username) || !fill(password, data?.password))
      )
        return { state: "error" };
      if (!username?.value || !password?.value)
        return { state: "login_required" };
      const captchaReady = document
        .querySelector('[name="g-recaptcha-response"]')
        ?.value?.trim();
      if (captcha && !captchaReady) return { state: "waiting_captcha" };
      const submit = [
        ...(username.form || document).querySelectorAll(
          'button,input[type="submit"],input[type="button"]',
        ),
      ]
        .filter(visible)
        .filter(
          (e) => /log\s*in|sign\s*in/i.test(text(e)) || e.type === "submit",
        );
      if (submit.length !== 1 || !click(submit[0])) return { state: "error" };
      return { state: "submitted" };
    }
    return { state: "login_required" };
  }
  if (operation === "observe")
    return { state: signedIn ? "authenticated" : "unknown" };
  if (!signedIn) return { state: "session_expired" };
  if (operation === "notice" || operation === "confirm") {
    const buttons = all("#confirmOk,#btnConfirmSearch,button").filter(
      (e) =>
        e.id === "confirmOk" ||
        e.id === "btnConfirmSearch" ||
        /^ok$/i.test(text(e)),
    );
    if (buttons.length === 1) {
      click(buttons[0]);
      return { state: "pending" };
    }
    return { state: "ready" };
  }
  // The portal hides its committed display field while autocomplete is open.
  // A hidden committed value still proves selection; visibility is not identity.
  const airportField = (selector) => {
    const fields = [...document.querySelectorAll(selector)];
    return fields.length === 1 ? fields[0] : null;
  };
  const origin = () => airportField("input#source");
  const destination = () => airportField("input#destination");
  const departure = () => one("#fromDate");
  const date = data?.date?.split("-").reverse().join("/");
  if (operation === "form") {
    const trip = one("#oneway");
    if (
      trip &&
      !trip.classList.contains("active") &&
      trip.getAttribute("aria-selected") !== "true"
    ) {
      click(trip);
      return { state: "pending" };
    }
    if (!origin() || !destination() || !departure())
      return { state: "pending" };
    for (const [s, v] of [
      ["#AdultId", "1"],
      ["#ChildId", "0"],
      ["#Infant", "0"],
    ]) {
      const e = one(s);
      if (!e || ![...e.options].some((o) => o.value === v))
        return { state: "error" };
      if (e.value !== v) {
        e.value = v;
        e.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    const cabin = one("#airline_class"),
      economy =
        cabin &&
        [...cabin.options].find(
          (o) => o.textContent.trim().toLowerCase() === "economy",
        );
    if (!economy) return { state: "error" };
    if (cabin.value !== economy.value) {
      cabin.value = economy.value;
      cabin.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return { state: "ready" };
  }
  if (operation === "origin_query" || operation === "destination_query") {
    const from = operation.startsWith("origin"),
      field = from ? origin() : destination(),
      code = from ? data.origin : data.destination;
    if (committed(field, code)) return { state: "ready" };
    field?.focus();
    if (!one(from ? "#txtSource" : "#txtDestination"))
      field?.dispatchEvent(new Event("focus"));
    const editable =
      one(from ? "#txtSource" : "#txtDestination") ||
      (!field?.readOnly ? field : null);
    if (!editable) return { state: "pending" };
    editable.focus();
    if (!fill(editable, code)) return { state: "error" };
    editable.dispatchEvent(
      new KeyboardEvent("keyup", { key: code.at(-1), bubbles: true }),
    );
    return { state: "queried" };
  }
  if (operation === "origin_select" || operation === "destination_select") {
    const from = operation.startsWith("origin"),
      field = from ? origin() : destination(),
      code = from ? data.origin : data.destination;
    if (committed(field, code)) return { state: "ready" };
    const rows = all(
      'ul.ui-autocomplete > li,.ui-autocomplete > li,[role="listbox"] [role="option"]',
    ).filter((e) => new RegExp(`(^|\\W)${code}(\\W|$)`, "i").test(text(e)));
    if (rows.length === 1) click(rows[0]);
    return { state: "pending" };
  }
  if (operation === "date_open") {
    if (
      departure()?.value.includes(data.date) ||
      departure()?.value.includes(date)
    )
      return { state: "ready" };
    departure()?.focus();
    click(departure());
    return { state: "opened" };
  }
  if (operation === "date_select") {
    if (
      departure()?.value.includes(data.date) ||
      departure()?.value.includes(date)
    )
      return { state: "ready" };
    const popup = one("#ui-datepicker-div") || one(".ui-datepicker");
    if (!popup) return { state: "pending" };
    const [y, m, d] = data.date.split("-").map(Number),
      year = popup.querySelector("select.ui-datepicker-year"),
      month = popup.querySelector("select.ui-datepicker-month");
    if (year && year.value !== String(y)) {
      if (![...year.options].some((o) => o.value === String(y)))
        return { state: "error" };
      year.value = String(y);
      year.dispatchEvent(new Event("change", { bubbles: true }));
      return { state: "pending" };
    }
    if (month && month.value !== String(m - 1)) {
      month.value = String(m - 1);
      month.dispatchEvent(new Event("change", { bubbles: true }));
      return { state: "pending" };
    }
    const title =
        popup.querySelector(".ui-datepicker-title")?.textContent || "",
      months = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
      ];
    if (
      !month &&
      (!title.toLowerCase().includes(months[m - 1]) ||
        !title.includes(String(y)))
    ) {
      const currentYear = +(title.match(/\d{4}/)?.[0] || 0),
        currentMonth = months.findIndex((n) => title.toLowerCase().includes(n));
      if (!currentYear || currentMonth < 0) return { state: "error" };
      click(
        popup.querySelector(
          currentYear * 12 + currentMonth < y * 12 + m - 1
            ? ".ui-datepicker-next"
            : ".ui-datepicker-prev",
        ),
      );
      return { state: "pending" };
    }
    const days = [
      ...popup.querySelectorAll(
        "td:not(.ui-datepicker-other-month):not(.ui-datepicker-unselectable) a",
      ),
    ].filter((e) => visible(e) && text(e) === String(d));
    if (days.length === 1) click(days[0]);
    return { state: "pending" };
  }
  if (operation === "submit") {
    if (
      !committed(origin(), data.origin) ||
      !committed(destination(), data.destination) ||
      !(
        departure()?.value.includes(data.date) ||
        departure()?.value.includes(date)
      )
    )
      return { state: "error" };
    return { state: click(one("#btnCheckMe,#goC")) ? "submitted" : "error" };
  }
  if (operation === "results") {
    if (!/\/SearchResult(?:\/|$)/i.test(location.pathname))
      return { state: "pending" };
    const cards = [],
      seen = new Set();
    const pseudo = (root) =>
      [root, ...root.querySelectorAll("*")]
        .slice(0, 250)
        .flatMap((e) =>
          ["::before", "::after"].map((k) => getComputedStyle(e, k).content),
        )
        .filter((s) => s && s !== "none" && s !== "normal")
        .join(" ")
        .slice(0, 500);
    const snapshot = (e) => ({
      text: (e.innerText || e.textContent || "").slice(0, 4000),
      pseudoText: pseudo(e),
      attributes: Object.fromEntries(
        [
          "airline",
          "flightNumber",
          "departure",
          "arrival",
          "price",
          "currency",
        ].map((k) => [
          k,
          e.getAttribute(
            "data-" + k.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase()),
          ),
        ]),
      ),
    });
    const controls = all("button,a,input")
      .filter((e) => /^(BOOK|FLIGHT DETAILS)$/i.test(text(e)))
      .slice(0, 100);
    for (const control of controls) {
      let e = control.parentElement;
      for (
        let depth = 0;
        e && depth < 12 && e.tagName !== "BODY";
        depth++, e = e.parentElement
      ) {
        const t = (e.innerText || e.textContent || "").replace(/\s+/g, " ");
        if (
          /\b[A-Z0-9]{2,3}[-\s]?\d{1,4}\b/.test(t) &&
          (t.match(/\b\d{1,2}:\d{2}\b/g) || []).length >= 2 &&
          (/(?:₹|INR|)\s*[\d,]+(?:\.\d{1,2})?/i.test(t + " " + pseudo(e)) ||
            /\b[\d,]{4,9}\.\d{2}\b/.test(t))
        ) {
          if (!seen.has(e)) {
            seen.add(e);
            cards.push(snapshot(e));
          }
          break;
        }
      }
    }
    if (!cards.length)
      for (const e of all(
        "[data-flight-result],[data-flight-row-index],.flight-list-item,.search-result,[data-flight-number]",
      ).slice(0, 100))
        cards.push(snapshot(e));
    const empty =
      /\b(no flights?|no results?|no fares?|flight not found)\b/i.test(
        document.body.innerText || document.body.textContent || "",
      );
    return {
      state: cards.length ? "results" : empty ? "empty" : "pending",
      cards,
      sourceUrl: location.origin + location.pathname,
      signature: JSON.stringify(cards),
    };
  }
  return { state: "unknown" };
}
function alhindFailureStatus(error) {
  const message = String(error?.message || "");
  if (/no tab with id|tab.*closed|unexpected_page/i.test(message))
    return "page_unavailable";
  if (/cannot access|permission|not allowed/i.test(message))
    return "page_access_denied";
  return "page_read_failed";
}
async function alhindOperation(current, operation, data) {
  if (alhindRun !== current) throw new Error("cancelled");
  current.step = operation;
  const tab = await chrome.tabs.get(current.tabId);
  // Newly opened/restoring tabs can have an empty URL until navigation finishes.
  // Never inject before load completes and the destination passes the allowlist.
  if (tab.status !== "complete") return { state: "pending" };
  if (!alhindAllowed(tab.url)) throw new Error("unexpected_page");
  let frames;
  try {
    frames = await chrome.scripting.executeScript({
      target: { tabId: current.tabId, allFrames: operation === "results" },
      world: "ISOLATED",
      func: alhindPage,
      args: [operation, data || null],
    });
  } catch (error) {
    // A login redirect can unload the document between tabs.get and injection.
    // Let the existing bounded polling wait for the replacement document.
    const tabNow = await chrome.tabs.get(current.tabId);
    if (
      alhindAllowed(tabNow.url) &&
      (tabNow.status !== "complete" ||
        /frame.*(?:removed|navigat)|document.*(?:unload|destroy)|no frame with id/i.test(
          String(error?.message),
        ))
    )
      return { state: "pending" };
    throw error;
  }
  if (alhindRun !== current) throw new Error("cancelled");
  if (operation === "results") {
    const evidence = frames.map((f) => f.result).filter(Boolean),
      cards = evidence.flatMap((e) => e.cards || []).slice(0, 100);
    return {
      state: cards.length
        ? "results"
        : evidence.some((e) => e.state === "empty")
          ? "empty"
          : "pending",
      cards,
      sourceUrl: evidence.find((e) => e.sourceUrl)?.sourceUrl,
      signature: JSON.stringify(cards),
    };
  }
  return frames[0]?.result || { state: "pending" };
}
// Submit once, including browser-prefilled credentials. Never solve CAPTCHA;
// polling merely notices when the user has completed the normal verification.
async function alhindLogin(current, operation, credentials) {
  if (current.submitted || current.submitting) return { state: "submitted" };
  current.submitting = true;
  try {
    const result = await alhindOperation(current, operation, credentials);
    if (result.state === "submitted") current.submitted = true;
    return result;
  } finally {
    current.submitting = false;
  }
}
async function alhindObserve() {
  if (!alhindRun || alhindRun.portal !== "alhind" || alhindBusy) return;
  alhindBusy = true;
  const current = alhindRun;
  try {
    let result = await alhindOperation(current, "observe");
    if (result.state === "login_required") {
      if (current.submitted || current.submitting)
        result = { state: "submitted" };
      else result = await alhindLogin(current, "login_submit");
    }
    if (alhindRun !== current) return;
    current.readFailures = 0;
    if (result.state === "pending") return;
    if (result.state === "authenticated") {
      alhindReport("authenticated");
      clearInterval(alhindTimer);
    } else if (current.otpSubmitted && result.state === "waiting_otp")
      alhindReport("otp_submitted");
    else alhindReport(result.state);
  } catch (error) {
    if (alhindRun !== current) return;
    const status = alhindFailureStatus(error);
    alhindLastFailure = { operation: current.step || "observe", status };
    current.readFailures = (current.readFailures || 0) + 1;
    // Retry observation only; never repeat a submitted login or OTP.
    if (status === "page_read_failed" && current.readFailures < 3) {
      alhindReport("unknown");
    } else {
      clearInterval(alhindTimer);
      alhindReport(status);
    }
  } finally {
    alhindBusy = false;
  }
}
async function alhindStart(message) {
  const current = {
    id: message.id,
    portal: "alhind",
    status: "starting",
    filled: false,
    submitted: false,
  };
  alhindRun = current;
  const tabs = await chrome.tabs.query({ url: "https://agents.alhind.com/*" }),
    found = tabs
      .filter((t) => alhindAllowed(t.url))
      .sort(
        (a, b) =>
          Number(
            /\/(?:AirSearch|SearchResult)(?:\/|$)/i.test(
              new URL(b.url).pathname,
            ),
          ) -
          Number(
            /\/(?:AirSearch|SearchResult)(?:\/|$)/i.test(
              new URL(a.url).pathname,
            ),
          ),
      )[0];
  const tab = found
    ? await chrome.tabs.update(found.id, { active: true })
    : await chrome.tabs.create({ url: ALHIND_HOME, active: true });
  if (alhindRun !== current) return;
  current.tabId = tab.id;
  await chrome.windows.update(tab.windowId, { focused: true });
  alhindTimer = setInterval(() => void alhindObserve(), 1500);
  await alhindObserve();
}
async function alhindSearch(current, task) {
  if (
    !task ||
    !/^[A-Z]{3}$/.test(task.origin) ||
    !/^[A-Z]{3}$/.test(task.destination) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(task.date)
  )
    throw new Error("invalid_task");
  const wait = async (op, accepted, timeout = 20000) => {
    const end = Date.now() + timeout;
    let lastAirportQuery = Date.now(),
      airportRetries = 0;
    while (alhindRun === current && Date.now() < end) {
      current.step = op;
      const r = await alhindOperation(current, op, task);
      if (accepted.includes(r.state)) return r;
      // Switching to the other portal can dismiss Alhind's autocomplete menu.
      // Reopen/requery the same airport a bounded number of times, without
      // activating tabs or repeating login/search submission.
      if (
        /^(origin|destination)_select$/.test(op) &&
        r.state === "pending" &&
        airportRetries < 3 &&
        Date.now() - lastAirportQuery >= 2000
      ) {
        const retry = await alhindOperation(
          current,
          op.replace("_select", "_query"),
          task,
        );
        airportRetries++;
        lastAirportQuery = Date.now();
        if (retry.state === "ready") return retry;
        if (!["pending", "queried"].includes(retry.state))
          throw new Error(retry.state);
      }
      if (
        [
          "error",
          "session_expired",
          "login_required",
          "waiting_otp",
          "waiting_captcha",
        ].includes(r.state)
      )
        throw new Error(r.state);
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("timeout");
  };
  const tab = await chrome.tabs.get(current.tabId);
  if (!/\/AirSearch\/AgentSearch$/i.test(new URL(tab.url).pathname))
    await chrome.tabs.update(current.tabId, {
      url: "https://agents.alhind.com/AirSearch/AgentSearch",
    });
  alhindReport("searching");
  await wait("search_page", ["ready"]);
  await wait("notice", ["ready"]);
  await wait("form", ["ready"]);
  for (const field of ["origin", "destination"]) {
    const r = await wait(field + "_query", ["ready", "queried"]);
    if (r.state !== "ready") await wait(field + "_select", ["ready"]);
  }
  const date = await wait("date_open", ["ready", "opened"]);
  if (date.state !== "ready") await wait("date_select", ["ready"]);
  await wait("submit", ["submitted"]);
  let signature = "",
    stable = Date.now();
  const end = Date.now() + 90000;
  while (alhindRun === current && Date.now() < end) {
    await alhindOperation(current, "confirm", task);
    const r = await alhindOperation(current, "results", task);
    if (
      [
        "login_required",
        "waiting_otp",
        "waiting_captcha",
        "session_expired",
      ].includes(r.state)
    )
      throw new Error(r.state);
    if (r.state === "results" || r.state === "empty") {
      if (signature !== r.signature) {
        signature = r.signature;
        stable = Date.now();
      } else if (Date.now() - stable >= 5000) {
        port?.postMessage({
          id: current.id,
          status: "search_completed",
          cards: r.cards,
          sourceUrl:
            r.sourceUrl || "https://agents.alhind.com/AirSearch/SearchResult",
        });
        current.status = "search_completed";
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("timeout");
}
async function alhindHandle(message) {
  const current = alhindRun;
  if (!current || current.portal !== "alhind" || message.id !== current.id)
    return;
  if (message.command === "cancel") {
    alhindClear();
    return;
  }
  if (message.command === "credentials" && !current.filled) {
    current.filled = true;
    const r = await alhindLogin(current, "credentials", {
      username: message.username,
      password: message.password,
    });
    if (alhindRun === current) alhindReport(r.state);
  } else if (
    message.command === "provide_otp" &&
    !current.otpSubmitted &&
    ["waiting_otp", "otp_filled"].includes(current.status)
  ) {
    if (message.submit) current.otpSubmitted = true;
    const r = await alhindOperation(current, "otp", {
      code: message.code,
      submit: message.submit === true,
    });
    if (alhindRun === current) alhindReport(r.state);
  } else if (message.command === "resume") {
    if (current.filled) {
      const r = await alhindLogin(current, "login_submit");
      if (alhindRun === current) alhindReport(r.state);
    } else await alhindObserve();
  } else if (
    message.command === "flight_search" &&
    current.status === "authenticated" &&
    !current.searchStarted
  ) {
    current.searchStarted = true;
    clearInterval(alhindTimer);
    void alhindSearch(current, message.task).catch(() => {
      if (alhindRun === current) {
        alhindLastFailure = {
          operation: current.step || "search",
          status: "search_failed",
        };
        alhindReport("search_failed");
      }
    });
  }
}
