/* Ordinary DOM interactions only. No Angular scope access, network calls or booking.
 * Leave the pre-search airline picker untouched (default: All Airlines).
 * Do not open, filter, select or reset airlines as part of search setup. */
async function flycreativeFlightPage(operation, task) {
  if (!['https://flycreative.in', 'https://www.flycreative.in'].includes(location.origin) || !/^\/wlweb\/Flight\/Search$/i.test(location.pathname)) return { state: 'wrong_page' };
  const visible = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none';
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const one = selector => { const found = all(selector); return found.length === 1 ? found[0] : null; };
  const text = e => (e?.innerText || e?.textContent || e?.value || '').trim();
  const click = e => { if (!e || e.disabled) return false; e.click(); return true; };
  const fill = (e, value) => {
    if (!e || e.disabled || e.readOnly) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value);
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true;
  };
  const origin = () => one('input[placeholder="Select Origin City"]');
  const destination = () => one('input[placeholder="Select Destination City"]');
  const departure = () => one('input[ng-model="OngoingDate"]');
  const wantedDate = task.date.split('-').reverse().join('/');
  if (operation === 'open_form') {
    if (origin() && destination() && departure()) return { state: 'ready' };
    const modify = all('button,input').filter(e => /modify search/i.test(text(e)));
    return { state: modify.length === 1 && click(modify[0]) ? 'pending' : 'pending' };
  }
  if (operation === 'trip') {
    const trip = one('#ONE_WAY');
    if (!trip) return { state: 'pending' };
    if (!trip.checked) { click(trip); return { state: 'pending' }; }
    const direct = one('#cbDirectFlight');
    if (!direct) return { state: 'pending' };
    if (direct.checked !== task.nonstop) { click(direct); return { state: 'pending' }; }
    // Never silently reuse special fares or a different passenger/cabin mix.
    if (all('#cbDefence1,#cbDefence2,#cbHostSearch').some(e => e.checked)) return { state: 'manual', message: 'Turn off special-fare/Host Search flags before continuing.' };
    const pax = one('div[ng-click="TravellerDropdown()"]');
    if (!pax || !/^Passenger\s*&\s*Class\s*1,\s*ECONOMY\b/i.test(text(pax).replace(/\s+/g, ' '))) return { state: 'manual', message: 'Set one adult, Economy in FlyCreative, then Continue.' };
    return { state: 'ready' };
  }
  if (operation === 'origin_query' || operation === 'destination_query') {
    const field = operation.startsWith('origin') ? origin() : destination();
    const code = operation.startsWith('origin') ? task.origin : task.destination;
    if (field?.value.includes(`(${code})`)) return { state: 'ready' };
    if (!field) return { state: 'pending' };
    field.blur();
    field.click();
    field.focus();
    await new Promise(resolve => setTimeout(resolve, 50));
    fill(field, '');
    await new Promise(resolve => setTimeout(resolve, 50));
    if (!fill(field, code)) return { state: 'pending' };
    // The live widget starts remote lookup on keyup, in addition to ng-model input.
    field.dispatchEvent(new KeyboardEvent('keyup', { key: code.at(-1), code: `Key${code.at(-1)}`, keyCode: code.charCodeAt(code.length - 1), which: code.charCodeAt(code.length - 1), bubbles: true }));
    return { state: 'queried' };
  }
  if (operation === 'origin_select' || operation === 'destination_select') {
    const field = operation.startsWith('origin') ? origin() : destination();
    const code = operation.startsWith('origin') ? task.origin : task.destination;
    if (field?.value.includes(`(${code})`)) return { state: 'ready' };
    const holder = field?.closest('.angucomplete-holder');
    if (!holder || /Searching\.\.\./i.test(text(holder))) return { state: 'pending' };
    const rows = [...holder.querySelectorAll('.angucomplete-row')].filter(visible);
    // IATA lookup is accepted only when it returns a single suggestion; verify selected code afterward.
    if (rows.length === 1) {
      const row = rows[0];
      if (row.hasAttribute('ng-mousedown')) row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      else click(row);
      return { state: 'pending' };
    }
    return { state: 'pending' };
  }
  if (operation === 'date_open') {
    const field = departure();
    if (field?.value === wantedDate) return { state: 'ready' };
    if (!field) return { state: 'pending' };
    click(field); return { state: 'opened' };
  }
  if (operation === 'date_select') {
    if (departure()?.value === wantedDate) return { state: 'ready' };
    const [year, month, day] = task.date.split('-').map(Number);
    const cells = all('td[ng-click]').filter(e => {
      const nums = (e.getAttribute('ng-click') || '').match(/^SetDate\("(\d+)","\d+"\s*,\s*"(\d+)"\s*,\s*"(\d+)"/);
      return nums && +nums[1] === day && +nums[2] === month && +nums[3] === year;
    });
    if (cells.length === 1) { click(cells[0]); return { state: 'pending' }; }
    // Unsupported months require a user calendar selection rather than guessing navigation.
    return { state: 'pending' };
  }
  if (operation === 'submit') {
    if (!origin()?.value.includes(`(${task.origin})`) || !destination()?.value.includes(`(${task.destination})`) || departure()?.value !== wantedDate || one('#cbDirectFlight')?.checked !== task.nonstop) return { state: 'invalid_form' };
    const search = one('input[type="submit"][ng-click="Search()"]');
    return { state: click(search) ? 'submitted' : 'invalid_form' };
  }
  if (operation === 'results') {
    const modify = all('button,input').find(e => /modify search/i.test(text(e)));
    if (!modify || modify.disabled) return { state: 'pending' };
    const body = document.body.innerText || document.body.textContent || '';
    const [year, month, day] = task.date.split('-').map(Number);
    const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    if (!new RegExp(`\\b${day}\\s+${months[month-1]},?\\s*${year}\\b`, 'i').test(body)) return { state: 'pending' };
    if (!body.includes(`(${task.origin})`) || !body.includes(`(${task.destination})`)) return { state: 'pending' };
    const cards = all('[ng-repeat^="TripFlights in OnwardTrips"]');
    if (!cards.length) return { state: /no flights? found|no results? found/i.test(body) ? 'empty' : 'pending' };
    const results = [];
    for (const card of cards) {
      const raw = text(card), lines = raw.split(/\n/).map(s => s.trim()).filter(Boolean);
      const firstFare = lines.findIndex(s => /^₹/.test(s));
      const head = lines.slice(0, firstFare < 0 ? lines.length : firstFare);
      const flightIndex = head.findIndex(s => /^[A-Z0-9]{2}\s*-\s*\d/.test(s));
      const flight = head[flightIndex]?.match(/^([A-Z0-9]{2})\s*-\s*(.+)$/);
      const clocks = head.join(' ').match(/\b\d{2}:\d{2}\b/g) || [];
      const duration = head.join(' ').match(/(\d+)h\s*,?\s*(\d+)m/);
      const actualAirports = head.join(' ').match(/\([A-Z]{3}\)/g) || [];
      const stops = /Non\s*-?\s*Stop/i.test(head.join(' ')) ? 0 : +(head.join(' ').match(/(\d+)\s*-\s*Change/i)?.[1] ?? NaN);
      if (!flight || flightIndex < 1 || clocks.length < 2 || actualAirports[0] !== `(${task.origin})` || actualAirports.at(-1) !== `(${task.destination})` || (task.nonstop && stops !== 0)) continue;
      const fareRows = [...card.querySelectorAll('[ng-repeat="FlightFare in TripFlights.Fares"]')].filter(visible);
      for (const row of fareRows) {
        const fareText = text(row), amount = fareText.match(/₹\s*([\d,]+(?:\.\d{1,2})?)/);
        if (!amount) continue;
        const price = Number(amount[1].replace(/,/g, ''));
        const family = fareText.slice((amount.index || 0) + amount[0].length).trim().split('\n')[0];
        if (!Number.isFinite(price) || price <= 0 || !family) continue;
        results.push({ airline: head[flightIndex - 1].slice(0,100), flightNumber: flight[2].split(',').map(n => `${flight[1]}${n.trim()}`).join(',').slice(0,30), departure: `${task.date} ${clocks[0]}`, arrival: `${clocks[1]}${/\+1\s*Days/i.test(raw) ? ' (+1 day)' : ''}`, price, currency: 'INR', durationMinutes: duration ? +duration[1]*60 + +duration[2] : null, stops: Number.isFinite(stops) ? stops : null, cabin: 'Economy', fareFamily: family.slice(0,100), refundable: /Non Refundable/i.test(head.join(' ')) ? false : /Refundable/i.test(head.join(' ')) ? true : null, baggage: null, seatsRemaining: +(raw.match(/(\d+) seats available/i)?.[1] ?? NaN) || null });
      }
    }
    return { state: results.length ? 'results' : 'pending', results, sourceUrl: location.origin + location.pathname, signature: JSON.stringify(results), header: body.match(/Showing\s+\d+\s+Flights out of\s+\d+\s+Flights/i)?.[0] || '' };
  }
  return { state: 'unknown' };
}
