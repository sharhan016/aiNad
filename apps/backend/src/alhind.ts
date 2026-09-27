import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright";
import {
  FlightResultSchema,
  FlightSearchTaskSchema,
  type AutomationDriver,
  type CandidateAction,
  type FlightResult,
  type FlightResultSet,
  type Observation,
  type TaskEnvelope,
} from "@ainad/contracts";
import { SafeError, type ConfiguredPortal } from "@ainad/core";

const SELECTORS = {
  username: "input[name='email'][placeholder='User Name']:visible",
  password:
    "input#txtPassword[type='password']:visible, input[type='password']:visible",
  otp: "input[autocomplete='one-time-code']:visible, input[name*='otp' i]:visible, input[id*='otp' i]:visible",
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
    "#confirmOk:visible, button#confirmOk:visible, #btnConfirmSearch:visible, button:text-is('OK'):visible, button:text-is('Ok'):visible",
  results:
    "[data-flight-result]:visible, [data-flight-row-index]:visible, .flight-list-item:visible, .flight-details:visible, .search-result:visible, [data-flight-number]:visible",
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
};

export class AlhindAutomationDriver implements AutomationDriver {
  private latestObservationId: string | null = null;
  private actions = new Map<string, PrivateAction>();
  private executions = new Map<string, PrivateAction>();

  constructor(
    private readonly page: Page,
    private readonly portal: ConfiguredPortal,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (portal.id !== "alhind")
      throw new Error(
        "Alhind driver requires the Alhind portal configuration.",
      );
  }

  async observe(signal: AbortSignal): Promise<Observation> {
    signal.throwIfAborted();
    const onPortal = this.isPortalUrl(this.page.url());
    const login =
      onPortal &&
      (new URL(this.page.url()).pathname
        .toLowerCase()
        .includes("/account/login") ||
        (await this.page.locator(SELECTORS.username).count()) > 0 ||
        (await this.page.locator(SELECTORS.password).count()) > 0);
    const otp =
      onPortal && (await this.page.locator(SELECTORS.otp).count()) > 0;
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
        : login
          ? "login"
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
    if (
      facts.blockers.length ||
      facts.state === "unsupported" ||
      facts.state === "results"
    )
      return [];
    if (facts.state === "confirmation")
      return this.single(
        observation,
        "accept-search-confirmation",
        "Accept Alhind's confirmation for this read-only fare search.",
        "read",
        () =>
          this.page
            .locator(SELECTORS.confirmation)
            .first()
            .click({ timeout: 5000 }),
        async () =>
          (await this.page.locator(SELECTORS.confirmation).count()) === 0,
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
      async () => {
        this.page.once("dialog", async (dialog) => {
          if (dialog.type() === "confirm") await dialog.accept();
          else await dialog.dismiss();
        });
        await this.page
          .locator(SELECTORS.search)
          .first()
          .click({ timeout: 5000 });
      },
      async () => {
        const current = await this.classifyAfterAction();
        return current === "confirmation" || current === "results";
      },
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
    await action.run(signal);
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

  extractResultSet(observation: Observation): FlightResultSet {
    const facts = observation.facts as unknown as AlhindFacts;
    return {
      results: facts.results,
      sourceUrl: facts.url,
      observedAt: observation.capturedAt,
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
    await field.fill("");
    await field.pressSequentially(iata);
    if (
      this.hasAirport(await field.inputValue(), iata) &&
      (await field.inputValue()) !== iata
    )
      return;
    const option = this.page
      .locator(SELECTORS.suggestions)
      .filter({ hasText: new RegExp(`(^|\\W)${iata}(\\W|$)`, "i") })
      .first();
    await option.waitFor({ state: "visible", timeout: 10000 });
    await option.click();
  }

  private async setDate(isoDate: string): Promise<void> {
    const field = this.page.locator(SELECTORS.departure).first();
    await field.click();
    const popup = this.page
      .locator("#ui-datepicker-div:visible, .ui-datepicker:visible")
      .first();
    if ((await popup.count()) && (await popup.isVisible())) {
      const target = new Date(`${isoDate}T12:00:00Z`);
      const month = popup.locator("select.ui-datepicker-month").first();
      const year = popup.locator("select.ui-datepicker-year").first();
      if ((await month.count()) && (await year.count())) {
        await year.selectOption(String(target.getUTCFullYear()));
        await month.selectOption(String(target.getUTCMonth()));
      }
      const day = popup
        .locator(
          "table.ui-datepicker-calendar td:not(.ui-datepicker-other-month) a",
        )
        .filter({ hasText: new RegExp(`^${target.getUTCDate()}$`) })
        .first();
      await day.click({ timeout: 5000 });
      return;
    }
    await field.fill(this.displayDate(isoDate));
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
    "confirmation" | "results" | "other"
  > {
    if ((await this.page.locator(SELECTORS.confirmation).count()) > 0)
      return "confirmation";
    if (
      (await this.page.locator(SELECTORS.results).count()) > 0 ||
      this.page.url().toLocaleLowerCase("en").includes("/searchresult/")
    )
      return "results";
    return "other";
  }

  private async readResults(): Promise<FlightResult[]> {
    const rows = this.page.locator(SELECTORS.results);
    const count = Math.min(await rows.count(), 100);
    const results: FlightResult[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < count; index++) {
      const result = await this.parseResult(rows.nth(index));
      if (!result) continue;
      const key = `${result.flightNumber}-${result.price}-${result.departure}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push(result);
      }
    }
    return results;
  }

  private async parseResult(row: Locator): Promise<FlightResult | null> {
    const attributes = await row.evaluate((element) => ({
      airline: element.getAttribute("data-airline"),
      flightNumber: element.getAttribute("data-flight-number"),
      departure: element.getAttribute("data-departure"),
      arrival: element.getAttribute("data-arrival"),
      price: element.getAttribute("data-price"),
      currency: element.getAttribute("data-currency"),
    }));
    const direct = FlightResultSchema.safeParse({
      ...attributes,
      price: attributes.price === null ? Number.NaN : Number(attributes.price),
    });
    if (direct.success) return direct.data;
    const text = (await row.innerText()).replace(/\s+/g, " ").trim();
    const price = /(?:₹|INR\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(text);
    const flight = /\b([A-Z0-9]{2,3}[-\s]?\d{1,4})\b/.exec(text);
    const times = [...text.matchAll(/\b(\d{1,2}:\d{2})\b/g)].map(
      (match) => match[1],
    );
    const airlines = [
      "Air India Express",
      "Air India",
      "IndiGo",
      "SpiceJet",
      "Akasa Air",
      "Emirates",
      "Qatar Airways",
      "Etihad Airways",
      "Air Arabia",
      "Flydubai",
      "Gulf Air",
      "Oman Air",
      "Saudia",
    ];
    const airline = airlines.find((value) =>
      text.toLocaleLowerCase("en").includes(value.toLocaleLowerCase("en")),
    );
    const parsed = FlightResultSchema.safeParse({
      airline,
      flightNumber: flight?.[1].replace(/\s+/g, " "),
      departure: times[0],
      arrival: times[1],
      price: price ? Number(price[1].replace(/,/g, "")) : Number.NaN,
      currency: "INR",
    });
    return parsed.success ? parsed.data : null;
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
