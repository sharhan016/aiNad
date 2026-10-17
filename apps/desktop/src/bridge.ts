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
  provideOtp(taskId: string, code: string, submit: boolean): Promise<Snapshot>;
  resumeAutomation(): Promise<Snapshot>;
  enterCompanionMode(): Promise<void>;
  restoreFullMode(): Promise<void>;
  startAvatarDrag(): Promise<void>;
  setAvatarFeedbackVisible(visible: boolean): Promise<void>;
  subscribe(
    state: (snapshot: Snapshot) => void,
    error: (message: string) => void,
    pushToTalk?: (state: "pressed" | "released") => void,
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
  provideOtp: (taskId, code, submit) => invoke("provide_otp", { taskId, code, submit }),
  resumeAutomation: () => invoke("resume_automation"),
  enterCompanionMode: () => invoke("enter_companion_mode"),
  restoreFullMode: () => invoke("restore_full_mode"),
  startAvatarDrag: () => invoke("start_avatar_drag"),
  setAvatarFeedbackVisible: (visible) =>
    invoke("set_avatar_feedback_visible", { visible }),
  async subscribe(state, error, pushToTalk) {
    const listeners: UnlistenFn[] = [];
    try {
      listeners.push(
        await listen<Snapshot>("ainad-state", (e) => state(e.payload)),
      );
      listeners.push(
        await listen<string>("ainad-host-error", (e) => error(e.payload)),
      );
      if (pushToTalk)
        listeners.push(
          await listen<"pressed" | "released">("ainad-push-to-talk", (e) =>
            pushToTalk(e.payload),
          ),
        );
      return () => listeners.forEach((unlisten) => unlisten());
    } catch (e) {
      listeners.forEach((unlisten) => unlisten());
      throw e;
    }
  },
};
