import type { CommandContext } from "@ainad/contracts";

export type Validation =
  { ok: true; payload: unknown } | { ok: false; message: string };
export type TaskAuthorization = "automatic" | "confirmation";

export interface TaskHandler {
  type: string;
  authorization(payload: unknown): TaskAuthorization;
  validate(payload: unknown, context: CommandContext): Validation;
}
