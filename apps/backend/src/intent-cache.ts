import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  IntentResultSchema,
  type CommandContext,
  type IntentParser,
  type IntentResult,
} from "@ainad/contracts";
import { localDate } from "@ainad/core";

type CacheEntry = {
  createdAt: string;
  expiresAt: string;
  result: IntentResult;
};

type CacheFile = {
  version: 1;
  entries: Record<string, CacheEntry>;
};

const READY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OTHER_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;

function normalizeTranscript(value: string) {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/\s+/g, " ");
}

/** Persistent, bounded cache around provider-backed intent parsing only. */
export class CachedIntentParser implements IntentParser {
  private loaded: Promise<CacheFile> | null = null;
  private writeChain = Promise.resolve();

  constructor(
    private readonly fallback: IntentParser,
    private readonly filePath: string | undefined,
    private readonly namespace: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async parse(
    text: string,
    context: CommandContext,
    signal: AbortSignal,
  ): Promise<IntentResult> {
    signal.throwIfAborted();
    if (!this.filePath?.trim())
      return this.fallback.parse(text, context, signal);
    const cache = await this.load();
    const key = this.key(text, context);
    const entry = cache.entries[key];
    if (entry && Date.parse(entry.expiresAt) > this.now().getTime()) {
      const parsed = IntentResultSchema.safeParse(entry.result);
      if (parsed.success) {
        process.stderr.write(
          JSON.stringify({ name: "intent_cache", status: "hit" }) + "\n",
        );
        return structuredClone(parsed.data);
      }
    }
    if (entry) delete cache.entries[key];
    process.stderr.write(
      JSON.stringify({ name: "intent_cache", status: "miss" }) + "\n",
    );
    const result = IntentResultSchema.parse(
      await this.fallback.parse(text, context, signal),
    );
    signal.throwIfAborted();
    const created = this.now();
    const ttl = result.status === "ready" ? READY_TTL_MS : OTHER_TTL_MS;
    cache.entries[key] = {
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + ttl).toISOString(),
      result: structuredClone(result),
    };
    this.trim(cache);
    await this.persist(cache).catch(() => {
      process.stderr.write(
        JSON.stringify({ name: "intent_cache", status: "write_failed" }) + "\n",
      );
    });
    return result;
  }

  private key(text: string, context: CommandContext) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          namespace: this.namespace,
          transcript: normalizeTranscript(text),
          timezone: context.timezone,
          localDate: localDate(context),
          conversation: context.conversation ?? null,
        }),
      )
      .digest("hex");
  }

  private load() {
    this.loaded ??= (async (): Promise<CacheFile> => {
      try {
        const raw = JSON.parse(
          await readFile(this.filePath!, "utf8"),
        ) as CacheFile;
        if (raw.version === 1 && raw.entries && typeof raw.entries === "object")
          return raw;
      } catch {
        // Missing or invalid cache files start empty; provider parsing remains available.
      }
      return { version: 1, entries: {} };
    })();
    return this.loaded;
  }

  private trim(cache: CacheFile) {
    const ordered = Object.entries(cache.entries).sort(
      ([, left], [, right]) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt),
    );
    cache.entries = Object.fromEntries(ordered.slice(0, MAX_ENTRIES));
  }

  private persist(cache: CacheFile) {
    this.writeChain = this.writeChain.then(async () => {
      const target = path.resolve(this.filePath!);
      await mkdir(path.dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(cache), {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(temporary, target);
    });
    return this.writeChain;
  }
}
