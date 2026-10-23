# FlyCreative live inspection — 17 October 2026

## Verified scope

Inspected ordinary Chrome after the user completed aiNad's submit-mode login test. A signed-in dashboard was visibly present at https://flycreative.in/wlweb/Account/Dashboard. This confirms the browser session is authenticated; backend receipt of `authenticated` was not independently verified. Opened AIRLINE, inspected the form, then ran the user-authorized one-way CCJ → DXB search for 20 October 2026, one adult, Economy. Inspected flight details, fare breakup, baggage, and fare rules. No Book, payment, export, email, WhatsApp, or ticket action was used. No Playwright, Puppeteer, CDP, direct network requests, or Angular scope mutation was used; inspection used Chrome's native UI and read-only DOM expressions in DevTools.

## Navigation and access gap

AIRLINE opens https://flycreative.in/wlweb/Flight/Search. The login runs on `https://www.flycreative.in/b2bweb/...`, but the signed-in portal redirects to the bare `https://flycreative.in/wlweb/...` origin and path.

The existing extension manifest grants `https://www.flycreative.in/*` only. Its `allowed()` and injected guard restrict pages to the www origin and `/b2bweb`. Both must be deliberately extended for the observed signed-in pages, and the Chrome extension permission/reload flow verified before implementing search. Retain explicit origin/path allowlists; do not permit arbitrary hosts. This inspection does NOT change extension permissions or guards. Signed-in detection must recognize the wlweb redirect and positive account/flight-form markers, rather than treating disappearance of login inputs as sufficient evidence.

## Search form — observed selectors and behavior

All selectors must be filtered to the active, visible trip section and checked for an unambiguous match. Hidden multi-city form copies and duplicate IDs exist.

- Trip type: `#ONE_WAY`, `#ROUNDTRIP`, `#MULTICITY`; group name/model `RB_BookingType`. Normal clicks invoke `RBL_BookingType(...)`. Set trip type FIRST: switching modes reset the date to today and cleared destination in this inspection.
- Origin: `input[placeholder="Select Origin City"]`. Its wrapper is `[angucomplete-alt][ng-model="OriginID"]`, `selected-object="From"`.
- Destination: `input[placeholder="Select Destination City"]`. Wrapper model `DestinationID`, `selected-object="To"`.
- Both inputs have `id="anguScroll_value"`; wrappers also duplicate `id="anguScroll"`. Do not target those IDs alone.
- Autocomplete wrapper attributes: `remote-url="Getcity?CityName="`, `remote-url-data-field="Data"`, `search-fields="Value"`, `title-field="Name"`. These describe the widget; do not bypass it by calling that endpoint.
- Typing `Calicut` returned No results found. Typing `CCJ` returned KOZHIKODE / Calicut International Airport. Selecting the suggestion produced `KOZHIKODE (CCJ)`. `DXB` produced Dubai International Airport and selected value `Dubai (DXB)`. Use canonical IATA codes, wait through the widget's loading/default-popular-city list, select the matching result, and verify the selected code. Filling plain text alone does not establish a selected airport object.
- Departure: `input[ng-model="OngoingDate"]`, readonly. Click binding `DPOnFocus(0,0);toggleMenu($event);`. Return: `input[ng-model="ReturnDate"]`, readonly, disabled for one-way; round trip enables/populates it.
- Calendar shows adjacent months and optional fare estimates. October 20, 2026 outer day cell: `td[ng-click='SetDate("20","0" ,"10" ,"2026" ,"0");']`. Month is 1-based in this observed binding. Scope to the visible calendar; duplicate hidden day cells exist. Click the OUTER day cell, not a nested fare/number node: nested AX text clicks did not always select the date. Verify `20/10/2026` afterward. Do not set readonly values or call Angular functions directly. Calendar fare estimates are not result offers.
- Passenger menu: `div[ng-click="TravellerDropdown()"]`. Clicking the textual `1, ECONOMY` summary worked; the adjacent unlabeled button alone did not open it. Adults 12+, children 2–12, infants <2. Counters use anchors with `AdultIncrement();`, `AdultDecrement();`, corresponding Child/Infant bindings. Default 1/0/0. Done closes menu. Limits were not tested.
- Cabins: visible `a#economy` → `TravelClass(1);`, `#business` → 2, `#premiumeconomy` → 3, `#firstclass` → 4. Duplicate cabin IDs exist in hidden sections.
- Airline picker: span `[ng-click="toggleSelect()"]`, search input `[placeholder="Airline Name"]`, model `searchText`. Contains ALL AIRLINE, Reset, and a large list. Inspected filtering without changing selected carrier. Open/close from the label rather than relying on an unlabeled button.
- Optional flags: `#cbDirectFlight` model `DirectFlight`; `#cbHostSearch` model `HostSearch`; student `#cbDefence1` model `StudentFare_Search`; senior `#cbDefence2` model `SrCitizen_Search`. Student/senior click bindings reset child/infant counts. Do not enable these unless requested.
- Search: unique visible `input[type="submit"][ng-click="Search()"]`, value Search. Its inline handler opens `mySideFilter`; `ng-focus="CloseMultiSelect();"`. Search is the only submit action required for listing extraction. Never use generic `input[type=submit]` for all actions.
- Multi-city initially exposes two legs and repeats airport/date components. Inspected layout only; additional legs, limits, and actual multi-city search were not tested.

