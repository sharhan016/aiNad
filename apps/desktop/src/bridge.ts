import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Language, Snapshot } from "@ainad/contracts";
export interface Bridge {
  available: boolean;
  initialize(): Promise<Snapshot>;
  snapshot(): Promise<Snapshot>;
  start(language: Language): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<Snapshot>;
  edit(text: string): Promise<Snapshot>;
  parse(): Promise<Snapshot>;
  confirm(revision: number): Promise<Snapshot>;
  subscribe(
    state: (snapshot: Snapshot) => void,
    error: (message: string) => void,
  ): Promise<() => void>;
}
export const desktop: Bridge = {
  available: isTauri(),
  initialize: () => invoke("initialize"),
  snapshot: () => invoke("snapshot"),
  start: (language) => invoke("start_recording", { language }),
  stop: () => invoke("stop_recording"),
  cancel: () => invoke("cancel"),
  edit: (text) => invoke("edit_transcript", { text }),
  parse: () => invoke("parse_task"),
  confirm: (revision) => invoke("confirm_task", { revision }),
  async subscribe(state, error) {
    const listeners: UnlistenFn[] = [];
    try {
      listeners.push(
        await listen<Snapshot>("ainad-state", (e) => state(e.payload)),
      );
      listeners.push(
        await listen<string>("ainad-host-error", (e) => error(e.payload)),
      );
      return () => listeners.forEach((unlisten) => unlisten());
    } catch (e) {
      listeners.forEach((unlisten) => unlisten());
      throw e;
    }
  },
};
