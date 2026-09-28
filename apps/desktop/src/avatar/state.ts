import type { Snapshot } from "@ainad/contracts";

export type AvatarState =
  | "idle"
  | "listening"
  | "processing"
  | "acting"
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
    case "awaiting_confirmation":
    case "clarification":
      return "waiting-for-confirmation";
    case "waiting_for_user":
      return "waiting-for-user";
    case "results":
      return "completed";
    case "error":
      return "error";
    default:
      return "idle";
  }
}
