import { randomUUID } from "node:crypto";
import type {
  FlightSearchSession,
  FlightSearchTask,
  FlightResultSet,
  PortalId,
  PortalSearchState,
  SearchCriteria,
} from "@ainad/contracts";
import { compareFlightOffers, DEFAULT_PREFERRED_AIRLINES } from "@ainad/core";

export interface SearchSessionStore {
  get(id: string): FlightSearchSession | undefined;
  put(session: FlightSearchSession): void;
}
export class InMemorySearchSessionStore implements SearchSessionStore {
  private sessions = new Map<string, FlightSearchSession>();
  get(id: string) {
    const value = this.sessions.get(id);
    return value && structuredClone(value);
  }
  put(session: FlightSearchSession) {
    this.sessions.set(session.id, structuredClone(session));
    // Bound memory for a long-running desktop process.
    if (this.sessions.size > 20)
      this.sessions.delete(this.sessions.keys().next().value!);
  }
}
const emptyPortal = (): PortalSearchState => ({
  status: "not_started",
  fares: [],
  startedAt: null,
  finishedAt: null,
  observedAt: null,
  error: null,
});
export function searchCriteria(task: FlightSearchTask): SearchCriteria {
  // Both current portal adapters execute one-adult Economy searches.
  return {
    origin: task.origin.canonical.toUpperCase(),
    destination: task.destination.canonical.toUpperCase(),
    departureDate: task.departureDate,
    timezone: task.timezone,
    timePreference: task.timePreference,
    passengers: { adults: 1, children: 0, infants: 0 },
    cabin: "Economy",
  };
}
export class SearchSessions {
  private currentId?: string;
  private active = new Map<
    PortalId,
    { taskId: string; sessionId: string; portal: PortalId }
  >();
  constructor(
    private store: SearchSessionStore = new InMemorySearchSessionStore(),
    private preferred: readonly string[] = DEFAULT_PREFERRED_AIRLINES,
    private now = () => new Date().toISOString(),
  ) {}
  snapshot() {
    return this.currentId ? (this.store.get(this.currentId) ?? null) : null;
  }
  begin(taskId: string, task: FlightSearchTask) {
    const requested = [...new Set(task.portals ?? [task.portal!.id])],
      criteria = searchCriteria(task),
      now = this.now();
    this.cancel();
    let session = this.snapshot();
    if (
      !session ||
      JSON.stringify(session.criteria) !== JSON.stringify(criteria) ||
      requested.some(
        (portal) => session!.portals[portal].status === "completed",
      )
    ) {
      session = {
        id: randomUUID(),
        criteria,
        createdAt: now,
        updatedAt: now,
        portals: { alhind: emptyPortal(), flycreative: emptyPortal() },
        comparison: compareFlightOffers([], this.preferred),
      };
    }
    for (const portal of requested) {
      session.portals[portal] = {
        ...emptyPortal(),
        status: "searching",
        startedAt: now,
      };
      this.active.set(portal, { taskId, sessionId: session.id, portal });
    }
    session.updatedAt = now;
    this.currentId = session.id;
    this.store.put(session);
  }
  update(
    taskId: string,
    status: PortalSearchState["status"],
    result?: FlightResultSet | null,
    error?: string,
    portalId?: PortalId,
  ) {
    const active = portalId
      ? this.active.get(portalId)
      : this.active.size === 1
        ? [...this.active.values()][0]
        : undefined;
    if (!active || active.taskId !== taskId) return;
    const session = this.store.get(active.sessionId);
    if (!session) return;
    const { portal } = active,
      criteria = session.criteria;
    if (
      result &&
      result.results.some(
        (f) =>
          f.portalId !== portal ||
          f.origin !== criteria.origin ||
          f.destination !== criteria.destination ||
          f.departureDate !== criteria.departureDate ||
          JSON.stringify(f.passengers) !==
            JSON.stringify(criteria.passengers) ||
          f.cabin?.toLowerCase() !== criteria.cabin.toLowerCase(),
      )
    ) {
      status = "failed";
      result = null;
      error = "Returned fares do not match this search.";
    }
    const now = this.now(),
      terminal = ["completed", "failed", "cancelled"].includes(status);
    session.portals[portal] = {
      ...session.portals[portal],
      status,
      ...(result
        ? { fares: result.results, observedAt: result.observedAt }
        : {}),
      error: error ?? null,
      finishedAt: terminal ? now : null,
    };
    session.updatedAt = now;
    session.comparison = compareFlightOffers(
      Object.values(session.portals).flatMap((p) => p.fares),
      this.preferred,
    );
    this.store.put(session);
    if (terminal) this.active.delete(portal);
  }
  cancel() {
    for (const active of this.active.values())
      this.update(active.taskId, "cancelled", null, undefined, active.portal);
  }
}
