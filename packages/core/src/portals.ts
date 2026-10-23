import {
  OpenPortalDraftSchema,
  type CommandContext,
  type OpenPortalTask,
  type PortalId,
  type PortalReference,
} from "@ainad/contracts";
import type { TaskHandler } from "./task";

export type PortalDefinition = {
  id: PortalId;
  name: string;
  envKey: "ALHIND_PORTAL_URL" | "FLYCREATIVE_PORTAL_URL";
  aliases: readonly string[];
};

export type ConfiguredPortal = PortalDefinition & { url: URL };

export const PORTALS: readonly PortalDefinition[] = [
  {
    id: "alhind",
    name: "Alhind",
    envKey: "ALHIND_PORTAL_URL",
    aliases: [
      "alhind",
      "al hind",
      "alhind portal",
      "alhil",
      "al hil",
      "alhild",
      "al hild",
      "al-hild",
    ],
  },
  {
    id: "flycreative",
    name: "FlyCreative",
    envKey: "FLYCREATIVE_PORTAL_URL",
    // Observed speech-recognition variants of the same portal name.
    aliases: [
      "flycreative",
      "fly creative",
      "flycreative portal",
      "flight creative",
      "flightcreative",
    ],
  },
] as const;

function key(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ");
}

const aliases = new Map<string, PortalDefinition>();
for (const portal of PORTALS)
  for (const alias of [portal.id, portal.name, ...portal.aliases])
    aliases.set(key(alias), portal);

export function resolvePortalName(value: string): PortalDefinition | null {
  return aliases.get(key(value)) ?? null;
}

export function normalizePortal(
  reference: PortalReference | null,
): PortalReference | null {
  if (!reference) return null;
  const portal = resolvePortalName(reference.spoken);
  if (!portal || portal.id !== reference.id) return null;
  return { id: portal.id, spoken: reference.spoken };
}

export class PortalRegistry {
  private readonly configured = new Map<PortalId, ConfiguredPortal>();

  constructor(environment: Readonly<Record<string, string | undefined>>) {
    for (const definition of PORTALS) {
      const raw = environment[definition.envKey]?.trim();
      if (!raw) continue;
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new Error(`${definition.envKey} must be a valid URL.`);
      }
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error(
          `${definition.envKey} must be an HTTPS URL without credentials.`,
        );
      url.hash = "";
      this.configured.set(definition.id, { ...definition, url });
    }
  }

  get(id: PortalId): ConfiguredPortal {
    const portal = this.configured.get(id);
    if (!portal) {
      const definition = PORTALS.find((item) => item.id === id)!;
      throw new Error(`${definition.envKey} is not configured.`);
    }
    return portal;
  }
}

export const openPortalHandler: TaskHandler = {
  type: "open_portal",
  authorization: () => "automatic",
  validate(payload: unknown, _context: CommandContext) {
    const parsed = OpenPortalDraftSchema.safeParse(payload);
    if (!parsed.success || !parsed.data.portal)
      return { ok: false, message: "Please specify Alhind or FlyCreative." };
    const portal = normalizePortal(parsed.data.portal);
    if (!portal)
      return { ok: false, message: "Please specify Alhind or FlyCreative." };
    const task: OpenPortalTask = { type: "open_portal", portal };
    return { ok: true, payload: task };
  },
};