## Result loading and completeness

URL remains `/wlweb/Flight/Search` with optional tab hashes. Initially the route/date summary appeared and MODIFY SEARCH was disabled. Some provider results rendered before the later listing and filter panel settled. Do not extract immediately on the first visible card or use a fixed short delay.

Settled header: `Showing 52 Flights out of 60 Flights`. DOM inspection found **28 itinerary roots**, **52 segment markers**, and **132 fare-row elements** (including hidden fare choices). The header's displayed count matched segment-marker count in this run; do not assume it means 52 itinerary cards. The root expression also contains `limitTo`, so completeness must be validated in future tests with larger result sets. No explicit load-more control was found in the inspected state.

Use readiness checks for enabled Modify Search, verified route/date/passenger summary, no active processing overlay, and stable itinerary/fare signature across consecutive bounded observations. Retain header counts, rendered itinerary count, segment count, visibility/filter state and extraction time. A count mismatch or timeout should yield a partial-result warning, not a false complete result.

## DOM extraction design grounded in the live page

- Itinerary root: `[ng-repeat^="TripFlights in OnwardTrips"]`; observed exact expression `TripFlights in OnwardTrips | limitTo: lstrOnwardMoreSearchCount | orderBy:orderByField:reverseSort`. Class `row ng-scope`, sometimes `box-shadow`; classes are less specific than the repeat binding.
- Fare rows within each card: `[ng-repeat="FlightFare in TripFlights.Fares"]`. Fare selection input click binding starts `ChangeClassFare(`; hidden choices can exist even when only three prices are shown. Record selected/visible states separately. A visible “more fares” SVG uses `ShowHideMF(ParentIndex,TripFlights.Fares)`.
- Segment markers: `[ng-repeat="lobjSegments in TripFlights.Segments"]`; detail tab uses expanded segment data. Scope all field reads to their itinerary. Do not scrape the entire body's prices: that mixes calendar estimates, fare choices, net fares, commission, filter boundaries, taxes and totals.
- Details toggle within card: `[ng-click="CollapseDetail(ParentIndex,1)"]`. It exposes FLIGHT DETAIL, FARE BREAKUP and BAGGAGE tabs; tab hooks `selectedTab = 1`, `selectedTab = 2`, `selectedTab = 3`. Expanded container observed `div.card-footer[ng-show="CollapseViewDetails==true"]`. Some cards also have More Classes and Fare Policy hooks; those were not exercised.
- Fare rules within card: `a[ng-click="GetFlightChangeRule(TripFlights,SearchKey,1,0);"]`. Opens an asynchronous modal with per-itinerary cancellation/reschedule tables and Close. Read only; do not confuse these conditions with a blanket refundable guarantee.
- EXCLUDE booking: `[ng-click="SelectFlight($event,0,TripFlights);"]` is the Book action and must never be part of extraction. Also exclude pin, email, print, save, WhatsApp and account actions.

