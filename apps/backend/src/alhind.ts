import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Locator, Page } from "playwright";
import {
  FlightSearchTaskSchema,
  type AutomationDriver,
  type CandidateAction,
  type FlightResult,
  type FlightResultSet,
  type FlightSearchTask,
  type Observation,
  type TaskEnvelope,
} from "@ainad/contracts";
import {
  normalizeFlightOffers,
  SafeError,
  type ConfiguredPortal,
} from "@ainad/core";
import {
  parseAlhindResultCards,
  type AlhindResultCard,
} from "./alhind-result-parser";

const SELECTORS = {
  username: "input[name='email'][placeholder='User Name']:visible",
  password:
    "input#txtPassword[type='password']:visible, input[type='password']:visible",
  otp: "input[autocomplete='one-time-code']:visible, input[name*='otp' i]:visible, input[id*='otp' i]:visible",
  captcha:
    "iframe[src*='recaptcha' i]:visible, .g-recaptcha:visible, [data-sitekey]:visible",
  oneWay: "#oneway:visible",
  origin: "input[placeholder='ORIGIN']:visible",
  destination: "input[placeholder='DESTINATION']:visible",
  departure: "#fromDate:visible",
  adults: "#AdultId:visible",
  children: "#ChildId:visible",
  infants: "#Infant:visible",
  cabin: "#airline_class:visible",
  search:
    "#btnCheckMe:visible, button#btnCheckMe:visible, #goC:visible, button#goC:visible",
  suggestions:
    "ul.ui-autocomplete:visible > li:visible, .ui-autocomplete:visible > li:visible, [role='listbox']:visible [role='option']:visible",
  confirmation:
    "#confirmOk:visible, button#confirmOk:visible, #btnConfirmSearch:visible, button:text-is('Ok'):visible, button:text-is('OK'):visible, .modal:visible button:has-text('OK'), .modal:visible button:has-text('Ok')",
  portalNotice:
    ".modal:visible button:text-is('OK'):visible:not(#confirmOk):not(#btnConfirmSearch), .modal:visible button:text-is('Ok'):visible:not(#confirmOk):not(#btnConfirmSearch)",
  datepicker:
    "#ui-datepicker-div:visible, .ui-datepicker:visible, .datepicker:visible",
  results:
    "[data-flight-result]:visible, [data-flight-row-index]:visible, .flight-list-item:visible, .search-result:visible, [data-flight-number]:visible",
  resultReady:
    "[data-flight-result]:visible, button:text-is('BOOK'):visible, a:text-is('BOOK'):visible, :text-is('Flight Details'):visible",
} as const;

type PrivateAction = {
  observationId: string;
  run: (signal: AbortSignal) => Promise<void>;
  verified: () => Promise<boolean>;
};

type AlhindFacts = {
  state:
    | "external"
    | "login"
    | "otp"
    | "captcha"
    | "notice"
    | "search"
    | "confirmation"
    | "results"
    | "unsupported";
  portalId: "alhind";
  url: string;
  blockers: string[];
  oneWayActive: boolean;
  fields: null | {
    origin: string;
    destination: string;
    departureDate: string;
    adults: string;
    children: string;
    infants: string;
    cabin: string;
  };
  results: FlightResult[];
  resultExtractionFailed: boolean;
};

export class AlhindAutomationDriver implements AutomationDriver {
  private latestObservationId: string | null = null;
  private actions = new Map<string, PrivateAction>();
  private executions = new Map<string, PrivateAction>();
  private resultExtractionFailed = false;
  private diagnosticWrittenForUrl = "";

  constructor(
    private readonly page: Page,
    private readonly portal: ConfiguredPortal,
    private readonly now: () => Date = () => new Date(),
    private readonly diagnosticsDir = process.env.AINAD_BROWSER_DIAGNOSTICS_DIR,
  ) {
    if (portal.id !== "alhind")
      throw new Error(
        "Alhind driver requires the Alhind portal configuration.",
      );
  }

