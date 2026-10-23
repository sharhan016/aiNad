// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  parseAlhindExtensionResults,
  normalizeAlhindOtp,
} from "./alhind-extension";
const task = { origin: "CCJ", destination: "DXB", date: "2026-10-25" };
function fixture(html: string, pathname = "/AirSearch/AgentSearch") {
  document.body.innerHTML = html;
  for (const e of document.querySelectorAll("*"))
    Object.defineProperty(e, "getClientRects", {
      configurable: true,
      value: () =>
        getComputedStyle(e).display === "none"
          ? []
          : [{ width: 10, height: 10 }],
    });
  const location = { origin: "https://agents.alhind.com", pathname };
  const context = vm.createContext({
    document,
    location,
    HTMLInputElement,
    Event,
    KeyboardEvent,
    getComputedStyle: (e: Element, pseudo?: string) =>
      pseudo ? { content: "none" } : getComputedStyle(e),
    setTimeout,
    URL,
  });
  const step = vm.runInContext(
    readFileSync("integrations/flycreative/extension/alhind.js", "utf8") +
      "\nalhindPage",
    context,
  ) as (op: string, data?: unknown) => Promise<any>;
  return { step, location, context };
}
const form =
  '<a href="/AirSearch/Logout">LOGOUT</a><div id="oneway" class="active"></div><input id="source" readonly value="CCJ - Calicut"><input id="destination" readonly value="DXB - Dubai"><input id="fromDate" readonly value="25/10/2026"><select id="AdultId"><option value="1">01</option></select><select id="ChildId"><option value="0">00</option></select><select id="Infant"><option value="0">00</option></select><select id="airline_class"><option value="Y">Economy</option></select><input id="specific-airline"><button id="btnCheckMe">Search</button><button id="book">BOOK</button>';
it("detects authenticated vs login/OTP without reading credential values", async () => {
  expect(await fixture(form).step("observe")).toEqual({
    state: "authenticated",
  });
  expect(
    await fixture(
      '<input name="email" placeholder="User Name"><input id="txtPassword" type="password">',
      "/Account/Login",
    ).step("observe"),
  ).toEqual({ state: "login_required" });
  expect(
    await fixture(
      '<input name="OTP" required><input id="BtnOtpSubmit" type="submit">',
      "/Account/AgentAuthentication",
    ).step("observe"),
  ).toEqual({ state: "waiting_otp" });
});
it("keeps OTP task scoped and supports six digits, unlike FlyCreative’s four", async () => {
  const f = fixture(
      '<form><input name="OTP"><input id="BtnOtpSubmit" type="submit"></form>',
      "/Account/AgentAuthentication",
    ),
    submit = vi.fn();
  document.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });
  expect(await f.step("otp", { code: "123456", submit: false })).toEqual({
    state: "otp_filled",
  });
  expect(submit).not.toHaveBeenCalled();
  expect(await f.step("otp", { code: "123456", submit: true })).toEqual({
    state: "otp_submitted",
  });
  expect(submit).toHaveBeenCalledOnce();
});
it("uses readonly display fields plus editable autocomplete and exact suggestions", async () => {
  const f = fixture(
    form.replace('value="CCJ - Calicut"', 'value=""') +
      '<input id="txtSource" style="display:none"><ul class="ui-autocomplete"><li>CCJ - Calicut International Airport</li></ul>',
  );
  document.querySelector("#source")!.addEventListener("focus", () => {
    (document.querySelector("#txtSource") as HTMLElement).style.display =
      "block";
  });
  document.querySelector("li")!.addEventListener("click", () => {
    (document.querySelector("#source") as HTMLInputElement).value =
      "CCJ - Calicut International Airport";
  });
  expect(await f.step("origin_query", task)).toEqual({ state: "queried" });
  expect((document.querySelector("#txtSource") as HTMLInputElement).value).toBe(
    "CCJ",
  );
  await f.step("origin_select", task);
  expect(await f.step("origin_select", task)).toEqual({ state: "ready" });
});
it("submits only verified route/date without changing the airline picker or booking", async () => {
  const f = fixture(form),
    search = vi.fn(),
    airline = vi.fn(),
    book = vi.fn();
  document.querySelector("#btnCheckMe")!.addEventListener("click", search);
  document
    .querySelector("#specific-airline")!
    .addEventListener("click", airline);
  document.querySelector("#book")!.addEventListener("click", book);
  expect(await f.step("form", task)).toEqual({ state: "ready" });
  expect(await f.step("submit", { ...task, date: "2026-10-26" })).toEqual({
    state: "error",
  });
  expect(search).not.toHaveBeenCalled();
  expect(await f.step("submit", task)).toEqual({ state: "submitted" });
  expect(search).toHaveBeenCalledOnce();
  expect(airline).not.toHaveBeenCalled();
  expect(book).not.toHaveBeenCalled();
});
it("accepts the existing search confirmation and reuses the existing result parser", async () => {
  const f = fixture(
    '<a href="/AirSearch/Logout">LOGOUT</a><button id="portalNotice">OK</button><article data-flight-result>SpiceJet SG-5154 Kozhikode (CCJ) 18:40 4 Hrs 0 Min 30 KG Dubai (DXB) 21:10 NonRefundable 2 Seats left ₹21999.00 <button>BOOK</button></article>',
    "/SearchResult/Fixture",
  );
  const book = vi.fn();
  document.querySelector("article button")!.addEventListener("click", book);
  document
    .querySelector("#portalNotice")!
    .addEventListener("click", (e) => (e.target as Element).remove());
  await f.step("confirm", task);
  expect(await f.step("confirm", task)).toEqual({ state: "ready" });
  const data = await f.step("results", task),
    parsed = parseAlhindExtensionResults(data.cards);
  expect(parsed[0]).toMatchObject({
    airline: "SpiceJet",
    price: 21999,
    flightNumber: "SG-5154",
    baggage: "30 KG",
    durationMinutes: 240,
  });
  expect(book).not.toHaveBeenCalled();
});
it("rejects unrelated origins, malformed result packets and preserves leading OTP zeroes", async () => {
  const f = fixture(form);
  f.location.origin = "https://other.example";
  expect(await f.step("submit", task)).toEqual({ state: "error" });
  expect(() => parseAlhindExtensionResults([{ text: "invalid" }])).toThrow(
    "invalid",
  );
  expect(normalizeAlhindOtp("zero one two three four five")).toBe("012345");
});

