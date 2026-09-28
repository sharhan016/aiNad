import type { Snapshot } from "@ainad/contracts";

export type AvatarState =
  | "idle"
  | "listening"
  | "processing"
  | "acting"
  | "needs-input"
  | "waiting-for-user"
  | "waiting-for-confirmation"
  | "completed"
  | "error";

export function avatarStateFor(snapshot: Snapshot): AvatarState {
  switch (snapshot.stage) {
    case "recording":
      return "listening";
    case "transcribing":
    case "parsing":
    case "initializing":
      return "processing";
    case "confirmed":
    case "opening_portal":
    case "searching":
      return "acting";
    case "clarification":
      return "needs-input";
    case "waiting_for_user":
      return "waiting-for-user";
    case "awaiting_confirmation":
      return "waiting-for-confirmation";
    case "results":
      return "completed";
    case "error":
      return "error";
    default:
      return "idle";
  }
}
