import type { Page } from "playwright";
import {
  FlightSearchTaskSchema,
  OpenPortalTaskSchema,
  type AutomationDriver,
  type TaskEnvelope,
} from "@ainad/contracts";
import {
  normalizePortal,
  PortalRegistry,
  SafeError,
  type ConfiguredPortal,
} from "@ainad/core";
import { AlhindAutomationDriver } from "./alhind";
import { PortalOpenDriver } from "./portal-open";

type AutomationPlan =
  | { kind: "open_portal"; portal: ConfiguredPortal }
  | { kind: "alhind_search"; portal: ConfiguredPortal };

/** Validates configuration and adapter availability before Chromium is launched. */
export function validateAutomationTask(
  task: TaskEnvelope,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): AutomationPlan {
  let registry: PortalRegistry;
  try {
    registry = new PortalRegistry(environment);
  } catch (error) {
    throw new SafeError(
      "portal_config",
      error instanceof Error
        ? error.message
        : "Portal configuration is invalid.",
    );
  }
  const portal = (id: "alhind" | "flycreative") => {
    try {
      return registry.get(id);
    } catch (error) {
      throw new SafeError(
        "portal_config",
        error instanceof Error
          ? error.message
          : "Portal configuration is missing.",
      );
    }
  };
  if (task.type === "open_portal") {
    const payload = OpenPortalTaskSchema.safeParse(task.payload);
    if (!payload.success || !normalizePortal(payload.data.portal))
      throw new SafeError("invalid_task", "The open-portal task is invalid.");
    return { kind: "open_portal", portal: portal(payload.data.portal.id) };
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
    const configured = portal(payload.data.portal.id);
    if (configured.id === "alhind")
      return { kind: "alhind_search", portal: configured };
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

export function createAutomationDriver(
  page: Page,
  task: TaskEnvelope,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): AutomationDriver {
  const plan = validateAutomationTask(task, environment);
  return plan.kind === "open_portal"
    ? new PortalOpenDriver(page, plan.portal)
    : new AlhindAutomationDriver(page, plan.portal);
}