it("fills configured login credentials but pauses at manual CAPTCHA", async () => {
  const f = fixture(
    '<form><input name="email" placeholder="User Name"><input id="txtPassword" type="password"><div class="g-recaptcha"></div><textarea name="g-recaptcha-response"></textarea><input type="submit" value="Login"></form>',
    "/Account/Login",
  );
  const submit = vi.fn();
  document.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });
  expect(
    await f.step("credentials", {
      username: "synthetic-user",
      password: "synthetic-secret",
    }),
  ).toEqual({ state: "waiting_captcha" });
  expect(submit).not.toHaveBeenCalled();
  (document.querySelector("textarea") as HTMLTextAreaElement).value =
    "synthetic-manual-verification";
  expect(await f.step("login_submit")).toEqual({ state: "submitted" });
  expect(submit).toHaveBeenCalledOnce();
});

it("submits browser-prefilled login credentials without another credential packet", async () => {
  const f = fixture(
    '<form><input name="email" placeholder="User Name" value="synthetic-user"><input id="txtPassword" type="password" value="synthetic-password"><input type="button" value="Sign In"></form>',
    "/Account/Login",
  );
  const signIn = vi.fn();
  document
    .querySelector('input[type="button"]')!
    .addEventListener("click", signIn);
  expect(await f.step("login_submit")).toEqual({ state: "submitted" });
  expect(signIn).toHaveBeenCalledOnce();
});
it("polls through manual CAPTCHA completion and submits login exactly once", async () => {
  const f = fixture(
    '<form><input name="email" placeholder="User Name" value="synthetic-user"><input id="txtPassword" type="password" value="synthetic-password"><div class="g-recaptcha"></div><textarea name="g-recaptcha-response"></textarea><input type="button" value="Sign In"></form>',
    "/Account/Login",
  );
  const signIn = vi.fn();
  document
    .querySelector('input[type="button"]')!
    .addEventListener("click", signIn);
  const reports: string[] = [];
  Object.assign(f.context, {
    chrome: {
      tabs: {
        get: async () => ({
          url: "https://agents.alhind.com/Account/Login",
          status: "complete",
        }),
      },
      scripting: {
        executeScript: async ({ args }: any) => [
          { result: await f.step(args[0], args[1]) },
        ],
      },
    },
    alhindRun: {
      id: "test",
      portal: "alhind",
      tabId: 1,
      filled: true,
      submitted: false,
    },
    alhindBusy: false,
    alhindReport: (state: string) => reports.push(state),
    alhindTimer: undefined,
    clearInterval,
  });
  vm.runInContext(
    "alhindRun = globalThis.alhindRun; alhindBusy = false;",
    f.context,
  );
  const observe = vm.runInContext("alhindObserve", f.context);
  await observe();
  expect(reports.at(-1)).toBe("waiting_captcha");
  expect(signIn).not.toHaveBeenCalled();
  (document.querySelector("textarea") as HTMLTextAreaElement).value =
    "synthetic-manual-verification";
  await observe();
  await observe();
  expect(signIn).toHaveBeenCalledOnce();
  expect(reports.at(-1)).toBe("submitted");
});
it("automatically clicks a prefilled sign-in form when no backend credentials are supplied", async () => {
  const f = fixture(
    '<form><input name="email" placeholder="User Name" value="synthetic-user"><input id="txtPassword" type="password" value="synthetic-password"><input type="button" value="Sign In"></form>',
    "/Account/Login",
  );
  const signIn = vi.fn();
  document
    .querySelector('input[type="button"]')!
    .addEventListener("click", signIn);
  Object.assign(f.context, {
    chrome: {
      tabs: {
        get: async () => ({
          url: "https://agents.alhind.com/Account/Login",
          status: "complete",
        }),
      },
      scripting: {
        executeScript: async ({ args }: any) => [
          { result: await f.step(args[0], args[1]) },
        ],
      },
    },
    alhindRun: {
      id: "test",
      portal: "alhind",
      tabId: 1,
      filled: false,
      submitted: false,
    },
    alhindBusy: false,
    alhindReport: vi.fn(),
    alhindTimer: undefined,
    clearInterval,
  });
  vm.runInContext(
    "alhindRun = globalThis.alhindRun; alhindBusy = false;",
    f.context,
  );
  await vm.runInContext("alhindObserve", f.context)();
  await vm.runInContext("alhindObserve", f.context)();
  expect(signIn).toHaveBeenCalledOnce();
});
it("waits for the dashboard form after login instead of operating on the old login page", async () => {
  const f = fixture(
    '<input name="email" placeholder="User Name"><input id="txtPassword" type="password">',
    "/Account/Login",
  );
  expect(await f.step("search_page")).toEqual({ state: "pending" });
  f.location.pathname = "/AirSearch/AgentSearch";
  document.body.innerHTML = form;
  for (const e of document.querySelectorAll("*"))
    Object.defineProperty(e, "getClientRects", {
      value: () => [{ width: 10, height: 10 }],
    });
  expect(await f.step("search_page")).toEqual({ state: "ready" });
});