  async observe(signal: AbortSignal): Promise<Observation> {
    signal.throwIfAborted();
    const onPortal = this.isPortalUrl(this.page.url());
    if (!onPortal) this.resultExtractionFailed = false;
    const login =
      onPortal &&
      (new URL(this.page.url()).pathname
        .toLowerCase()
        .includes("/account/login") ||
        (await this.page.locator(SELECTORS.username).count()) > 0 ||
        (await this.page.locator(SELECTORS.password).count()) > 0);
    const otp =
      onPortal && (await this.page.locator(SELECTORS.otp).count()) > 0;
    const captcha =
      onPortal && (await this.page.locator(SELECTORS.captcha).count()) > 0;
    const portalNotice =
      onPortal && (await this.page.locator(SELECTORS.portalNotice).count()) > 0;
    const form =
      onPortal && (await this.page.locator(SELECTORS.origin).count()) > 0;
    const confirmation =
      onPortal && (await this.page.locator(SELECTORS.confirmation).count()) > 0;
    const results = onPortal ? await this.readResults() : [];
    const resultPage =
      onPortal &&
      (results.length > 0 ||
        new URL(this.page.url()).pathname
          .toLowerCase()
          .includes("/searchresult/"));
    const state: AlhindFacts["state"] = !onPortal
      ? "external"
      : otp
        ? "otp"
        : captcha
          ? "captcha"
          : login
            ? "login"
            : portalNotice
              ? "notice"
              : confirmation
                ? "confirmation"
                : resultPage
                  ? "results"
                  : form
                    ? "search"
                    : "unsupported";
    const oneWay = this.page.locator(SELECTORS.oneWay).first();
    const oneWayActive =
      (await oneWay.count()) === 0 ||
      (await oneWay.getAttribute("class"))?.split(/\s+/).includes("active") ===
        true ||
      (await oneWay.getAttribute("aria-selected")) === "true";
    const fields = form
      ? {
          origin: await this.value(SELECTORS.origin),
          destination: await this.value(SELECTORS.destination),
          departureDate: await this.value(SELECTORS.departure),
          adults: await this.value(SELECTORS.adults),
          children: await this.value(SELECTORS.children),
          infants: await this.value(SELECTORS.infants),
          cabin: await this.selectedText(SELECTORS.cabin),
        }
      : null;
    const blockers =
      state === "otp"
        ? ["otp"]
        : state === "captcha"
          ? ["captcha"]
          : state === "login"
            ? ["authentication", "password"]
            : [];
    signal.throwIfAborted();
    const facts: AlhindFacts = {
      state,
      portalId: "alhind",
      url: this.safeUrl(),
      blockers,
      oneWayActive,
      fields,
      results,
      resultExtractionFailed: this.resultExtractionFailed,
    };
    const observation: Observation = {
      id: randomUUID(),
      capturedAt: this.now().toISOString(),
      facts,
    };
    this.latestObservationId = observation.id;
    this.actions.clear();
    return observation;
  }

