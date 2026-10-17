import { expect, it, vi } from "vitest";
import type { TaskEnvelope } from "@ainad/contracts";
import type { BrowserTaskRunner } from "./browser-runner";
import type { FlyCreativeAuthRunner } from "./flycreative-auth";
import { PortalTaskRunner } from "./task-runner";

it("routes FlyCreative authentication without touching the Alhind browser runner", () => {
  const browser = { start: vi.fn(), resume: vi.fn(), cancel: vi.fn(), close: vi.fn() };
  const auth = { start: vi.fn(), resume: vi.fn(), cancel: vi.fn(), close: vi.fn() };
  const runner = new PortalTaskRunner(browser as unknown as BrowserTaskRunner, auth as unknown as FlyCreativeAuthRunner);
  const task = { status: "confirmed", type: "flight_search", payload: { portal: { id: "flycreative" } } } as TaskEnvelope;
  const callbacks = { running: vi.fn(), waiting: vi.fn(), completed: vi.fn(), failed: vi.fn() };
  runner.start(task, callbacks); runner.resume();
  expect(auth.start).toHaveBeenCalledWith(task, callbacks);
  expect(auth.resume).toHaveBeenCalledOnce();
  expect(browser.start).not.toHaveBeenCalled();
  task.payload = { portal: { id: "alhind" } };
  runner.start(task, callbacks);
  expect(auth.cancel).toHaveBeenCalledOnce();
  expect(browser.start).toHaveBeenCalledWith(task, callbacks);
});
