import { describe, expect, it, vi } from "vitest";
import type {
  CommandContext,
  FlightDraft,
  IntentParser,
  IntentResult,
} from "@ainad/contracts";
import { InMemoryConversationMemory } from "@ainad/core";
import { ContextualIntentParser } from "./contextual-intent";
import { KnownFirstIntentParser } from "./deterministic-intent";

const alhind = { id: "alhind" as const, spoken: "Alhind" };
const context = (capturedAt = "2026-09-28T12:00:00Z"): CommandContext => ({
  capturedAt,
  timezone: "Asia/Kolkata",
});

function parserWith(providerResult: IntentResult) {
  const provider: IntentParser = {
    parse: vi.fn().mockResolvedValue(providerResult),
  };
  const parser = new ContextualIntentParser(
    new KnownFirstIntentParser(provider, alhind),
    new InMemoryConversationMemory(),
  );
  return { parser, provider };
}

describe("contextual flight intent", () => {
  it("reuses the previous route and date for a portal-only follow-up", async () => {
    const { parser, provider } = parserWith({
      status: "unsupported",
      task: null,
      message: "Unsupported",
    });
    const signal = new AbortController().signal;

    await parser.parse(
      "Search Calicut to Dubai tomorrow on Alhind",
      context(),
      signal,
    );
    const followUp = await parser.parse(
      "Check FlyCreative also",
      context("2026-09-28T12:05:00Z"),
      signal,
    );

    expect(followUp).toMatchObject({
      status: "ready",
      task: {
        type: "flight_search",
        portal: { id: "flycreative" },
        origin: { canonical: "CCJ" },
        destination: { canonical: "DXB" },
        dateExpression: "2026-09-29",
        departureDate: "2026-09-29",
      },
    });
    expect(followUp.message).toContain("Using previous route");
    expect(provider.parse).not.toHaveBeenCalled();
  });

  it("keeps the resolved calendar date instead of resolving tomorrow again", async () => {
    const provider: IntentParser = {
      parse: vi.fn().mockResolvedValue({
        status: "unsupported",
        task: null,
        message: "Unsupported",
      }),
    };
    const parser = new ContextualIntentParser(
      new KnownFirstIntentParser(provider, alhind),
      new InMemoryConversationMemory(3 * 24 * 60 * 60 * 1000),
    );
    const signal = new AbortController().signal;
    await parser.parse(
      "Search Calicut to Dubai tomorrow on Alhind",
      context(),
      signal,
    );
    const followUp = await parser.parse(
      "Check FlyCreative also",
      context("2026-09-29T01:00:00Z"),
      signal,
    );
    expect((followUp.task as FlightDraft).departureDate).toBe("2026-09-29");
    expect((followUp.task as FlightDraft).dateExpression).toBe("2026-09-29");
  });

  it("fills a pending missing origin from the next short answer", async () => {
    const { parser, provider } = parserWith({
      status: "clarification",
      task: {
        type: "flight_search",
        portal: null,
        origin: null,
        destination: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
        dateExpression: "tomorrow",
        departureDate: null,
        timePreference: "any",
      },
      message: "Please specify the origin.",
    });
    const signal = new AbortController().signal;
    await parser.parse("Flights to Dubai tomorrow", context(), signal);
    const answer = await parser.parse(
      "Calicut",
      context("2026-09-28T12:02:00Z"),
      signal,
    );

    expect(answer).toMatchObject({
      status: "ready",
      task: {
        portal: { id: "alhind" },
        origin: { canonical: "CCJ" },
        destination: { canonical: "DXB" },
        departureDate: "2026-09-29",
      },
    });
    expect(provider.parse).toHaveBeenCalledOnce();
  });

  it("passes bounded context to semantic parsing without inheriting unrelated text", async () => {
    const semantic = vi.fn().mockResolvedValue({
      status: "unsupported",
      task: null,
      message: "Unsupported",
    });
    const provider: IntentParser = { parse: semantic };
    const parser = new ContextualIntentParser(
      new KnownFirstIntentParser(provider, alhind),
      new InMemoryConversationMemory(),
    );
    const signal = new AbortController().signal;
    await parser.parse(
      "Search Calicut to Dubai tomorrow on Alhind",
      context(),
      signal,
    );
    await parser.parse(
      "What about another option?",
      context("2026-09-28T12:05:00Z"),
      signal,
    );

    expect(semantic).toHaveBeenCalledOnce();
    expect(semantic.mock.calls[0][1].conversation.lastFlight).toMatchObject({
      draft: {
        origin: { canonical: "CCJ" },
        destination: { canonical: "DXB" },
        departureDate: "2026-09-29",
      },
      state: "validated",
    });
  });
});