  async candidates(
    task: TaskEnvelope,
    observation: Observation,
  ): Promise<readonly CandidateAction[]> {
    if (observation.id !== this.latestObservationId)
      throw new SafeError("stale_observation", "Alhind observation is stale.");
    const parsed = FlightSearchTaskSchema.safeParse(task.payload);
    if (
      task.type !== "flight_search" ||
      !parsed.success ||
      parsed.data.portal?.id !== "alhind"
    )
      return [];
    const facts = observation.facts as unknown as AlhindFacts;
    this.actions.clear();
    if (facts.state === "external")
      return this.single(
        observation,
        "open-alhind",
        "Open the configured Alhind portal.",
        "read",
        async () => {
          await this.page.goto(this.portal.url.href, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
        },
        async () => this.isPortalUrl(this.page.url()),
      );
    if (facts.state === "notice")
      return this.single(
        observation,
        "dismiss-alhind-notice",
        "Dismiss Alhind's routine informational Notes dialog and continue the prepared fare search.",
        "read",
        () => this.dismissPortalNotice(),
        async () => (await this.classifyAfterAction()) !== "notice",
      );
    if (facts.blockers.length || facts.state === "results") return [];
    if (facts.state === "unsupported")
      return this.single(
        observation,
        "open-alhind-search",
        "Open Alhind’s flight-search page from the authenticated portal.",
        "read",
        async () => {
          await this.page.goto(this.searchPageUrl(), {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
        },
        async () =>
          new URL(this.page.url()).pathname
            .toLowerCase()
            .includes("/airsearch/agentsearch"),
      );
    if (facts.state === "confirmation")
      return this.single(
        observation,
        "accept-search-confirmation",
        "Accept Alhind's confirmation for this read-only fare search.",
        "read",
        () => this.acceptSearchInterruption(SELECTORS.confirmation),
        async () => (await this.classifyAfterAction()) === "results",
      );
    if (!facts.fields) return [];
    const request = parsed.data;
    if (!facts.oneWayActive)
      return this.single(
        observation,
        "select-one-way",
        "Select Alhind's one-way flight-search tab.",
        "reversible",
        () =>
          this.page.locator(SELECTORS.oneWay).first().click({ timeout: 5000 }),
        async () => {
          const tab = this.page.locator(SELECTORS.oneWay).first();
          return (
            (await tab.getAttribute("class"))
              ?.split(/\s+/)
              .includes("active") === true ||
            (await tab.getAttribute("aria-selected")) === "true"
          );
        },
      );
    if (!this.hasAirport(facts.fields.origin, request.origin.canonical))
      return this.airportCandidate(
        observation,
        "origin",
        SELECTORS.origin,
        request.origin.canonical,
      );
    if (
      !this.hasAirport(facts.fields.destination, request.destination.canonical)
    )
      return this.airportCandidate(
        observation,
        "destination",
        SELECTORS.destination,
        request.destination.canonical,
      );
    const displayDate = this.displayDate(request.departureDate);
    if (!this.hasDate(facts.fields.departureDate, request.departureDate))
      return this.single(
        observation,
        "set-departure-date",
        `Select ${request.departureDate} as the Alhind departure date.`,
        "reversible",
        () => this.setDate(request.departureDate),
        async () =>
          this.hasDate(
            await this.value(SELECTORS.departure),
            request.departureDate,
          ),
      );
    for (const [field, selector, wanted] of [
      ["adults", SELECTORS.adults, "1"],
      ["children", SELECTORS.children, "0"],
      ["infants", SELECTORS.infants, "0"],
    ] as const) {
      if (facts.fields[field] !== wanted)
        return this.single(
          observation,
          `set-${field}`,
          `Set ${field} to ${wanted}.`,
          "reversible",
          async () => {
            await this.page.locator(selector).first().selectOption(wanted);
          },
          async () => (await this.value(selector)) === wanted,
        );
    }
    if (facts.fields.cabin.toLocaleLowerCase("en") !== "economy")
      return this.single(
        observation,
        "set-cabin",
        "Set the cabin to Economy.",
        "reversible",
        () => this.selectByLabel(SELECTORS.cabin, "economy"),
        async () =>
          (await this.selectedText(SELECTORS.cabin)).toLocaleLowerCase("en") ===
          "economy",
      );
    return this.single(
      observation,
      "submit-alhind-search",
      `Submit the read-only Alhind fare search from ${request.origin.canonical} to ${request.destination.canonical} on ${displayDate}.`,
      "read",
      () => this.submitSearch(),
      async () => (await this.classifyAfterAction()) === "results",
    );
  }

  async execute(
    candidateId: string,
    observationId: string,
    signal: AbortSignal,
  ): Promise<{ executionId: string }> {
    signal.throwIfAborted();
    if (observationId !== this.latestObservationId)
      throw new SafeError(
        "stale_observation",
        "Alhind page changed before execution.",
      );
    const action = this.actions.get(candidateId);
    if (!action || action.observationId !== observationId)
      throw new SafeError(
        "unknown_candidate",
        "Alhind action is stale or unknown.",
      );
    try {
      await action.run(signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof SafeError) throw error;
      throw new SafeError(
        "portal_action_failed",
        `Alhind could not complete ${candidateId}. Review the open page and retry.`,
      );
    }
    signal.throwIfAborted();
    const executionId = randomUUID();
    this.executions.set(executionId, action);
    this.actions.clear();
    this.latestObservationId = null;
    return { executionId };
  }

  async verify(
    executionId: string,
    signal: AbortSignal,
  ): Promise<{ satisfied: boolean; observation: Observation }> {
    const action = this.executions.get(executionId);
    if (!action)
      throw new SafeError("unknown_execution", "Alhind execution is unknown.");
    this.executions.delete(executionId);
    const satisfied = await action.verified();
    return { satisfied, observation: await this.observe(signal) };
  }

  extractResultSet(
    observation: Observation,
    task: FlightSearchTask,
  ): FlightResultSet {
    const facts = observation.facts as unknown as AlhindFacts;
    const observedAt = observation.capturedAt;
    return {
      results: normalizeFlightOffers(facts.results, task, {
        portalId: "alhind",
        sourceUrl: facts.url,
        observedAt,
      }),
      sourceUrl: facts.url,
      observedAt,
    };
  }

  private single(
    observation: Observation,
    id: string,
    description: string,
    consequence: CandidateAction["consequence"],
    run: () => Promise<void>,
    verified: () => Promise<boolean>,
  ): CandidateAction[] {
    this.actions.set(id, {
      observationId: observation.id,
      run: async (signal) => {
        signal.throwIfAborted();
        await run();
      },
      verified,
    });
    return [{ id, observationId: observation.id, description, consequence }];
  }

  private airportCandidate(
    observation: Observation,
    kind: "origin" | "destination",
    selector: string,
    iata: string,
  ): CandidateAction[] {
    return this.single(
      observation,
      `select-${kind}`,
      `Select ${iata} from Alhind's ${kind} airport suggestions.`,
      "reversible",
      () => this.selectAirport(selector, iata),
      async () => this.hasAirport(await this.value(selector), iata),
    );
  }

  private async selectAirport(selector: string, iata: string): Promise<void> {
    const field = this.page.locator(selector).first();
    await field.click();
    await field.press("ControlOrMeta+A");
    await field.press("Backspace");
    await field.pressSequentially(iata);
    if (await this.waitForCommittedAirport(field, iata, 1500)) return;

    const exactOption = this.page
      .locator(SELECTORS.suggestions)
      .filter({ hasText: new RegExp(`(^|\\W)${iata}(\\W|$)`, "i") })
      .first();
    if ((await exactOption.count()) > 0 && (await exactOption.isVisible())) {
      await exactOption.click();
      if (await this.waitForCommittedAirport(field, iata, 1500)) return;
    }

    // Alhind commonly leaves its deterministic first autocomplete match
    // highlighted. Enter commits that match even after the suggestion list has
    // already disappeared from the DOM.
    await field.press("Enter");
    if (await this.waitForCommittedAirport(field, iata, 10000)) return;

    throw new SafeError(
      "portal_airport_selection_failed",
      `Alhind did not accept ${iata} in the airport field. Review the open page and retry.`,
    );
  }

  private async waitForCommittedAirport(
    field: Locator,
    iata: string,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.hasAirport(await field.inputValue(), iata)) return true;
      await this.page.waitForTimeout(100);
    }
    return this.hasAirport(await field.inputValue(), iata);
  }

  private searchPageUrl(): string {
    return new URL("/AirSearch/AgentSearch", this.portal.url).href;
  }

  private async setDate(isoDate: string): Promise<void> {
    const field = this.page.locator(SELECTORS.departure).first();
    await field.click();
    const popup = this.page.locator(SELECTORS.datepicker).first();
    const visible = await popup
      .waitFor({ state: "visible", timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    if (visible && (await this.selectCalendarDate(popup, isoDate))) return;

    // Alhind's production date input is readonly on some deployments. Use the
    // portal's own jQuery datepicker when present, then dispatch the same input
    // events as a user selection. This is fixed adapter logic and receives only
    // the validated ISO date from the task.
    await this.page.evaluate(
      ([displayDate, validatedIsoDate]) => {
        const windowWithJQuery = window as Window & {
          jQuery?: {
            (element: Element): {
              datepicker?: (method: string, value: Date) => void;
              val?: () => string;
            };
          };
        };
        const input = document.querySelector<HTMLInputElement>("#fromDate");
        if (!input) return;
        const jqueryField = windowWithJQuery.jQuery?.(input);
        if (jqueryField?.datepicker) {
          const [year, month, day] = validatedIsoDate.split("-").map(Number);
          jqueryField.datepicker("setDate", new Date(year, month - 1, day));
        }
        input.removeAttribute("readonly");
        input.value = displayDate;
        for (const name of ["input", "change", "blur"])
          input.dispatchEvent(new Event(name, { bubbles: true }));
        const hidden = document.querySelector<HTMLInputElement>("#dep_date");
        if (hidden && hidden !== input) {
          hidden.value = displayDate;
          hidden.dispatchEvent(new Event("change", { bubbles: true }));
        }
      },
      [this.displayDate(isoDate), isoDate] as const,
    );
    await this.page.locator("body").click({ position: { x: 10, y: 10 } });
  }

  private async selectCalendarDate(
    popup: Locator,
    isoDate: string,
  ): Promise<boolean> {
    const target = new Date(`${isoDate}T12:00:00Z`);
    const monthNames = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    const month = popup.locator("select.ui-datepicker-month").first();
    const year = popup.locator("select.ui-datepicker-year").first();
    if ((await month.count()) > 0 && (await year.count()) > 0) {
      await year.selectOption(String(target.getUTCFullYear())).catch(() => {});
      await month
        .selectOption(String(target.getUTCMonth()))
        .catch(() =>
          month.selectOption({ label: monthNames[target.getUTCMonth()] }),
        )
        .catch(() => {});
    } else {
      const title = popup
        .locator(".ui-datepicker-title, .ui-datepicker-header")
        .first();
      for (let attempts = 0; attempts < 24; attempts++) {
        if ((await title.count()) === 0 || !(await title.isVisible())) break;
        const text = (await title.innerText()).toLocaleLowerCase("en");
        if (
          text.includes(monthNames[target.getUTCMonth()]) &&
          text.includes(String(target.getUTCFullYear()))
        )
          break;
        const next = popup
          .locator(".ui-datepicker-next, a.ui-datepicker-next, .next")
          .first();
        if ((await next.count()) === 0 || !(await next.isVisible())) break;
        await next.click();
        await this.page.waitForTimeout(150);
      }
    }
    const day = popup
      .locator(
        "table.ui-datepicker-calendar td:not(.ui-datepicker-other-month):not(.ui-datepicker-unselectable) a.ui-state-default, table.ui-datepicker-calendar td:not(.ui-datepicker-other-month):not(.ui-datepicker-unselectable) a, a.ui-state-default",
      )
      .filter({ hasText: new RegExp(`^${target.getUTCDate()}$`) })
      .first();
    if ((await day.count()) === 0 || !(await day.isVisible())) return false;
    await day.click({ timeout: 5000 });
    await popup.waitFor({ state: "hidden", timeout: 2000 }).catch(() => {});
    return true;
  }

  private async selectByLabel(selector: string, label: string): Promise<void> {
    const select = this.page.locator(selector).first();
    const options = await select.locator("option").allTextContents();
    const match = options.find(
      (option) => option.trim().toLocaleLowerCase("en") === label,
    );
    if (!match)
      throw new SafeError("portal_option", `Alhind does not offer ${label}.`);
    await select.selectOption({ label: match.trim() });
  }

  private async classifyAfterAction(): Promise<
    "notice" | "confirmation" | "results" | "other"
  > {
    if ((await this.page.locator(SELECTORS.portalNotice).count()) > 0)
      return "notice";
    if ((await this.page.locator(SELECTORS.confirmation).count()) > 0)
      return "confirmation";
    if (
      (await this.page.locator(SELECTORS.results).count()) > 0 ||
      this.page.url().toLocaleLowerCase("en").includes("/searchresult/")
    )
      return "results";
    return "other";
  }

  private async acceptSearchInterruption(selector: string): Promise<void> {
    await this.page.locator(selector).first().click({ timeout: 5000 });
    await this.waitForResults();
  }

  private async dismissPortalNotice(): Promise<void> {
    const notice = this.page.locator(SELECTORS.portalNotice).first();
    await notice.click({ timeout: 5000 });
    await notice.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  }

  private async submitSearch(): Promise<void> {
    this.page.once("dialog", async (dialog) => dialog.accept());
    await this.page.locator(SELECTORS.search).first().click({ timeout: 5000 });

    // Match the working Alhind POC: the optional OK dialog can be visible
    // immediately or appear shortly after submission, and may only appear once
    // per browser session.
    const confirm = this.page.locator(SELECTORS.confirmation).first();
    try {
      if (await confirm.isVisible()) await confirm.click();
      else if (
        !this.page.url().toLocaleLowerCase("en").includes("/searchresult/")
      ) {
        await confirm.waitFor({ state: "visible", timeout: 1500 });
        await confirm.click();
      }
    } catch {
      // The portal may already be navigating to results.
    }
    await this.waitForResults();
  }

  private async waitForResults(): Promise<void> {
    await this.page
      .waitForURL("**/SearchResult/**", { timeout: 90000 })
      .catch(() => {});
    await this.page
      .locator(SELECTORS.resultReady)
      .first()
      .waitFor({ state: "visible", timeout: 90000 });
  }

  private async readResults(): Promise<FlightResult[]> {
    const rows = await this.resultRows();
    const cards: AlhindResultCard[] = [];
    for (const row of rows.slice(0, 100))
      cards.push(await this.snapshotRow(row));
    const evidence = await this.discoverResultEvidence();
    cards.push(...evidence.cards);
    const results = parseAlhindResultCards(cards);
    const onResultPage = this.page
      .url()
      .toLocaleLowerCase("en")
      .includes("/searchresult/");
    this.resultExtractionFailed =
      onResultPage && results.length === 0 && !evidence.explicitEmpty;
    if (
      this.resultExtractionFailed &&
      this.diagnosticsDir &&
      this.diagnosticWrittenForUrl !== this.page.url()
    ) {
      this.diagnosticWrittenForUrl = this.page.url();
      await this.writeResultDiagnostic({
        version: 1,
        observedAt: this.now().toISOString(),
        page: this.safeDiagnosticUrl(this.page.url()),
        cards,
        frames: evidence.frames,
      });
    }
    return results;
  }

  private async snapshotRow(row: Locator): Promise<AlhindResultCard> {
    return row.evaluate((element) => {
      const pseudo = [element, ...Array.from(element.querySelectorAll("*"))]
        .slice(0, 250)
        .flatMap((item) =>
          ["::before", "::after"].map(
            (kind) => getComputedStyle(item, kind).content,
          ),
        )
        .filter((value) => value && value !== "none" && value !== "normal")
        .join(" ")
        .slice(0, 500);
      return {
        text: ((element as HTMLElement).innerText || "").slice(0, 4000),
        pseudoText: pseudo,
        attributes: {
          airline: element.getAttribute("data-airline"),
          flightNumber: element.getAttribute("data-flight-number"),
          departure: element.getAttribute("data-departure"),
          arrival: element.getAttribute("data-arrival"),
          price: element.getAttribute("data-price"),
          currency: element.getAttribute("data-currency"),
        },
      };
    });
  }

  private async discoverResultEvidence() {
    const cards: AlhindResultCard[] = [];
    const frames: unknown[] = [];
    let explicitEmpty = false;
    for (const frame of this.page.frames()) {
      const evidence = await frame
        .evaluate(() => {
          const clean = (value: string) =>
            value
              .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[email]")
              .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "[identifier]")
              .replace(/\s+/g, " ")
              .trim();
          const pseudoText = (root: Element) =>
            [root, ...Array.from(root.querySelectorAll("*"))]
              .slice(0, 250)
              .flatMap((item) =>
                ["::before", "::after"].map(
                  (kind) => getComputedStyle(item, kind).content,
                ),
              )
              .filter(
                (value) => value && value !== "none" && value !== "normal",
              )
              .join(" ")
              .slice(0, 500);
          const controls = Array.from(
            document.querySelectorAll<HTMLElement>("button, a, input"),
          ).filter((element) => {
            const label = clean(
              element.innerText || (element as HTMLInputElement).value || "",
            ).toUpperCase();
            return (
              element.offsetParent !== null &&
              (label === "BOOK" || label === "FLIGHT DETAILS")
            );
          });
          const resultCards: AlhindResultCard[] = [];
          const traces: unknown[] = [];
          for (const control of controls.slice(0, 100)) {
            const ancestors: unknown[] = [];
            let candidate = control.parentElement;
            for (let depth = 0; candidate && depth < 12; depth++) {
              if (candidate.tagName === "BODY") break;
              const text = clean(candidate.innerText || "");
              const pseudo = pseudoText(candidate);
              ancestors.push({
                depth,
                tag: candidate.tagName,
                id: candidate.id || null,
                classes:
                  typeof candidate.className === "string"
                    ? candidate.className.slice(0, 300)
                    : null,
                text: text.slice(0, 1000),
                pseudoText: pseudo,
              });
              const hasFlight = /\b[A-Z0-9]{2,3}[-\s]?\d{1,4}\b/.test(text);
              const hasTimes =
                [...text.matchAll(/\b\d{1,2}:\d{2}\b/g)].length >= 2;
              const hasFare =
                /(?:₹|INR|)\s*[\d,]+(?:\.\d{1,2})?/i.test(
                  `${text} ${pseudo}`,
                ) || /\b[\d,]{4,9}\.\d{2}\b/.test(text);
              if (hasFlight && hasTimes && hasFare) {
                resultCards.push({
                  text: text.slice(0, 4000),
                  pseudoText: pseudo,
                  attributes: {
                    airline: candidate.getAttribute("data-airline"),
                    flightNumber: candidate.getAttribute("data-flight-number"),
                    departure: candidate.getAttribute("data-departure"),
                    arrival: candidate.getAttribute("data-arrival"),
                    price: candidate.getAttribute("data-price"),
                    currency: candidate.getAttribute("data-currency"),
                  },
                });
                break;
              }
              candidate = candidate.parentElement;
            }
            traces.push({
              control: clean(
                control.innerText || (control as HTMLInputElement).value || "",
              ).slice(0, 100),
              ancestors,
            });
          }
          const bodyText = clean(document.body?.innerText || "");
          return {
            controlCount: controls.length,
            explicitEmpty:
              /\b(no flights?|no results?|no fares?|flight not found)\b/i.test(
                bodyText,
              ),
            cards: resultCards,
            traces,
          };
        })
        .catch(() => null);
      if (!evidence) continue;
      cards.push(...evidence.cards);
      explicitEmpty ||= evidence.explicitEmpty;
      frames.push({
        url: this.safeDiagnosticUrl(frame.url()),
        controlCount: evidence.controlCount,
        traces: evidence.traces,
      });
    }
    return { cards, frames, explicitEmpty };
  }

  private async writeResultDiagnostic(diagnostic: unknown) {
    try {
      const directory = path.resolve(this.diagnosticsDir!);
      await mkdir(directory, { recursive: true });
      const body = JSON.stringify(diagnostic, null, 2) + "\n";
      await writeFile(
        path.join(directory, "alhind-results-latest.json"),
        body,
        {
          encoding: "utf8",
          mode: 0o600,
        },
      );
      process.stderr.write(
        JSON.stringify({
          name: "alhind_result_diagnostic",
          status: "written",
        }) + "\n",
      );
    } catch {
      process.stderr.write(
        JSON.stringify({ name: "alhind_result_diagnostic", status: "failed" }) +
          "\n",
      );
    }
  }

  private safeDiagnosticUrl(raw: string) {
    try {
      const url = new URL(raw);
      return `${url.origin}${url.pathname.replace(
        /[0-9a-f]{8}-[0-9a-f-]{27,}/gi,
        "[identifier]",
      )}`;
    } catch {
      return "unavailable";
    }
  }

  private async resultRows(): Promise<Locator[]> {
    const rowSelectors = await this.page.evaluate(() => {
      const controls = Array.from(
        document.querySelectorAll<HTMLElement>("button, a, input"),
      ).filter(
        (element) =>
          (element.innerText || (element as HTMLInputElement).value || "")
            .trim()
            .toUpperCase() === "BOOK" && element.offsetParent !== null,
      );
      const selectors: string[] = [];
      controls.slice(0, 100).forEach((control) => {
        let candidate = control.parentElement;
        while (candidate && candidate.tagName !== "BODY") {
          const text = (candidate.innerText || "").replace(/\s+/g, " ");
          const pseudo = [
            candidate,
            ...Array.from(candidate.querySelectorAll("*")),
          ]
            .slice(0, 250)
            .flatMap((item) =>
              ["::before", "::after"].map(
                (kind) => getComputedStyle(item, kind).content,
              ),
            )
            .filter((value) => value && value !== "none" && value !== "normal")
            .join(" ");
          if (
            (/(?:₹|INR|)\s*[\d,]+(?:\.\d{1,2})?/i.test(`${text} ${pseudo}`) ||
              /\b[\d,]{4,9}\.\d{2}\b/.test(text)) &&
            /\b[A-Z0-9]{2,3}[-\s]?\d{1,4}\b/.test(text) &&
            [...text.matchAll(/\b\d{1,2}:\d{2}\b/g)].length >= 2
          ) {
            const existing = candidate.getAttribute("data-ainad-flight-row");
            const marker = existing ?? `ainad-${selectors.length}`;
            if (!existing)
              candidate.setAttribute("data-ainad-flight-row", marker);
            const selector = `[data-ainad-flight-row="${marker}"]`;
            if (!selectors.includes(selector)) selectors.push(selector);
            break;
          }
          candidate = candidate.parentElement;
        }
      });
      return [...new Set(selectors)];
    });
    if (rowSelectors.length > 0)
      return rowSelectors.map((selector) =>
        this.page.locator(selector).first(),
      );

    const structured = this.page.locator(SELECTORS.results);
    const structuredCount = Math.min(await structured.count(), 100);
    if (structuredCount > 0)
      return Array.from({ length: structuredCount }, (_, index) =>
        structured.nth(index),
      );

    const details = this.page.locator(":text-is('Flight Details'):visible");
    const rows: Locator[] = [];
    const detailCount = Math.min(await details.count(), 100);
    for (let index = 0; index < detailCount; index++) {
      let ancestor = details.nth(index).locator("xpath=..");
      for (let depth = 0; depth < 12; depth++) {
        const text = (await ancestor.innerText()).replace(/\s+/g, " ").trim();
        if (
          /(?:₹|INR|)\s*[\d,]+(?:\.\d{1,2})?/i.test(text) &&
          /\b[A-Z0-9]{2,3}[-\s]?\d{1,4}\b/.test(text) &&
          [...text.matchAll(/\b\d{1,2}:\d{2}\b/g)].length >= 2
        ) {
          rows.push(ancestor);
          break;
        }
        ancestor = ancestor.locator("xpath=..");
      }
    }
    return rows;
  }

  private hasAirport(value: string, iata: string): boolean {
    return (
      new RegExp(`(^|\\W)${iata}(\\W|$)`, "i").test(value) &&
      value.trim().toUpperCase() !== iata
    );
  }

  private hasDate(value: string, isoDate: string): boolean {
    return value.includes(isoDate) || value.includes(this.displayDate(isoDate));
  }

  private displayDate(isoDate: string): string {
    const [year, month, day] = isoDate.split("-");
    return `${day}/${month}/${year}`;
  }

  private async value(selector: string): Promise<string> {
    const locator = this.page.locator(selector).first();
    return (await locator.count()) > 0 ? locator.inputValue() : "";
  }

  private async selectedText(selector: string): Promise<string> {
    const locator = this.page.locator(selector).first();
    if ((await locator.count()) === 0) return "";
    return (
      (await locator.locator("option:checked").textContent())?.trim() ?? ""
    );
  }

  private isPortalUrl(value: string): boolean {
    try {
      return new URL(value).origin === this.portal.url.origin;
    } catch {
      return false;
    }
  }

  private safeUrl(): string {
    try {
      const url = new URL(this.page.url());
      return `${url.origin}${url.pathname}`.slice(0, 500);
    } catch {
      return "about:blank";
    }
  }
}