it("waits through document unload during a login redirect without hiding other injection errors", async () => {
  const f = fixture(form),
    current = { tabId: 1 };
  const inject = vi
    .fn()
    .mockRejectedValueOnce(new Error("Frame with ID 0 was removed."))
    .mockRejectedValueOnce(new Error("Unexpected script failure"));
  Object.assign(f.context, {
    alhindRun: current,
    chrome: {
      tabs: {
        get: async () => ({
          url: "https://agents.alhind.com/AirSearch/AgentSearch",
          status: "complete",
        }),
      },
      scripting: { executeScript: inject },
    },
  });
  vm.runInContext("alhindRun = globalThis.alhindRun;", f.context);
  const operation = vm.runInContext("alhindOperation", f.context);
  expect(await operation(current, "search_page")).toEqual({ state: "pending" });
  await expect(operation(current, "search_page")).rejects.toThrow(
    "Unexpected script failure",
  );
});

it("waits for a newly opened tab with no URL rather than reporting an authentication failure", async () => {
  const f = fixture(form),
    current = { tabId: 1 };
  const inject = vi.fn();
  Object.assign(f.context, {
    alhindRun: current,
    chrome: {
      tabs: { get: async () => ({ status: "loading" }) },
      scripting: { executeScript: inject },
    },
  });
  vm.runInContext("alhindRun = globalThis.alhindRun", f.context);
  expect(
    await vm.runInContext("alhindOperation", f.context)(current, "observe"),
  ).toEqual({ state: "pending" });
  expect(inject).not.toHaveBeenCalled();
});
it("retries transient page reads and recognizes the signed-in dashboard without repeating login", async () => {
  const f = fixture(form),
    current = { tabId: 1, portal: "alhind", id: "test" },
    reports: string[] = [];
  const inject = vi
    .fn()
    .mockRejectedValueOnce(new Error("Transient read"))
    .mockRejectedValueOnce(new Error("Transient read"))
    .mockResolvedValue([{ result: { state: "authenticated" } }]);
  Object.assign(f.context, {
    alhindRun: current,
    alhindReport: (s: string) => reports.push(s),
    clearInterval: vi.fn(),
    chrome: {
      tabs: {
        get: async () => ({
          status: "complete",
          url: "https://agents.alhind.com/AirSearch/AgentSearch",
        }),
      },
      scripting: { executeScript: inject },
    },
  });
  vm.runInContext(
    "alhindRun = globalThis.alhindRun; alhindBusy=false",
    f.context,
  );
  const observe = vm.runInContext("alhindObserve", f.context);
  await observe();
  await observe();
  await observe();
  expect(reports).toEqual(["unknown", "unknown", "authenticated"]);
  expect(inject.mock.calls.every(([call]) => call.args[0] === "observe")).toBe(
    true,
  );
});
it("distinguishes extension access errors from being signed out", async () => {
  const f = fixture(form),
    current = { tabId: 1, portal: "alhind", id: "test" },
    reports: string[] = [];
  Object.assign(f.context, {
    alhindRun: current,
    alhindReport: (s: string) => reports.push(s),
    clearInterval: vi.fn(),
    chrome: {
      tabs: {
        get: async () => ({
          status: "complete",
          url: "https://agents.alhind.com/AirSearch/AgentSearch",
        }),
      },
      scripting: {
        executeScript: async () => {
          throw new Error(
            "Cannot access contents of the page. Extension manifest must request permission.",
          );
        },
      },
    },
  });
  vm.runInContext(
    "alhindRun = globalThis.alhindRun; alhindBusy=false",
    f.context,
  );
  await vm.runInContext("alhindObserve", f.context)();
  expect(reports).toEqual(["page_access_denied"]);
  expect(vm.runInContext("alhindLastFailure", f.context)).toEqual({
    operation: "observe",
    status: "page_access_denied",
  });
});