it.each([
  "Alhind",
  "Al-Hild",
  "Alhil",
  "Al Hil",
  "al-Hind",
  "Al.Hind",
  "Al_Hind",
  "AL-  HIND",
])(
  "switches a FlyCreative follow-up to %s while preserving route/date",
  async (portal) => {
    const { parser, provider } = parserWith({
      status: "unsupported",
      task: null,
      message: "Unsupported",
    });
    const signal = new AbortController().signal;
    await parser.parse(
      "Search Calicut to Dubai on 25th October on FlyCreative",
      context(),
      signal,
    );
    const result = await parser.parse(
      `Do the same search for ${portal}`,
      context("2026-09-28T12:05:00Z"),
      signal,
    );
    expect(result).toMatchObject({
      status: "ready",
      task: {
        portal: { id: "alhind" },
        origin: { canonical: "CCJ" },
        destination: { canonical: "DXB" },
        departureDate: "2026-10-25",
      },
    });
    expect(provider.parse).not.toHaveBeenCalled();
  },
);
it("clarifies an unrecognized portal switch instead of repeating FlyCreative", async () => {
  const { parser, provider } = parserWith({
    status: "ready",
    task: {
      type: "flight_search",
      portal: { id: "flycreative", spoken: "FlyCreative" },
      origin: { kind: "airport", canonical: "CCJ", spoken: "Calicut" },
      destination: { kind: "airport", canonical: "DXB", spoken: "Dubai" },
      dateExpression: "2026-10-25",
      departureDate: "2026-10-25",
      timePreference: "any",
    },
    message: "",
  });
  const signal = new AbortController().signal;
  await parser.parse(
    "Search Calicut to Dubai on 25th October on FlyCreative",
    context(),
    signal,
  );
  const result = await parser.parse(
    "Do the same search for Al-Hilt",
    context("2026-09-28T12:05:00Z"),
    signal,
  );
  expect(result).toMatchObject({
    status: "clarification",
    task: {
      portal: null,
      origin: { canonical: "CCJ" },
      destination: { canonical: "DXB" },
      departureDate: "2026-10-25",
    },
  });
  expect(provider.parse).not.toHaveBeenCalled();
  expect(
    await parser.parse("Alhind", context("2026-09-28T12:06:00Z"), signal),
  ).toMatchObject({
    status: "ready",
    task: { portal: { id: "alhind" }, departureDate: "2026-10-25" },
  });
});
it('supports both-portal follow-ups and clears the parallel selection for a subsequent single portal',async()=>{
 const {parser}=parserWith({status:'unsupported',task:null,message:'Unsupported'});
 const signal=new AbortController().signal;
 await parser.parse('Check Dubai to Calicut 30th October on Alhind',context(),signal);
 const both=await parser.parse('Do the same search on Alhind and Fly Creative',context(),signal);
 expect(both.task).toMatchObject({portals:['alhind','flycreative'],origin:{canonical:'DXB'},destination:{canonical:'CCJ'}});
 const one=await parser.parse('Same search only on Fly Creative',context(),signal);
 expect(one.task).toMatchObject({portal:{id:'flycreative'}});expect((one.task as FlightDraft).portals).toBeUndefined();
});

it('accepts the exact screenshot request as a fresh parallel search without asking to choose a portal',async()=>{
 const {parser,provider}=parserWith({status:'clarification',task:null,message:'Please choose a portal'});
 const result=await parser.parse('Calicut to Dubai, 26 October, on Fly Creative and Alhind',context('2026-10-17T12:00:00Z'),new AbortController().signal);
 expect(result).toMatchObject({status:'ready',task:{portals:['alhind','flycreative'],origin:{canonical:'CCJ'},destination:{canonical:'DXB'},dateExpression:'26 October'}});
 expect(provider.parse).not.toHaveBeenCalled();
});
