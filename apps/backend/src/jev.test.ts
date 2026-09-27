import { expect, it, vi } from "vitest";
import { OpenRouterJev, createDecisionProvider } from "./jev";
import type { CandidateAction, TaskEnvelope } from "@ainad/contracts";

const task: TaskEnvelope = {
  id: "t",
  revision: 1,
  type: "flight_search",
  status: "confirmed",
  payload: { destination: "Dubai", spoken: "Dubai ലേക്ക്" },
};
const observation = {
  id: "o",
  capturedAt: new Date().toISOString(),
  facts: { origin: "" },
};
const candidates: CandidateAction[] = [
  {
    id: "review",
    observationId: "o",
    description: "Fill origin",
    consequence: "reversible",
  },
];
const answer = (
  choice = "action_0",
  confidence = 0.95,
  probabilities = { action_0: 0.97, review: 0.02, stop: 0.01 },
) => ({
  answers: { next: { type: "choice", choice, confidence, probabilities } },
});
const invoke = (
  request: typeof fetch,
  config = { apiKey: "test-secret" },
  signal = new AbortController().signal,
) =>
  new OpenRouterJev(config, request).select(
    task,
    observation,
    candidates,
    signal,
  );

it("uses authenticated Decisions API with bounded labels and preserves Unicode", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json(answer()));
  expect(await invoke(request)).toEqual({
    kind: "selected",
    candidateId: "review",
    confidence: 0.95,
    probabilities: { review: 0.97 },
  });
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
  expect(init?.headers).toEqual({
    Authorization: "Bearer test-secret",
    "Content-Type": "application/json",
  });
  const body = JSON.parse(init?.body as string);
  expect(body.model).toBe("typesafe/jev-1.13");
  expect(body.state.task.payload.spoken).toBe("Dubai ലേക്ക്");
  expect(Object.keys(body.questions.next.criteria)).toEqual([
    "action_0",
    "review",
    "stop",
  ]);
  expect(init?.redirect).toBe("error");
});
it.each(["review", "stop"])(
  "supports %s without inventing a candidate",
  async (choice) => {
    expect(
      (
        await invoke(
          vi
            .fn<typeof fetch>()
            .mockResolvedValue(Response.json(answer(choice))),
        )
      ).kind,
    ).toBe(choice);
  },
);
it.each([
  answer("invented"),
  answer("action_0", 2),
  answer("action_0", 0.9, { action_0: 0.5, review: 0.1, stop: 0.1 }),
  {
    answers: {
      next: {
        type: "choice",
        choice: "action_0",
        confidence: 0.9,
        probabilities: { action_0: 1 },
      },
    },
  },
  { choices: [{ message: { content: "action_0" } }] },
])("rejects malformed and unbounded answers", async (response) => {
  await expect(
    invoke(vi.fn<typeof fetch>().mockResolvedValue(Response.json(response))),
  ).rejects.toThrow(/invalid/);
});
it.each([401, 402, 429, 500])(
  "redacts HTTP %s error bodies",
  async (status) => {
    await expect(
      invoke(
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            new Response("private provider payload", { status }),
          ),
      ),
    ).rejects.toThrow(`HTTP ${status}`);
  },
);
it("redacts network errors", async () => {
  await expect(
    invoke(vi.fn<typeof fetch>().mockRejectedValue(new Error("test-secret"))),
  ).rejects.toThrow("Jev request failed or returned unreadable data.");
});
it("does not substitute the OpenAI key or require a key at construction", async () => {
  const provider = createDecisionProvider({ OPENAI_API_KEY: "not-for-jev" });
  await expect(
    provider.select(
      task,
      observation,
      candidates,
      new AbortController().signal,
    ),
  ).rejects.toThrow("OPENROUTER_API_KEY");
});
it("rejects stale or duplicate candidates before sending", async () => {
  const request = vi.fn<typeof fetch>();
  const provider = new OpenRouterJev({ apiKey: "key" }, request);
  for (const list of [
    [],
    [...candidates, ...candidates],
    [{ ...candidates[0], observationId: "old" }],
  ]) {
    await expect(
      provider.select(task, observation, list, new AbortController().signal),
    ).rejects.toThrow("candidates");
  }
  expect(request).not.toHaveBeenCalled();
});
it("honors timeout and cancellation", async () => {
  const request: typeof fetch = async (_, init) =>
    new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () =>
        reject(new Error("aborted")),
      ),
    );
  await expect(
    new OpenRouterJev({ apiKey: "key", timeoutMs: 5 }, request).select(
      task,
      observation,
      candidates,
      new AbortController().signal,
    ),
  ).rejects.toThrow("timed out");
  const abort = new AbortController();
  const pending = invoke(request, { apiKey: "key" }, abort.signal);
  abort.abort();
  await expect(pending).rejects.toThrow("cancelled");
});
it("ignores late success after cancellation", async () => {
  const abort = new AbortController();
  const request: typeof fetch = async () => {
    abort.abort();
    return Response.json(answer());
  };
  await expect(
    invoke(request, { apiKey: "key" }, abort.signal),
  ).rejects.toThrow("cancelled");
});
