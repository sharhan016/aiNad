import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { PortalRegistry } from "@ainad/core";
import { PortalOpenDriver } from "./portal-open";

describe.skipIf(!existsSync(chromium.executablePath()))(
  "PortalOpenDriver",
  () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await chromium.launch({ headless: true });
    });
    afterAll(async () => browser?.close());

    it("opens only the URL resolved from the configured portal", async () => {
      const page = await browser.newPage();
      const registry = new PortalRegistry({
        FLYCREATIVE_PORTAL_URL: "https://fly.example.test/b2bweb/info",
      });
      const portal = registry.get("flycreative");
      await page.route("https://fly.example.test/**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<h1>FlyCreative</h1>",
        }),
      );
      const driver = new PortalOpenDriver(page, portal);
      const observation = await driver.observe(new AbortController().signal);
      const task = {
        id: "open",
        revision: 1,
        type: "open_portal",
        status: "confirmed" as const,
        payload: {
          type: "open_portal" as const,
          portal: { id: "flycreative" as const, spoken: "Fly Creative" },
        },
      };
      const candidates = await driver.candidates(task, observation);
      expect(candidates[0]).toMatchObject({
        id: "open-flycreative",
        consequence: "read",
      });
      const execution = await driver.execute(
        candidates[0].id,
        observation.id,
        new AbortController().signal,
      );
      const verified = await driver.verify(
        execution.executionId,
        new AbortController().signal,
      );
      expect(verified.satisfied).toBe(true);
      expect(page.url()).toBe(portal.url.href);
      expect(JSON.stringify(task)).not.toContain(portal.url.href);
    });
  },
);
