import type { CommandContext } from '@ainad/contracts';
export type Validation = { ok: true; payload: unknown } | { ok: false; message: string };
export interface TaskHandler { type: string; validate(payload: unknown, context: CommandContext): Validation }
