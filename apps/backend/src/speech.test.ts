import { it, expect } from "vitest";
import { workerEnvironment, PythonSpeech } from "./speech";
it("removes provider keys and unrelated environment", () => {
  const env = workerEnvironment({
    OPENAI_API_KEY: "secret",
    TYPESAFE_API_KEY: "secret",
    OPENROUTER_API_KEY: "secret",
    VITE_KEY: "secret",
    PATH: "/bin",
    AINAD_STT_MODEL: "small",
    AINAD_AUDIO_ROOT: "/private",
  });
  expect(env.OPENAI_API_KEY).toBeUndefined();
  expect(env.TYPESAFE_API_KEY).toBeUndefined();
  expect(env.OPENROUTER_API_KEY).toBeUndefined();
  expect(env.VITE_KEY).toBeUndefined();
  expect(env.PATH).toBe("/bin");
  expect(env.AINAD_STT_MODEL).toBe("small");
});
it("reports missing worker executable without hanging", async () => {
  const speech = new PythonSpeech("/not-a-real-python", "missing.py");
  await expect(speech.initialize(new AbortController().signal)).rejects.toThrow(
    "speech worker",
  );
  await speech.close();
});

import { existsSync } from "node:fs";
import path from "node:path";
const python = path.resolve(
  "services/stt/.venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const fixture = path.resolve("tests/fixtures/fake_worker.py");
it.skipIf(!existsSync(python))(
  "real worker process reports crash and malformed stdout",
  async () => {
    for (const mode of ["crash", "malformed"]) {
      const speech = new PythonSpeech(python, fixture, {
        ...process.env,
        AINAD_STT_MODEL: mode,
      });
      await expect(
        speech.initialize(new AbortController().signal),
      ).rejects.toThrow(/worker/);
      await speech.close();
    }
  },
);
it.skipIf(!existsSync(python))(
  "cancellation terminates an unresponsive process promptly",
  async () => {
    const speech = new PythonSpeech(python, fixture, {
      ...process.env,
      AINAD_STT_MODEL: "delay",
    });
    const abort = new AbortController();
    const pending = speech.initialize(abort.signal);
    const assertion = expect(pending).rejects.toThrow("Cancelled");
    setTimeout(() => abort.abort(), 50);
    await assertion;
    await speech.close();
  },
);
it.skipIf(!existsSync(python))(
  "close stops a ready worker and allows a new initialization",
  async () => {
    const speech = new PythonSpeech(python, fixture);
    expect((await speech.initialize(new AbortController().signal)).model).toBe(
      "fixture",
    );
    await speech.close();
    expect((await speech.initialize(new AbortController().signal)).model).toBe(
      "fixture",
    );
    await speech.close();
  },
);
