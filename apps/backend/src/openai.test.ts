import { it, expect, vi } from "vitest";
import { OpenAIIntentParser } from "./openai";
import type OpenAI from "openai";
import fixtures from "../../../tests/fixtures/intents.json";
const context = {
  capturedAt: "2026-09-27T12:00:00Z",
  timezone: "Asia/Kolkata",
};
it("fails helpfully without key", async () => {
  await expect(
    new OpenAIIntentParser(undefined).parse(
      "hello",
      context,
      new AbortController().signal,
    ),
  ).rejects.toThrow("OPENAI_API_KEY");
});
it.each(fixtures)(
  "passes original Unicode to structured parser: $transcript",
  async (fixture) => {
    const parse = vi.fn().mockResolvedValue({
      status: "completed",
      output_parsed: {
        status: fixture.status,
        task: fixture.task,
        message: "",
      },
    });
    const adapter = new OpenAIIntentParser("test", "test-model", {
      responses: { parse },
    } as unknown as OpenAI);
    const result = await adapter.parse(
      fixture.transcript,
      context,
      new AbortController().signal,
    );
    const request = parse.mock.calls[0][0];
    expect(JSON.parse(request.input).transcript).toBe(fixture.transcript);
    expect(request.store).toBe(false);
    expect(request.text.format.type).toBe("json_schema");
    expect(result.task).toEqual(fixture.task);
  },
);
it.each([
  { status: "incomplete", output_parsed: null },
  { status: "completed", output_parsed: null },
  { status: "completed", output_parsed: { bad: true } },
])("rejects unusable provider output", async (response) => {
  const adapter = new OpenAIIntentParser("test", "test", {
    responses: { parse: vi.fn().mockResolvedValue(response) },
  } as unknown as OpenAI);
  await expect(
    adapter.parse("hello", context, new AbortController().signal),
  ).rejects.toThrow();
});
it("does not expose provider errors", async () => {
  const adapter = new OpenAIIntentParser("test", "test", {
    responses: {
      parse: vi.fn().mockRejectedValue(new Error("sk-secret private text")),
    },
  } as unknown as OpenAI);
  await expect(
    adapter.parse("hello", context, new AbortController().signal),
  ).rejects.not.toThrow("sk-secret");
});

it("rejects provider-invented portal URLs", async () => {
  const adapter = new OpenAIIntentParser("test", "test", {
    responses: {
      parse: vi.fn().mockResolvedValue({
        status: "completed",
        output_parsed: {
          status: "ready",
          task: {
            type: "open_portal",
            portal: {
              id: "alhind",
              spoken: "Alhind",
              url: "https://invented.example.test",
            },
          },
          message: "",
        },
      }),
    },
  } as unknown as OpenAI);
  await expect(
    adapter.parse("Open Alhind", context, new AbortController().signal),
  ).rejects.toThrow();
});
