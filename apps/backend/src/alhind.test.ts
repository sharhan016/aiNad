import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import type {
  DecisionProvider,
  FlightSearchTask,
  TaskEnvelope,
} from "@ainad/contracts";
import {
  AutomationStepController,
  DecisionGate,
  PortalRegistry,
} from "@ainad/core";
import { AlhindAutomationDriver } from "./alhind";

const portal = new PortalRegistry({
  ALHIND_PORTAL_URL: "https://agents.example.test/Account/Login",
}).get("alhind");

const searchPage = `<!doctype html><html><head><title>Alhind fixture</title></head><body>
  <div id="oneway" class="active">One Way</div>
  <input placeholder="ORIGIN"><ul class="ui-autocomplete" id="origin-options"></ul>
  <input placeholder="DESTINATION"><ul class="ui-autocomplete" id="destination-options"></ul>
  <input id="fromDate">
  <select id="AdultId"><option value="1" selected>1</option><option value="2">2</option></select>
  <select id="ChildId"><option value="0" selected>0</option></select>
  <select id="Infant"><option value="0" selected>0</option></select>
  <select id="airline_class"><option value="Y" selected>Economy</option></select>
  <button id="btnCheckMe">Search</button><section id="overlay"></section><section id="results"></section>
  <script>
    function wire(field, list, airport) {
      field.addEventListener('input', () => {
        list.innerHTML = field.value.length >= 3 ? '<li>' + airport + '</li>' : '';
        const option = list.querySelector('li');
        if (option) option.addEventListener('click', () => { field.value = airport; list.innerHTML = ''; });
      });
    }
    wire(document.querySelector('[placeholder=ORIGIN]'), document.querySelector('#origin-options'), 'CCJ - Calicut International Airport');
    wire(document.querySelector('[placeholder=DESTINATION]'), document.querySelector('#destination-options'), 'AUH - Zayed International Airport');
    document.querySelector('#btnCheckMe').addEventListener('click', () => {
      document.querySelector('#overlay').innerHTML = '<button id="confirmOk">OK</button>';
      document.querySelector('#confirmOk').addEventListener('click', () => {
        document.querySelector('#overlay').innerHTML = '';
        history.pushState({}, '', '/SearchResult/Fixture');
        document.querySelector('#results').innerHTML = '<article data-flight-result data-airline="Air Arabia" data-flight-number="3L 204" data-departure="09:10" data-arrival="11:45" data-price="12500" data-currency="INR">Air Arabia 3L 204 09:10 11:45 INR 12,500</article>';
      });
    });
  </script>
</body></html>`;

const payload: FlightSearchTask = {
  type: "flight_search",
  portal: { id: "alhind", spoken: "Alhind" },
  origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
  destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
  dateExpression: "tomorrow",
  departureDate: "2026-10-01",
  timePreference: "any",
  timezone: "Asia/Kolkata",
};
const task: TaskEnvelope<FlightSearchTask> = {
  id: "alhind-search",
  revision: 1,
  type: "flight_search",
  status: "confirmed",
  payload,
};

