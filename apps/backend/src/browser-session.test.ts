import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { BrowserSession } from "./browser-session";

let directory: string | undefined;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("launches one persistent context and reuses its page", async () => {
  directory = await mkdtemp(path.join(tmpdir(), "ainad-session-test-"));
  const page = { isClosed: () => false } as Page;
  const context = {
    pages: () => [page],
    newPage: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  } as unknown as BrowserContext;
  const launch = vi.fn().mockResolvedValue(context);
  const session = new BrowserSession(directory, launch, true);
  expect(await session.page()).toBe(page);
  expect(await session.page()).toBe(page);
  expect(launch).toHaveBeenCalledTimes(1);
  expect(launch).toHaveBeenCalledWith(path.resolve(directory), {
    headless: true,
    channel: "chrome",
    viewport: null,
  });
  await session.close();
  expect(context.close).toHaveBeenCalled();
});