Extract one itinerary plus its fare variants, then map an explicitly chosen fare to aiNad's offer schema. Fields: marketing airline/code, operating carrier (nullable), ordered flight numbers/segments, exact origin/destination IATA, departure/arrival local dates and times, terminals if shown, provider duration text plus parsed duration, stops/layover airports and duration, cabin, booking class, fare brand, displayed selected total, currency INR, refundable label and detailed conditions, seats if shown, baggage text, warnings, and source/time. Preserve missing values as null. Reject malformed currency, ambiguous card ownership, missing route/date, and extraction mismatches. Do not infer UTC timestamps without airport timezone data. Do not calculate elapsed time by subtracting local departure and arrival clocks across time zones.

Deduplicate by ordered segment identity (airline/flight/date/origin/destination) AND fare brand/class/conditions, not just price or airline. Codeshares, same-price connections, next-day arrivals and differing fare families must remain distinguishable. Use stable itinerary keys, not row indices: provider updates and sorting change order.

## Verified example

First settled itinerary: Indigo `6E 153` CCJ → BLR, 20 October, 07:45–08:45, followed by `6E 1485` BLR → DXB on 21 October, 08:10–10:25. Displayed duration 28h10m; layover 23h25m; one change; arrival +1 day; displayed selected Regular fare INR 20,505; card Refundable and class R. Segment details showed segment booking classes L (L0IP) and P (PTTINT), so retain both card-level and segment-level classes.

Fare breakup for selected Regular: Basic 11,489 + YQ 0 + Taxes & Other 9,004 + Transaction Fees 12 = Total 20,505. Baggage: `30 Kg Total In 2 Piece Only` checked; `7 Kg` hand baggage. Corporate 22,699 and Flexi 23,539 were visible alternatives; an additional hidden fare row existed. Do not assume displayed selected total is always the mathematical minimum after every provider update: later card order was not globally sorted by price.

Fare Rule modal for this itinerary showed cancellation 0–6 hours Non Refundable, 6–74 hours INR 8,999, 74 hours–365 days INR 6,999; reschedule 0–6 hours Non Changable, otherwise INR 3,999 plus fare difference. Extra service charges/conditions apply. These are inspection examples, not guaranteed current offers.

During early provider loading, Etihad itineraries arrived at `XNB` with “Arriving to a Nearby Airport,” despite requested `DXB`. The settled default filter excluded nearby airports. Always retain and enforce actual airport identity, not city name alone. An operated-by label showed `SALAMAIR,null`; do not turn literal `null` into an airline name. Some cards are offline Downline Series Fares with non-refundable/non-date-changeable warnings.

## Filters and other sections

Observed results filters: price range, departure-time bands 00–06/06–12/12–18/18–00, stops, refundability, Include Near By Airports, airline, flight number (placeholder typo `Type Flihgt Number here`), departure/arrival terminals, layover airports, total duration, layover duration, fare type, Commission and Net Fare. Keep default gross displayed fare for initial extraction; commission/net toggles change presentation and must be recorded if used. Filter combinations and every carrier/fare-family combination were not exhaustively tested.

Other signed-in navigation observed: HOME, AIRLINE, PRIVATE FARE, IMPORT PNR, HOTEL, BUS, RECHARGE, packages, VISA, travel insurance, GROUP REQUEST, MY TRIPS, STATEMENT. Dashboard shortcuts include bank details, credit/debit notes, queues, service requests, low-fare calendar and retailer markup. These were inventoried, not opened or used; they are outside flight search/extraction.

## Existing site errors and implementation boundaries

DevTools showed an Angular syntax error in a return-layover expression missing an operator, a `/Account/CorporateDashboard` template 404, a `classList` TypeError, Moment date parsing warnings, and unrelated extension warnings. Basic one-way search nevertheless returned results. Record these as observed site/environment errors, not proven aiNad regressions or proof that all modes work.

