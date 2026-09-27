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
      );
      for (let step = 0; step < 8 && results.results.length === 0; step++) {
        const outcome = await controller.run(
          task,
          new AbortController().signal,
        );
        expect(outcome.kind).toBe("advanced");
        if (outcome.kind !== "advanced") break;
        actions.push(outcome.candidateId);
        results = driver.extractResultSet(outcome.observation);
      }
      expect(actions).toEqual([
        "select-origin",
        "select-destination",
        "set-departure-date",
        "submit-alhind-search",
        "accept-search-confirmation",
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
