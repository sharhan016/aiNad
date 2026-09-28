import { expect, it } from "vitest";
import type { Page } from "playwright";
import { AlhindAutomationDriver } from "./alhind";
import { createAutomationDriver } from "./automation-factory";
import { PortalOpenDriver } from "./portal-open";

const page = {} as Page;
const environment = {
  ALHIND_PORTAL_URL: "https://agents.example.test/Account/Login",
  FLYCREATIVE_PORTAL_URL: "https://fly.example.test/b2bweb/info",
};

it("maps open tasks to configured portals without a task URL", () => {
  const driver = createAutomationDriver(
    page,
    {
      id: "open",
      revision: 1,
      type: "open_portal",
      status: "confirmed",
      payload: {
        type: "open_portal",
        portal: { id: "flycreative", spoken: "FlyCreative" },
      },
    },
    environment,
  );
  expect(driver).toBeInstanceOf(PortalOpenDriver);
});

it("routes Alhind flight searches to the Alhind adapter", () => {
  const driver = createAutomationDriver(
    page,
    {
      id: "search",
      revision: 1,
      type: "flight_search",
      status: "confirmed",
      payload: {
        type: "flight_search",
        portal: { id: "alhind", spoken: "Alhind" },
        origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
        destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
        dateExpression: "tomorrow",
        departureDate: "2026-10-01",
        timePreference: "any",
        timezone: "Asia/Kolkata",
      },
    },
    environment,
  );
  expect(driver).toBeInstanceOf(AlhindAutomationDriver);
});

it("keeps FlyCreative search behind its future adapter", () => {
  expect(() =>
    createAutomationDriver(
      page,
      {
        id: "search",
        revision: 1,
        type: "flight_search",
        status: "confirmed",
        payload: {
          type: "flight_search",
          portal: { id: "flycreative", spoken: "FlyCreative" },
          origin: { kind: "airport", canonical: "CCJ", spoken: "CCJ" },
          destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
          dateExpression: "tomorrow",
          departureDate: "2026-10-01",
          timePreference: "any",
          timezone: "Asia/Kolkata",
        },
      },
      environment,
    ),
  ).toThrow("not implemented yet");
});

it("rejects a missing portal before a browser page is required", () => {
  expect(() =>
    createAutomationDriver(
      page,
      {
        id: "search",
        revision: 1,
        type: "flight_search",
        status: "confirmed",
        payload: {
          type: "flight_search",
          portal: null,
          origin: { kind: "airport", canonical: "CCJ", spoken: "CCJ" },
          destination: { kind: "airport", canonical: "AUH", spoken: "AUH" },
          dateExpression: "tomorrow",
          departureDate: "2026-10-01",
          timePreference: "any",
          timezone: "Asia/Kolkata",
        },
      },
      environment,
    ),
  ).toThrow("Choose Alhind or FlyCreative");
});

it("rejects a portal ID that disagrees with the preserved wording", () => {
  expect(() =>
    createAutomationDriver(
      page,
      {
        id: "open",
        revision: 1,
        type: "open_portal",
        status: "confirmed",
        payload: {
          type: "open_portal",
          portal: { id: "flycreative", spoken: "Alhind" },
        },
      },
      environment,
    ),
  ).toThrow("invalid");
});
