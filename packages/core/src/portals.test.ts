import { describe, expect, it } from "vitest";
import {
  normalizePortal,
  openPortalHandler,
  PortalRegistry,
  resolvePortalName,
} from "./portals";

const context = { capturedAt: "2026-09-27T12:00:00Z", timezone: "UTC" };

describe("portal registry", () => {
  it.each([
    ["Alhind", "alhind"],
    ["al hind", "alhind"],
    ["FlyCreative", "flycreative"],
    ["fly creative", "flycreative"],
  ] as const)("resolves %s to %s", (spoken, id) => {
    expect(resolvePortalName(spoken)?.id).toBe(id);
  });

  it("rejects an LLM ID that disagrees with the spoken name", () => {
    expect(normalizePortal({ id: "alhind", spoken: "FlyCreative" })).toBeNull();
  });

  it("gets URLs only from the configured environment", () => {
    const registry = new PortalRegistry({
      ALHIND_PORTAL_URL: "https://agents.example.test/Account/Login#ignored",
      FLYCREATIVE_PORTAL_URL: "https://fly.example.test/info",
    });
    expect(registry.get("alhind").url.href).toBe(
      "https://agents.example.test/Account/Login",
    );
    expect(registry.get("flycreative").envKey).toBe("FLYCREATIVE_PORTAL_URL");
  });

  it.each([
    "http://agents.example.test/login",
    "https://user:secret@agents.example.test/login",
    "not a url",
  ])("rejects unsafe portal URL %s", (url) => {
    expect(() => new PortalRegistry({ ALHIND_PORTAL_URL: url })).toThrow();
  });

  it("normalizes an open-portal task and preserves wording", () => {
    expect(
      openPortalHandler.validate(
        {
          type: "open_portal",
          portal: { id: "flycreative", spoken: "Fly Creative" },
        },
        context,
      ),
    ).toEqual({
      ok: true,
      payload: {
        type: "open_portal",
        portal: { id: "flycreative", spoken: "Fly Creative" },
      },
    });
  });
});