describe.skipIf(!existsSync(chromium.executablePath()))(
  "AlhindAutomationDriver",
  () => {
    let browser: Browser;
    let page: Page;
    beforeAll(async () => {
      browser = await chromium.launch({ headless: true });
    });
    beforeEach(async () => {
      page = await browser.newPage();
      await page.route("https://agents.example.test/**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html",
          body: searchPage,
        }),
      );
      await page.goto("https://agents.example.test/AirSearch/AgentSearch");
    });
    afterAll(async () => browser?.close());

    it("runs the bounded Alhind one-way form and extracts verified results", async () => {
      const driver = new AlhindAutomationDriver(page, portal);
      const provider: DecisionProvider = {
        select: async (_task, _observation, candidates) => ({
          kind: "selected",
          candidateId: candidates[0].id,
          confidence: 1,
          probabilities: { [candidates[0].id]: 1 },
        }),
      };
      const gate = new DecisionGate(provider, {
        now: () => new Date(),
        timezone: () => payload.timezone,
      });
      const controller = new AutomationStepController(gate, driver);
      const actions: string[] = [];
      let results = driver.extractResultSet(
        await driver.observe(new AbortController().signal),
        payload,
      );
      for (let step = 0; step < 8 && results.results.length === 0; step++) {
        const outcome = await controller.run(
          task,
          new AbortController().signal,
        );
        expect(outcome.kind).toBe("advanced");
        if (outcome.kind !== "advanced") break;
        actions.push(outcome.candidateId);
        results = driver.extractResultSet(outcome.observation, payload);
      }
      expect(actions).toEqual([
        "select-origin",
        "select-destination",
        "set-departure-date",
        "submit-alhind-search",
      ]);
      expect(results).toMatchObject({
        sourceUrl: "https://agents.example.test/SearchResult/Fixture",
        results: [
          {
            airline: "Air Arabia",
            flightNumber: "3L 204",
            price: 12500,
            currency: "INR",
          },
        ],
      });
    });

    it("pauses at login without observing credentials", async () => {
      await page.goto(portal.url.href);
      await page.setContent(
        '<label>User Name<input name="email" placeholder="User Name" value="private-user"></label><input id="txtPassword" type="password" value="private-password">',
      );
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        state: "login",
        blockers: ["authentication", "password"],
      });
      expect(JSON.stringify(observation.facts)).not.toContain("private-user");
      expect(JSON.stringify(observation.facts)).not.toContain(
        "private-password",
      );
      expect(await driver.candidates(task, observation)).toEqual([]);
    });

    it("commits an airport through Alhind's highlighted suggestion behavior", async () => {
      await page.setContent(`
        <div id="oneway" class="active">One Way</div>
        <input placeholder="ORIGIN">
        <input placeholder="DESTINATION" value="AUH - Zayed International Airport">
        <input id="fromDate" value="01/10/2026">
        <select id="AdultId"><option value="1" selected>1</option></select>
        <select id="ChildId"><option value="0" selected>0</option></select>
        <select id="Infant"><option value="0" selected>0</option></select>
        <select id="airline_class"><option value="Y" selected>Economy</option></select>
        <button id="btnCheckMe">Search</button>
        <script>
          const origin = document.querySelector('[placeholder=ORIGIN]');
          origin.addEventListener('keydown', event => {
            if (event.key === 'Enter' && origin.value === 'CCJ') {
              event.preventDefault();
              origin.value = 'CCJ - Calicut International Airport';
            }
          });
        </script>
      `);
      const driver = new AlhindAutomationDriver(page, portal);
      const provider: DecisionProvider = {
        select: async (_task, _observation, candidates) => ({
          kind: "selected",
          candidateId: candidates[0].id,
          confidence: 1,
          probabilities: { [candidates[0].id]: 1 },
        }),
      };
      const controller = new AutomationStepController(
        new DecisionGate(provider, {
          now: () => new Date(),
          timezone: () => payload.timezone,
        }),
        driver,
      );

      await expect(
        controller.run(task, new AbortController().signal),
      ).resolves.toMatchObject({
        kind: "advanced",
        candidateId: "select-origin",
      });
    });

    it("selects a departure date from Alhind's readonly calendar", async () => {
      await page.setContent(`
        <div id="oneway" class="active">One Way</div>
        <input placeholder="ORIGIN" value="CCJ - Calicut International Airport">
        <input placeholder="DESTINATION" value="AUH - Zayed International Airport">
        <input id="fromDate" readonly>
        <div id="ui-datepicker-div" style="display:none">
          <div class="ui-datepicker-title">October 2026</div>
          <table class="ui-datepicker-calendar"><tbody><tr><td><a class="ui-state-default">1</a></td></tr></tbody></table>
        </div>
        <select id="AdultId"><option value="1" selected>1</option></select>
        <select id="ChildId"><option value="0" selected>0</option></select>
        <select id="Infant"><option value="0" selected>0</option></select>
        <select id="airline_class"><option value="Y" selected>Economy</option></select>
        <button id="btnCheckMe">Search</button>
        <script>
          const field = document.querySelector('#fromDate');
          const calendar = document.querySelector('#ui-datepicker-div');
          field.addEventListener('click', () => { calendar.style.display = 'block'; });
          calendar.querySelector('a').addEventListener('click', () => {
            field.value = '01/10/2026';
            calendar.style.display = 'none';
          });
        </script>
      `);
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      const [candidate] = await driver.candidates(task, observation);
      expect(candidate.id).toBe("set-departure-date");

      const execution = await driver.execute(
        candidate.id,
        observation.id,
        new AbortController().signal,
      );
      await expect(
        driver.verify(execution.executionId, new AbortController().signal),
      ).resolves.toMatchObject({ satisfied: true });
    });

    it("pauses for a CAPTCHA without exposing page input", async () => {
      await page.goto(portal.url.href);
      await page.setContent(
        '<div class="g-recaptcha" data-sitekey="public-site-key" style="width:100px;height:100px">Complete CAPTCHA</div>',
      );
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        state: "captcha",
        blockers: ["captcha"],
      });
      expect(await driver.candidates(task, observation)).toEqual([]);
    });

    it("dismisses an informational portal notice without treating it as search confirmation", async () => {
      await page.setContent(
        `${searchPage}
        <div class="modal"><h2>Notes</h2><button>OK</button></div>
        <script>
          document.querySelector('.modal button').addEventListener('click', () => {
            document.querySelector('.modal').remove();
            history.pushState({}, '', '/AirSearch/SearchResult/notice');
            document.body.insertAdjacentHTML('beforeend', '<div><div>FlyNas XY-328 09:10 16:10  28424.00 <a>BOOK</a><span>Flight Details</span></div></div>');
          });
        </script>`,
      );
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        state: "notice",
        blockers: [],
      });
      const candidates = await driver.candidates(task, observation);
      expect(candidates).toMatchObject([
        { id: "dismiss-alhind-notice", consequence: "read" },
      ]);
      const execution = await driver.execute(
        "dismiss-alhind-notice",
        observation.id,
        new AbortController().signal,
      );
      await expect(
        driver.verify(execution.executionId, new AbortController().signal),
      ).resolves.toMatchObject({
        satisfied: true,
        observation: {
          facts: {
            state: "results",
            blockers: [],
            results: [
              {
                airline: "FlyNas",
                flightNumber: "XY-328",
                departure: "09:10",
                arrival: "16:10",
                price: 28424,
                currency: "INR",
              },
            ],
          },
        },
      });
    });

    it("extracts production-style fare cards instead of matching their Flight Details links", async () => {
      await page.setContent(`
        <style>.fare-price::before { content: '₹'; }</style>
        <main>
          <article class="fare-row">
            <div>SpiceJet</div><div>SG-5154</div>
            <div>18:40</div><div>4 Hrs 0 Min</div><div>21:10</div>
            <strong class="fare-price">21999.00</strong>
            <a class="flight-details">Flight Details</a><button>BOOK</button>
          </article>
          <article class="fare-row">
            <div>Indigo</div><div>6E-153,6E-1485</div>
            <div>07:45</div><div>1 D 4 Hrs 4 Min</div><div>10:25</div>
            <strong>₹ 22977.00</strong>
            <a class="flight-details">Flight Details</a><button>BOOK</button>
          </article>
        </main>
      `);
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        state: "results",
        results: [
          {
            airline: "SpiceJet",
            flightNumber: "SG-5154",
            departure: "18:40",
            arrival: "21:10",
            price: 21999,
            currency: "INR",
          },
          {
            airline: "IndiGo",
            flightNumber: "6E-153,6E-1485",
            departure: "07:45",
            arrival: "10:25",
            price: 22977,
            currency: "INR",
          },
        ],
      });
    });

    it("extracts fare cards rendered inside a portal frame", async () => {
      await page.setContent("<iframe></iframe>");
      const frame = page.frames().at(1)!;
      await frame.setContent(`
        <article>
          <div>Oman Air</div><div>WY-224</div>
          <div>08:15</div><div>12:40</div>
          <strong>INR 26579.00</strong>
          <button>BOOK</button>
        </article>
      `);
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        state: "results",
        results: [
          {
            airline: "Oman Air",
            flightNumber: "WY-224",
            departure: "08:15",
            arrival: "12:40",
            price: 26579,
            currency: "INR",
          },
        ],
      });
    });

    it("refuses a FlyCreative task at the Alhind adapter", async () => {
      const driver = new AlhindAutomationDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      expect(
        await driver.candidates(
          {
            ...task,
            payload: {
              ...payload,
              portal: { id: "flycreative", spoken: "FlyCreative" },
            },
          },
          observation,
        ),
      ).toEqual([]);
    });
  },
);
