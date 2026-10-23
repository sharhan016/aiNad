import { describe, expect, it, vi } from "vitest";
import type { IntentParser } from "@ainad/contracts";
import {
  KnownFirstIntentParser,
  parseKnownIntent,
} from "./deterministic-intent";

describe("deterministic known intents", () => {
  it("normalizes a common flight command without an LLM", () => {
    expect(
      parseKnownIntent("Search Calicut to Dubai tomorrow on Alhind"),
    ).toMatchObject({
      status: "ready",
      task: {
        type: "flight_search",
        portal: { id: "alhind", spoken: "Alhind" },
        origin: { canonical: "CCJ", spoken: "Calicut" },
        destination: { canonical: "DXB", spoken: "Dubai" },
        dateExpression: "tomorrow",
      },
    });
  });

  it("uses the configured default when a flight command omits the portal", () => {
    expect(
      parseKnownIntent("Search Calicut to Dubai tomorrow", {
        id: "alhind",
        spoken: "Alhind",
      }),
    ).toMatchObject({
      status: "ready",
      task: {
        type: "flight_search",
        portal: { id: "alhind", spoken: "Alhind" },
        origin: { canonical: "CCJ", spoken: "Calicut" },
        destination: { canonical: "DXB", spoken: "Dubai" },
      },
    });
  });

  it("preserves mixed-language wording and canonical entities", () => {
    expect(
      parseKnownIntent("നാളെ കോഴിക്കോട് to Dubai flights Alhind ൽ നോക്ക്"),
    ).toMatchObject({
      task: {
        origin: { canonical: "CCJ", spoken: "കോഴിക്കോട്" },
        destination: { canonical: "DXB", spoken: "Dubai" },
        dateExpression: "നാളെ",
      },
    });
  });

  it("opens a configured portal deterministically", () => {
    expect(parseKnownIntent("Open Fly Creative")).toMatchObject({
      task: {
        type: "open_portal",
        portal: { id: "flycreative", spoken: "Fly Creative" },
      },
    });
  });

  it("falls back for ambiguous requests", async () => {
    const fallback: IntentParser = {
      parse: vi.fn().mockResolvedValue({
        status: "clarification",
        task: null,
        message: "Which route?",
      }),
    };
    const parser = new KnownFirstIntentParser(fallback);
    await expect(
      parser.parse(
        "Find me a useful trip",
        { capturedAt: "2026-09-27T00:00:00Z", timezone: "Asia/Kolkata" },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ status: "clarification" });
    expect(fallback.parse).toHaveBeenCalledOnce();
  });

  it("applies the default to a complete provider-parsed flight", async () => {
    const fallback: IntentParser = {
      parse: vi.fn().mockResolvedValue({
        status: "ready",
        task: {
          type: "flight_search",
          portal: null,
          origin: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
          destination: {
            kind: "airport",
            canonical: "CCJ",
            spoken: "Calicut",
          },
          dateExpression: "day after tomorrow",
          departureDate: "2026-09-29",
          timePreference: "any",
        },
        message: "",
      }),
    };
    const parser = new KnownFirstIntentParser(fallback, {
      id: "alhind",
      spoken: "Alhind",
    });
    await expect(
      parser.parse(
        "Check Dubai to Calicut flights for day after tomorrow",
        { capturedAt: "2026-09-27T00:00:00Z", timezone: "Asia/Kolkata" },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({
      status: "ready",
      task: { portal: { id: "alhind", spoken: "Alhind" } },
      message: "",
    });
  });

  it("keeps an explicitly spoken portal instead of the default", () => {
    expect(
      parseKnownIntent("Search Calicut to Dubai tomorrow on Fly Creative", {
        id: "alhind",
        spoken: "Alhind",
      }),
    ).toMatchObject({
      task: { portal: { id: "flycreative", spoken: "Fly Creative" } },
    });
  });
});

it.each(["al-Hind", "Al.Hind", "Al_Hind", "AL-  HIND"])(
  "recognizes separated Alhind names directly: %s",
  (name) => {
    expect(
      parseKnownIntent(`Search Calicut to Dubai tomorrow on ${name}`),
    ).toMatchObject({
      status: "ready",
      task: { portal: { id: "alhind", spoken: name } },
    });
  },
);

it("retains both explicit portal names for the requested route and date", () => {
  expect(parseKnownIntent("30th October Dubai to Calicut check on Al Hind and Fly Creative")).toMatchObject({
    status:"ready",task:{type:"flight_search",portals:["alhind","flycreative"],origin:{canonical:"DXB"},destination:{canonical:"CCJ"},dateExpression:"30th October"},
  });
});
it("does not search a second explicitly excluded portal",()=>{
 expect(parseKnownIntent("Check Dubai to Calicut 30th October on Alhind, not Fly Creative")?.task).toMatchObject({portal:{id:'alhind'}});
 expect((parseKnownIntent("Check Dubai to Calicut 30th October on Alhind, not Fly Creative")?.task as any).portals).toBeUndefined();
});

it.each([
  "Calicut to Dubai, 26 October, on Fly Creative and Alhind",
  "Calicut to Dubai, 26 October, on Alhind and Fly Creative",
  "26th October, Dubai to Calicut, Al Hind and Fly Creative",
])("recognizes a complete two-portal request without an imperative verb: %s",async(text)=>{
  const fallback={parse:vi.fn().mockResolvedValue({status:'clarification',task:null,message:'Choose one portal'})};
  const parser=new KnownFirstIntentParser(fallback);
  const result=await parser.parse(text,{capturedAt:'2026-10-17T12:00:00.000Z',timezone:'Asia/Kolkata'},new AbortController().signal);
  expect(result).toMatchObject({status:'ready',task:{type:'flight_search',portals:['alhind','flycreative']}});
  expect(fallback.parse).not.toHaveBeenCalled();
});
it('still requires the missing route/date details rather than creating an incomplete parallel task',()=>{
 expect(parseKnownIntent('Calicut to Dubai on Fly Creative and Alhind')).toBeNull();
 expect(parseKnownIntent('Calicut, 26 October, on Fly Creative and Alhind')).toBeNull();
});