Next implementation: expand explicit authenticated URL support with appropriate permission handling; verify post-OTP authentication in aiNad; add an isolated extension flight-form adapter; validate selected airport objects/date; add a read-only result extractor using visible scoped DOM; map into core FlightOffer with samples/tests; integrate bounded readiness/completeness reporting. Alhind automation remains separate. No production search/extraction adapter or permission change was implemented during this inspection, and aiNad was not launched/restarted.

## Follow-up: practical ranking and modified-search comparisons

The user clarified that Kerala–Dubai recommendations should prioritize useful nonstop options rather than choosing a 28-hour connection purely on price. Treat this as a preference for this comparison workflow, not a global assumption that connecting flights are never useful. Keep cheapest nonstop separate from cheapest connection; when no nonstop exists, say so explicitly rather than silently substituting a connection. Do not infer stops from a fixed four-hour threshold: read the actual segment/stop count, and show elapsed duration and layover separately.

### Live modified-search behavior verified

Clicked MODIFY SEARCH on the results page. It restored the form with origin, destination, departure date, one adult/Economy retained. Editing origin using `CNN` and selecting the Kannur International Airport suggestion changed the selected value to `KANNUR (CNN)` while preserving DXB and October 20. Enabled the form's Non Stop Only control, then submitted Search. Verified route/date in the NEW results header, waited for Modify Search to be enabled and results to settle. Old results remain visible while modifying the form: they must not be tagged as results for the edited parameters until Search finishes.

Then used MODIFY SEARCH again, changed only departure date via the full October 21 calendar cell, verified `21/10/2026`, and submitted Search. Route, passengers/cabin and Non Stop Only were retained. Calendar estimates arrived asynchronously and changed the DOM/accessibility structure; refresh the observed cell before clicking. Do not use the calendar estimate as the comparison quote: in this run the calendar showed 21,421 while the actual October 21 result minimum was 22,490.

The destination field is the same previously verified selectable autocomplete with its own DestinationID wrapper; modify it by clearing, entering the requested IATA, selecting the exact airport suggestion and verifying selection. An alternate-destination search was not run in this follow-up. Origin and date changes WERE submitted and verified. No booking or payment action was used.

### Observed airfare samples (INR, one adult, Economy)

- Original CCJ → DXB, October 20, cheapest displayed nonstop Air India Express IX 343: 24,590; Downline Series Fare, non-refundable/offline/non-date-changeable. Header comparison used the results Non-Stop filter.
- Modified CNN → DXB, October 20, Air India Express IX 747: 21,990; 05:35–08:15; displayed duration 2h40m; same displayed Downline Series Fare/non-refundable/offline/non-date-changeable category. Search input Non Stop Only enabled. Displayed header 4 flights out of 6.
- Modified CNN → DXB, October 21, Air India Express IX 747: 22,490; 09:10–11:35; displayed duration 3h55m; class SZ and selected Downline Series Fare. Non Stop Only retained. Header 8 flights out of 11. Do not force provider duration text to match wall-clock differences; airport time zones differ and some supplier data may be inconsistent.

Airfare-only deltas: CNN Oct 20 is 2,600 below CCJ Oct 20; CNN Oct 21 is 500 ABOVE CNN Oct 20, or 2,100 below CCJ Oct 20. This does not include ground transfer, extra hotel/night costs, baggage differences, or a verified final booking total. Exact baggage/penalty equivalence across these three samples was not established. Prices were observed live on October 17 and can change. COK was not searched, and no Alhind or third-portal comparisons were performed.

### Proposed orchestration and comparison model (not implemented)

Preserve the original request as an immutable baseline. Define each scenario independently by origin IATA, exact destination IATA, date, trip type, passenger counts, cabin, stop policy and requested fare conditions. Store results under `(scenario, portal, capture time)`; do not overwrite the baseline when the user asks “try Kannur” or “one day later.” Distinguish changing an existing scenario from comparing an additional one.

Use only user-requested alternate origins/date windows, or an explicit opt-in preference for flexible searches. For example, CCJ/CNN/COK × October 20/21 × configured portals is a finite matrix, not unrestricted date/airport crawling. Query sequentially per active portal tab, await verified header and stable results for each scenario, retain timestamps, rate limits and partial/failure states, and avoid repeated login if the session remains valid. Show unavailable as unavailable; do not treat missing results as zero fare.

