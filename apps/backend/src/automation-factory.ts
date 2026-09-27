import type { Page } from "playwright";
import {
  FlightSearchTaskSchema,
  OpenPortalTaskSchema,
  type AutomationDriver,
  type TaskEnvelope,
} from "@ainad/contracts";
import { normalizePortal, PortalRegistry, SafeError } from "@ainad/core";
import { AlhindAutomationDriver } from "./alhind";
import { PortalOpenDriver } from "./portal-open";

export function createAutomationDriver(
  page: Page,
  task: TaskEnvelope,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): AutomationDriver {
  const registry = new PortalRegistry(environment);
  if (task.type === "open_portal") {
    const payload = OpenPortalTaskSchema.safeParse(task.payload);
    if (!payload.success || !normalizePortal(payload.data.portal))
      throw new SafeError("invalid_task", "The open-portal task is invalid.");
    return new PortalOpenDriver(page, registry.get(payload.data.portal.id));
  }
  if (task.type === "flight_search") {
    const payload = FlightSearchTaskSchema.safeParse(task.payload);
    if (
      !payload.success ||
      !payload.data.portal ||
      !normalizePortal(payload.data.portal)
    )
      throw new SafeError(
        "portal_required",
        "Choose Alhind or FlyCreative before running the search.",
      );
    const portal = registry.get(payload.data.portal.id);
    if (portal.id === "alhind") return new AlhindAutomationDriver(page, portal);
    throw new SafeError(
      "portal_not_implemented",
      "FlyCreative search automation is the next portal adapter and is not implemented yet.",
    );
  }
  throw new SafeError(
    "unsupported_task",
    "This task does not have a browser adapter.",
  );
}
