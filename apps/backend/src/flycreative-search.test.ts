// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const task = { origin: 'CNN', destination: 'DXB', date: '2026-10-21', nonstop: true };
function page(html: string, pathname = '/wlweb/Flight/Search') {
  document.body.innerHTML = html;
  for (const e of document.querySelectorAll('*')) Object.defineProperty(e, 'getClientRects', { value: () => e.hasAttribute('hidden') ? [] : [{ width: 10, height: 10 }], configurable: true });
  const context = vm.createContext({ document, location: { origin: 'https://flycreative.in', pathname }, getComputedStyle, HTMLInputElement, Event, KeyboardEvent, MouseEvent, setTimeout, JSON, Date, Number });
  return vm.runInContext(readFileSync('integrations/flycreative/extension/flight-search.js', 'utf8') + '\nflycreativeFlightPage', context) as (operation: string, task: unknown) => Promise<any>;
}
const form = '<input id="ONE_WAY" type="radio" checked><input id="cbDirectFlight" type="checkbox" checked><input placeholder="Select Origin City" value="KANNUR (CNN)"><input placeholder="Select Destination City" value="Dubai (DXB)"><input ng-model="OngoingDate" value="21/10/2026" readonly><input type="submit" ng-click="Search()" value="Search"><input type="button" value="Book">';
it('submits only a verified route/date and never Book', async () => {
  const step = page(form); const search = vi.fn(), book = vi.fn();
  document.querySelector('[value="Search"]')!.addEventListener('click', e => { e.preventDefault(); search(); });
  document.querySelector('[value="Book"]')!.addEventListener('click', book);
  expect(await step('submit', task)).toEqual({ state: 'submitted' });
  expect(search).toHaveBeenCalledOnce(); expect(book).not.toHaveBeenCalled();
  expect(await step('submit', { ...task, date: '2026-10-22' })).toEqual({ state: 'invalid_form' });
  expect(search).toHaveBeenCalledOnce();
});
it('does not accept typed IATA text without a selected airport object', async () => {
  const step = page(form.replace('KANNUR (CNN)', 'CNN'));
  expect(await step('submit', task)).toEqual({ state: 'invalid_form' });
});
it('clicks the exact full calendar date and leaves readonly input untouched', async () => {
  const step = page('<input ng-model="OngoingDate" readonly value="20/10/2026"><table><tr><td ng-click=\'SetDate("21","0" ,"10" ,"2026" ,"0");\'>21</td><td ng-click=\'SetDate("21","0" ,"11" ,"2026" ,"0");\'>21</td></tr></table>');
  const clicks = [vi.fn(),vi.fn()]; document.querySelectorAll('td').forEach((e,i) => e.addEventListener('click', clicks[i]));
  await step('date_select',task); expect(clicks[0]).toHaveBeenCalledOnce(); expect(clicks[1]).not.toHaveBeenCalled();
  expect((document.querySelector('input') as HTMLInputElement).value).toBe('20/10/2026');
});
function resultPage(route = 'Dubai (DXB)', stopText = 'Non- Stop') {
  const step = page('<button>MODIFY SEARCH</button><div ng-repeat="TripFlights in OnwardTrips | limitTo: limit"><div ng-repeat="FlightFare in TripFlights.Fares">₹ 22490 Downline Series Fare</div><button>Book</button></div>');
  Object.defineProperty(document.body, 'innerText', { configurable: true, value: 'WED 21 OCT,2026 KANNUR (CNN) Dubai (DXB)' });
  const card = document.querySelector('[ng-repeat^="TripFlights"]')!;
  Object.defineProperty(card, 'innerText', { value: `Air India Express\nIX - 747\nNon Refundable\nClass : SZ\n09:10\n3h, 55m\n11:35\nKANNUR (CNN)\nWed, 21 Oct 2026\n${stopText}\n${route}\n₹ 22490 Downline Series Fare\n₹ 22,490` });
  return step;
}
it('extracts fare data with duration and nonstop status, without booking', async () => {
  const step = resultPage(); const book = vi.fn(); document.querySelectorAll('button')[1].addEventListener('click',book);
  const result = await step('results', task);
  expect(result.results[0]).toMatchObject({ airline: 'Air India Express', flightNumber: 'IX747', price: 22490, currency:'INR', durationMinutes:235, stops:0, fareFamily:'Downline Series Fare', refundable:false });
  expect(book).not.toHaveBeenCalled();
});
it('excludes nearby airports and connections from nonstop exact-airport results', async () => {
  expect((await resultPage('Dubai (XNB)')('results',task)).results).toHaveLength(0);
  expect((await resultPage('Dubai (DXB)', '1 - Change')('results',task)).results).toHaveLength(0);
});
it('rejects unrelated pages', async () => {
  expect(await page(form,'/wlweb/Account/Statement')('submit',task)).toEqual({ state:'wrong_page' });
});

it('dispatches the keyboard event required by the live airport widget', async () => {
  const step=page('<input placeholder="Select Origin City">');
  const keyup=vi.fn(); document.querySelector('input')!.addEventListener('keyup',keyup);
  expect(await step('origin_query',task)).toEqual({state:'queried'});
  expect(keyup).toHaveBeenCalledOnce();
  expect((document.querySelector('input') as HTMLInputElement).value).toBe('CNN');
});
