import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import type { FlightSearchTask, TaskEnvelope } from "@ainad/contracts";
import { flightSearchFixture } from "./flight-fixture";
import { PlaywrightFlightSearchDriver } from "./playwright-flight";

const payload: FlightSearchTask = {
  type: "flight_search",
  portal: { id: "alhind", spoken: "Alhind" },
  origin: { kind: "airport", canonical: "CCJ", spoken: "CCJ" },
  destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
  dateExpression: "tomorrow",
  departureDate: "2026-10-01",
  timePreference: "morning",
  timezone: "Asia/Kolkata",
};
const task: TaskEnvelope<FlightSearchTask> = {
  id: "task",
  revision: 1,
  type: "flight_search",
  status: "confirmed",
  payload,
};

describe.skipIf(!existsSync(chromium.executablePath()))(
  "PlaywrightFlightSearchDriver",
  () => {
    let browser: Browser;
    let page: Page;
    let driver: PlaywrightFlightSearchDriver;
    beforeAll(async () => {
      browser = await chromium.launch({ headless: true });
    });
    beforeEach(async () => {
      page = await browser.newPage();
      await page.setContent(flightSearchFixture);
      driver = new PlaywrightFlightSearchDriver(page);
    });
    afterAll(async () => browser?.close());

    it("enriches known fields and emits only application-owned candidates", async () => {
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        page: "flight_search",
        fields: { origin: "", destination: "", departureDate: "" },
        blockers: [],
      });
      const candidates = await driver.candidates(task, observation);
      expect(candidates.map((item) => item.id)).toEqual(["fill-origin"]);
      expect(
        candidates.every((item) => item.observationId === observation.id),
      ).toBe(true);
    });

    it("executes a private fill action and verifies it from fresh state", async () => {
      const observation = await driver.observe(new AbortController().signal);
      await driver.candidates(task, observation);
      const execution = await driver.execute(
        "fill-origin",
        observation.id,
        new AbortController().signal,
      );
      const verified = await driver.verify(
        execution.executionId,
        new AbortController().signal,
      );
      expect(verified.satisfied).toBe(true);
      expect(verified.observation.id).not.toBe(observation.id);
      expect(verified.observation.facts).toMatchObject({
        fields: { origin: "CCJ" },
      });
      await expect(
        driver.execute(
          "fill-destination",
          observation.id,
          new AbortController().signal,
        ),
      ).rejects.toThrow("changed before execution");
    });

    it("submits a read-only search and extracts typed results", async () => {
      await page.getByLabel("Origin").fill("CCJ");
      await page.getByLabel("Destination").fill("AUH");
      await page.getByLabel("Departure date").fill("2026-10-01");
      const observation = await driver.observe(new AbortController().signal);
      expect((await driver.candidates(task, observation))[0]).toMatchObject({
        id: "submit-flight-search",
        consequence: "read",
      });
      const execution = await driver.execute(
        "submit-flight-search",
        observation.id,
        new AbortController().signal,
      );
      const verified = await driver.verify(
        execution.executionId,
        new AbortController().signal,
      );
      expect(verified.satisfied).toBe(true);
      expect(
        driver.extractResultSet(verified.observation, payload),
      ).toMatchObject({
        sourceUrl: "about:blank",
        results: [
          {
            portalId: "alhind",
            origin: "CCJ",
            destination: "AUH",
            departureDate: "2026-10-01",
            flightNumber: "3L 204",
            price: 520,
            currency: "AED",
          },
        ],
      });
    });

    it("pauses on password, OTP or CAPTCHA without observing sensitive values", async () => {
      await page.locator("main").evaluate((main) => {
        main.insertAdjacentHTML(
          "beforeend",
          '<input type="password" value="do-not-observe"><input autocomplete="one-time-code" value="123456"><div data-captcha></div>',
        );
      });
      const observation = await driver.observe(new AbortController().signal);
      expect(observation.facts).toMatchObject({
        blockers: ["password", "otp", "captcha"],
      });
      expect(JSON.stringify(observation.facts)).not.toContain("do-not-observe");
      expect(JSON.stringify(observation.facts)).not.toContain("123456");
      expect(await driver.candidates(task, observation)).toEqual([]);
    });
  },
);
