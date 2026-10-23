import { readFileSync } from "node:fs";
import vm from "node:vm";
import { expect, it, vi } from "vitest";
it("keeps both extension portal runs alive and routes cancellation by UUID", async () => {
  const sent: any[] = [];
  const peer = {
    postMessage: (packet: any) => sent.push(packet),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: vi.fn() },
  };
  const chrome = {
    runtime: {
      id: "test",
      connectNative: () => peer,
      onMessage: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onInstalled: { addListener: vi.fn() },
    },
    tabs: {
      query: async ({ url }: any) =>
        typeof url === "string"
          ? [
              {
                id: 2,
                url: "https://agents.alhind.com/AirSearch/AgentSearch",
                windowId: 1,
              },
            ]
          : [
              {
                id: 1,
                url: "https://www.flycreative.in/wlweb/Account/Dashboard",
                windowId: 1,
              },
            ],
      update: async (id: number, options: any) => ({
        id,
        windowId: 1,
        ...options,
      }),
      get: async (id: number) => ({
        id,
        status: "complete",
        url:
          id === 1
            ? "https://www.flycreative.in/wlweb/Account/Dashboard"
            : "https://agents.alhind.com/AirSearch/AgentSearch",
      }),
    },
    windows: { update: vi.fn() },
    scripting: {
      executeScript: async () => [{ result: { state: "authenticated" } }],
    },
  };
  const context = vm.createContext({
    chrome,
    URL,
    setInterval: vi.fn(),
    clearInterval: vi.fn(),
    setTimeout,
    clearTimeout,
  });
  (context as any).importScripts = (...paths: string[]) => {
    for (const path of paths)
      vm.runInContext(
        readFileSync(`integrations/flycreative/extension/${path}`, "utf8"),
        context,
      );
  };
  vm.runInContext(
    readFileSync("integrations/flycreative/extension/background.js", "utf8"),
    context,
  );
  const handle = vm.runInContext("handle", context);
  await handle({ command: "authenticate", id: "fly" });
  await handle({ command: "alhind_authenticate", id: "alhind" });
  expect(sent).toContainEqual({ id: "fly", status: "authenticated" });
  expect(sent).toContainEqual({ id: "alhind", status: "authenticated" });
  expect(vm.runInContext("run.id", context)).toBe("fly");
  expect(vm.runInContext("alhindRun.id", context)).toBe("alhind");
  await handle({ command: "cancel", id: "alhind" });
  expect(vm.runInContext("alhindRun", context)).toBeUndefined();
  expect(vm.runInContext("run.id", context)).toBe("fly");
  await handle({ command: "cancel", id: "fly" });
  expect(vm.runInContext("run", context)).toBeUndefined();
});