First group offers by scenario and comparable conditions: same currency, adults/children/infants, cabin, nonstop policy, baggage/fare terms and displayed price basis. Compare portal prices for the same itinerary separately from comparing different airports/days. Report cheapest nonstop and cheapest connection in separate buckets, plus a practical recommendation when sufficient conditions are known. A duration/layover preference should be explicit and configurable; unknown stops or duration must not qualify automatically as nonstop/practical.

A useful response could say: “Kannur on October 20 has a nonstop displayed fare 2,600 lower than Calicut on the same date. Moving Kannur to October 21 costs 500 more. Both are airfare comparisons; baggage/conditions and travel to the alternate airport need checking.” Distinguish the two changes (airport vs date) rather than reporting a single unexplained saving.

The current `packages/core/src/offers.ts` comparator sorts PRICE FIRST and only uses stops as a tie-breaker. Its existing lowestOverall field therefore does not implement this practical-ranking preference. Do not silently redefine that field to mean nonstop: add explicit preference-aware summary buckets/scenario grouping, preserve the genuine cheapest-anywhere result for transparency, and add tests before wiring recommendations to Companion. Current contract/intent flow must also be extended for alternate scenarios and bounded date flexibility. Neither this ranking change nor the comparison orchestrator was implemented in this inspection.

## Implementation update: authenticated flight handoff

Added explicit www/bare FlyCreative origin support and dashboard/search positive-marker detection. New flight tasks reuse the signed-in tab, navigate to the flight form, choose one-way and canonical airport suggestions, select the requested calendar date, verify the form, submit once, and wait for a stable result signature. The extension returns schema-validated offers through the task-bound native bridge. Open-portal tasks still stop after authentication. Alhind remains on its existing runner.

Current bounds: one adult/Economy; no special-fare/Host Search flags; requested date must appear in the opened calendar; canonical airport lookup must resolve to one visible suggestion. Kerala origins CCJ/COK/CNN → DXB default to Non Stop Only (`AINAD_FLYCREATIVE_NONSTOP_ONLY=false` opts out). Unsupported/ambiguous form states fail without booking. The initial extractor reads displayed fare variants, duration, stops, refundable label and seats; it leaves baggage unknown unless a later detail extractor is added. Stable results are observed for six seconds after Modify Search enables; this is a bounded heuristic, not a provider-level completion guarantee. Cross-portal comparisons and flexible scenario orchestration remain future work.

The extension manifest is version 0.3.0. User approved the additional bare-origin access, and Chrome's extension details confirmed both origins enabled. Backend changes require restarting aiNad. The application was not restarted by this implementation task.

### Live adapter verification and remaining acceptance test

The installed extension's actual ISOLATED-world execution passed: open_form ready → trip ready → origin IATA query and confirmed selection → destination IATA query and confirmed selection → date open and exact date selection → Search submitted. The live widget requires a keyup event to start remote airport lookup; the adapter now dispatches that event after input/change and verifies the selected `(IATA)` value. This behavior has a regression test.

The session then redirected to `/wlweb/Account/TimeOut`, so live result extraction for the NEW adapter was not completed. Earlier inspection of real result cards remains the evidence for extraction selectors, and the parser/native-message tests passed on synthetic fixtures. Added explicit session_expired handling and reuse of the expired tab at the login page for the next new task. No automatic mid-task re-login or duplicate OTP submission was added.

Version 0.3.0 was reloaded after the final changes, and Chrome shows both www and bare FlyCreative origins enabled. Remaining acceptance test: restart aiNad with submit mode, speak a flight request, complete a genuine OTP if required, verify authenticated status → Search → parsed results back in Companion. The backend process was not restarted here; do not assume the currently running app has loaded the new backend bundle. Current adapter reports unsupported dates/forms as a safe search failure; it does not yet navigate arbitrary calendar months or automatically normalize a non-default passenger mix.
