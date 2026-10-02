import type { ConversationContext, RememberedFlight } from "@ainad/contracts";

export interface ConversationMemory {
  context(at: Date): ConversationContext;
  remember(flight: RememberedFlight): void;
  clear(): void;
}

export class InMemoryConversationMemory implements ConversationMemory {
  private lastFlight: RememberedFlight | null = null;
  private pendingFlight: RememberedFlight | null = null;

  constructor(private readonly ttlMs = 30 * 60 * 1000) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0)
      throw new Error("Conversation memory TTL must be positive.");
  }

  context(at: Date): ConversationContext {
    this.lastFlight = this.fresh(this.lastFlight, at);
    this.pendingFlight = this.fresh(this.pendingFlight, at);
    return structuredClone({
      lastFlight: this.lastFlight,
      pendingFlight: this.pendingFlight,
    });
  }

  remember(flight: RememberedFlight) {
    const remembered = structuredClone(flight);
    if (remembered.state === "validated") {
      this.lastFlight = remembered;
      this.pendingFlight = null;
    } else {
      this.pendingFlight = remembered;
    }
  }

  clear() {
    this.lastFlight = null;
    this.pendingFlight = null;
  }

  private fresh(value: RememberedFlight | null, at: Date) {
    if (!value) return null;
    const age = at.getTime() - Date.parse(value.updatedAt);
    return age >= 0 && age <= this.ttlMs ? value : null;
  }
}