it("recognizes a committed origin even while its display field is hidden after a tab focus change", async () => {
  const f = fixture(
    form +
      '<input id="txtSource"><input id="txtDestination" style="display:none">',
  );
  (document.querySelector("#source") as HTMLElement).style.display = "none";
  expect(await f.step("origin_select", task)).toEqual({ state: "ready" });
  document.querySelector("#destination")!.addEventListener("focus", () => {
    (document.querySelector("#txtDestination") as HTMLElement).style.display =
      "block";
  });
  (document.querySelector("#destination") as HTMLInputElement).value = "";
  expect(await f.step("destination_query", task)).toEqual({ state: "queried" });
  expect(
    (document.querySelector("#txtDestination") as HTMLInputElement).value,
  ).toBe("DXB");
});
it("does not confuse typed IATA text with a committed airport while its display is hidden", async () => {
  const f = fixture(form.replace("CCJ - Calicut", "CCJ"));
  (document.querySelector("#source") as HTMLElement).style.display = "none";
  expect(await f.step("origin_select", task)).toEqual({ state: "pending" });
});

it.each([true, false])(
  "recovers a dismissed origin menu with bounded retries (menu recovers: %s)",
  async (recover) => {
    const f = fixture(form),
      current = { id: "test", portal: "alhind", tabId: 1 };
    let clock = 0,
      queries = 0;
    const operation = vi.fn(async (_current: unknown, op: string) => {
      if (op === "origin_query") {
        queries++;
        return { state: "queried" };
      }
      if (op === "origin_select")
        return { state: recover && queries >= 2 ? "ready" : "pending" };
      if (op === "destination_query") return { state: "queried" };
      if (op === "results")
        return {
          state: "empty",
          signature: "[]",
          cards: [],
          sourceUrl: "https://agents.alhind.com/AirSearch/SearchResult/test",
        };
      if (op === "submit") return { state: "submitted" };
      return { state: "ready" };
    });
    const activate = vi.fn(),
      postMessage = vi.fn();
    Object.assign(f.context, {
      alhindRun: current,
      testOperation: operation,
      alhindReport: vi.fn(),
      port: { postMessage },
      Date: { now: () => clock },
      setTimeout: (callback: () => void, ms: number) => {
        clock += ms;
        callback();
      },
      chrome: {
        tabs: {
          get: async () => ({
            url: "https://agents.alhind.com/AirSearch/AgentSearch",
          }),
          update: activate,
        },
      },
    });
    vm.runInContext(
      "alhindRun=globalThis.alhindRun;alhindOperation=globalThis.testOperation",
      f.context,
    );
    const search = vm.runInContext("alhindSearch", f.context);
    if (recover) {
      await search(current, task);
      expect(queries).toBe(2);
      expect(
        operation.mock.calls.filter(([, op]) => op === "destination_query"),
      ).toHaveLength(1);
      expect(
        operation.mock.calls.filter(([, op]) => op === "submit"),
      ).toHaveLength(1);
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ status: "search_completed" }),
      );
    } else {
      await expect(search(current, task)).rejects.toThrow("timeout");
      expect(queries).toBe(4);
      expect(operation.mock.calls.some(([, op]) => op === "submit")).toBe(
        false,
      );
    }
    expect(activate).not.toHaveBeenCalled();
  },
);
