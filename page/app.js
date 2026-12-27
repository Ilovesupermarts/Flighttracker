import {
  MIN_MILES, TIME_BANDS, airlineNames, finalPrice, howPriced, money, nameKey, passesFilters, sellerAllowed, timeBand,
} from '../src/pricing.js';
import { MARKETS, PLACES, airlineSite, toAirports } from './places.js';
import { priceChart } from './chart.js';

const BATCH = 3; // Flights priced at a time. Each one uses up API searches.
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDay(new Date());

// Airline and seller names come from outside, so they're only ever set as text.
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const shortDate = (value) =>
  new Date(typeof value === 'string' ? `${value.slice(0, 10)}T12:00` : value)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const longDate = (value) =>
  new Date(`${value}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const duration = (min) => (min == null ? '' : `${Math.floor(min / 60)}h ${pad(min % 60)}m`);

let state = { hasKey: false, cap: 250, used: 0, offers: [], trips: [] };
let search = null; // { id, at, query, label, flights: [{ flight, status, sellers, back, exact, ... }] }
let filters = { hiddenAirlines: [], hiddenTimes: [], hiddenSellers: [], maxStops: null };
let prefs = { form: {}, milesRates: {}, hiddenAirlines: [] };

// Google passes the request to the api function in Code.gs and hands back text.
const api = (name, body = {}) => new Promise((resolve, reject) => {
  google.script.run
    .withSuccessHandler((text) => {
      const reply = JSON.parse(text);
      if (reply.error) reject(new Error(reply.error));
      else resolve(reply);
    })
    .withFailureHandler(() => reject(new Error("Couldn't reach Google. Check your connection, then reload the page.")))
    .api(name, JSON.stringify(body));
});

function notify(message) {
  $('notice').textContent = message ?? '';
  $('notice').hidden = !message;
  if (message) $('notice').scrollIntoView({ block: 'nearest' });
}

// Google takes a second or two to answer, so the button pressed is off meanwhile.
async function attempt(work, button = null) {
  notify(null);
  if (button) button.disabled = true;
  try { return await work(); } catch (err) { notify(err.message); return null; } finally {
    if (button) button.disabled = false;
  }
}

/* ---------- Search form ---------- */

const marketFor = (currency) => MARKETS.find((m) => m.currency === currency);
const milesRate = (currency) => prefs.milesRates[currency] ?? marketFor(currency).per1000;
// Rates belong to a currency, and the form may have moved on since the search.
const milesFor = (currency) => ({
  balance: Number($('miles').value) || 0,
  per1000: currency === $('currency').value ? Number($('per1000').value) || 0 : milesRate(currency),
});

function setupForm() {
  $('places').append(...PLACES.map((p) => h('option', { value: p.label })));
  $('country').append(...MARKETS.map((m) => h('option', { value: m.country }, m.name)));
  const currencies = MARKETS.map((m) => m.currency).sort();
  $('currency').append(...currencies.map((c) => h('option', { value: c }, c)));
  document.querySelector('#offer-form [name=currency]').append(...currencies.map((c) => h('option', { value: c }, c)));

  const region = (navigator.language.split('-')[1] ?? '').toLowerCase();
  const home = MARKETS.find((m) => m.country === region) ?? MARKETS[0];
  const last = prefs.form;
  for (const id of ['from', 'to', 'depart', 'return', 'adults', 'cabin', 'miles']) {
    if (last[id]) $(id).value = last[id];
  }
  $('country').value = last.country || home.country;
  $('currency').value = last.currency || home.currency;
  document.querySelector('#offer-form [name=currency]').value = $('currency').value;
  $('depart').min = $('return').min = today();
  if ($('depart').value < today()) $('depart').value = $('return').value = '';
  showMilesRate();
}

function showMilesRate() {
  const currency = $('currency').value;
  $('per1000').value = milesRate(currency);
  $('per1000-unit').textContent = currency;
  showMilesNote();
}

function showMilesNote() {
  const balance = Number($('miles').value) || 0;
  $('miles-note').textContent = balance > 0 && balance < MIN_MILES
    ? `Cathay needs at least ${MIN_MILES.toLocaleString()} miles per booking, so these won't be used.`
    : "Miles only reduce the price on Cathay Pacific's own website. The rate is a rough estimate from 2021 reviews. Replace it with what Cathay's checkout shows you.";
}

function rememberForm() {
  const ids = ['from', 'to', 'depart', 'return', 'adults', 'cabin', 'miles', 'country', 'currency'];
  prefs.form = Object.fromEntries(ids.map((id) => [id, $(id).value]));
  remember();
}

function readForm() {
  const from = toAirports($('from').value);
  const to = toAirports($('to').value);
  if (!from) throw new Error('Choose where you fly from. Pick a city from the list or type an airport code.');
  if (!to) throw new Error('Choose where you fly to. Pick a city from the list or type an airport code.');
  return {
    from, to,
    depart: $('depart').value,
    return: $('return').value || null,
    adults: Number($('adults').value),
    cabin: $('cabin').value,
    currency: $('currency').value,
    country: $('country').value,
  };
}

async function runSearch() {
  if (!state.hasKey) throw new Error('Add your SerpApi key in Settings before your first search.');
  const query = readForm();
  rememberForm();
  $('go').disabled = true;
  $('go').textContent = 'Searching…';
  try {
    const found = await api('search', { query, miles: milesFor(query.currency) });
    state.used = found.used;
    search = {
      id: Symbol('search'), at: Date.now(), query,
      label: `${$('from').value.trim()} to ${$('to').value.trim()}`,
      flights: found.flights.map((flight) => ({ flight, status: 'unchecked' })),
    };
    filters = { ...filters, hiddenTimes: [], hiddenSellers: [], maxStops: null };
    $('track-form').hidden = true;
    showResults();
    if (search.flights.length) await priceNext();
  } finally {
    $('go').disabled = false;
    $('go').textContent = 'Search flights';
  }
}

function showResults() {
  $('results').hidden = false;
  if (matchMedia('(max-width: 820px)').matches) $('filters').open = false;
  renderFilters();
  renderFlights();
}

// Phones often reload a page after a visit to another site, so the last search is
// kept with your Google account. It saves paying for the same search twice.
let saveTimer = null;
let saving = Promise.resolve();
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  // One at a time, so an older save can't land last. A failure only costs a repeat.
  saving = saving.then(() => api('remember', { prefs, last: search })).catch(() => {});
}
function remember() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 1000);
}

function restoreSearch(last) {
  if (!last?.flights || last.query.depart < today()) return;
  for (const entry of last.flights) if (entry.status === 'checking') entry.status = 'unchecked';
  search = { ...last, id: Symbol('search') };
  showResults();
}

/* ---------- Prices ---------- */

// Every place to buy one flight: the sellers found, plus the airline and Trip.com
// when they weren't listed, so a price seen there can still be typed in.
function placesToBuy(entry) {
  const found = entry.sellers ?? [];
  const { airline, code } = entry.flight.segments[0];
  const missing = [
    !found.some((s) => s.kind === 'airline' && nameKey(s.name) === nameKey(airline)) && { name: airline, code, kind: 'airline' },
    !found.some((s) => s.kind === 'trip') && { name: 'Trip.com', kind: 'trip' },
  ].filter(Boolean);
  return [...found, ...missing].filter((seller) => sellerAllowed(seller, filters));
}

// Prices typed in belong to one seller and one pairing of flights.
const exactKey = (entry, seller) => `${entry.back?.id ?? ''}/${seller.name}`;

// What one seller costs, or null when there is no price for it yet.
function costAt(entry, seller) {
  const price = entry.exact?.[exactKey(entry, seller)] ?? seller.price;
  if (!(price > 0)) return null;
  return {
    seller,
    ...finalPrice({
      price, currency: search.query.currency, seller, airlineNames: airlineNames(entry.flight, entry.back),
      offers: state.offers, miles: milesFor(search.query.currency), today: today(),
    }),
  };
}

const cheapest = (entry) =>
  placesToBuy(entry).map((s) => costAt(entry, s)).filter(Boolean).sort((a, b) => a.final - b.final)[0] ?? null;

async function priceEntry(entry, back = null) {
  const { id, query } = search;
  Object.assign(entry, { status: 'checking', error: null });
  renderFlights();
  try {
    const got = await api('price', { query, flight: entry.flight, filters, returnFlight: back });
    if (search.id !== id) return;
    state.used = got.used;
    Object.assign(entry, { status: 'checked', sellers: got.sellers, back: got.back });
    if (got.returns) entry.returns = got.returns;
  } catch (err) {
    if (search.id !== id) return;
    Object.assign(entry, { status: 'failed', error: err.message });
  }
  renderFlights();
}

const visible = () => search.flights.filter((e) => passesFilters(e.flight, filters));
const priceNext = () =>
  Promise.all(visible().filter((e) => e.status === 'unchecked').slice(0, BATCH).map((e) => priceEntry(e)));

/* ---------- Filters ---------- */

function renderFilters() {
  const count = (test) => search.flights.filter((e) => test(e.flight)).length;
  const toggle = (list, value) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  const box = (label, checked, onchange, n) =>
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange }), label,
      n != null && h('span', { class: 'count' }, String(n)));
  const group = (title, ...rows) => h('fieldset', {}, h('legend', {}, title), h('div', {}, ...rows));

  // Hidden airlines stay listed even when this search didn't find them.
  const airlines = new Map(filters.hiddenAirlines.map((a) => [a.code, a.name]));
  for (const { flight } of search.flights) for (const s of flight.segments) airlines.set(s.code, s.airline);
  const isHidden = (code) => filters.hiddenAirlines.some((a) => a.code === code);
  const setAirlines = (list) => {
    filters.hiddenAirlines = list;
    prefs.hiddenAirlines = list;
    remember();
  };

  const stops = [[null, 'Any'], [1, 'Up to 1'], [0, 'Nonstop only']];
  $('filter-body').replaceChildren(
    group('Airlines to show',
      ...[...airlines].sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) =>
        box(name, !isHidden(code), () => {
          setAirlines(isHidden(code)
            ? filters.hiddenAirlines.filter((a) => a.code !== code)
            : [...filters.hiddenAirlines, { code, name }]);
          renderFlights();
        }, count((f) => f.segments.some((s) => s.code === code)))),
      h('p', { class: 'hint' }, 'Airlines you untick stay hidden in later searches.')),
    group('Stops', ...stops.map(([value, label]) =>
      h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'stops', checked: filters.maxStops === value, onchange: () => { filters.maxStops = value; renderFlights(); } }),
        label))),
    group('Departure time', ...TIME_BANDS.map((band) =>
      box(band.label, !filters.hiddenTimes.includes(band.id), () => {
        filters.hiddenTimes = toggle(filters.hiddenTimes, band.id);
        renderFlights();
      }, count((f) => timeBand(f.depart) === band.id)))),
    group('Where to buy', ...[['airline', 'Airline websites'], ['trip', 'Trip.com']].map(([kind, label]) =>
      box(label, !filters.hiddenSellers.includes(kind), () => {
        filters.hiddenSellers = toggle(filters.hiddenSellers, kind);
        renderFlights();
      }))),
  );
}

/* ---------- Results ---------- */

function legRow(flight) {
  const days = Math.round((Date.parse(flight.arrive.slice(0, 10)) - Date.parse(flight.depart.slice(0, 10))) / 864e5);
  const operators = [...new Set(flight.segments.map((s) => s.operator).filter(Boolean))];
  const stops = flight.stops ? `${plural(flight.stops, 'stop')}${flight.via.length ? ` via ${flight.via.join(', ')}` : ''}` : 'Nonstop';
  return h('div', { class: 'leg' },
    h('div', { class: 'times' }, `${flight.depart.slice(11)} – ${flight.arrive.slice(11)}`,
      days !== 0 && h('span', { class: 'muted' }, ` ${days > 0 ? '+' : ''}${plural(days, 'day')}`)),
    h('div', { class: 'names' }, airlineNames(flight).join(', '),
      h('div', { class: 'muted' },
        `${shortDate(flight.depart)}, ${flight.from} to ${flight.to}, ${flight.segments.map((s) => s.number).join(' + ')}`,
        operators.length > 0 && `, operated by ${operators.join(', ')}`)),
    h('div', { class: 'stops' }, duration(flight.minutes), h('div', { class: 'muted' }, stops)));
}

// Google hands the booking over with a form post, which opens the seller's site.
function sellerLink(seller) {
  if (seller.booking) {
    return h('form', { action: seller.booking.url, method: 'post', target: '_blank', rel: 'noopener' },
      [...new URLSearchParams(seller.booking.postData)].map(([name, value]) => h('input', { type: 'hidden', name, value })),
      h('button', { class: 'secondary' }, 'Open seller'));
  }
  const { from, to } = search.query;
  const href = seller.kind === 'trip'
    ? `https://www.trip.com/flights?dcity=${from.split(',')[0]}&acity=${to.split(',')[0]}`
    : airlineSite(seller.code);
  return href
    ? h('a', { class: 'link', href, target: '_blank', rel: 'noopener noreferrer' }, `Open ${seller.name}`)
    : h('span', { class: 'muted' }, 'Book on its website');
}

function sellerRow(entry, seller) {
  const cash = (v) => money(v, search.query.currency);
  const code = h('td', { 'data-label': 'Code' });
  const miles = h('td', { 'data-label': 'Cathay miles' });
  const pay = h('td', { 'data-label': 'You pay', class: 'pay' });
  const saving = (cell, off, label) => {
    cell.className = off ? 'off' : 'none';
    cell.replaceChildren(...(off ? [h('span', {}, `−${cash(off)}`, h('small', {}, label))] : ['–']));
  };
  // Only these cells change while typing, so the box and links stay put.
  const paint = () => {
    const c = costAt(entry, seller);
    saving(code, c?.codeOff, c?.code);
    saving(miles, c?.milesOff, `${c?.miles.toLocaleString()} miles`);
    pay.textContent = c ? cash(c.final) : '–';
  };
  paint();
  const key = exactKey(entry, seller);
  return h('tr', {},
    h('td', {}, seller.name, h('span', { class: 'tag' }, seller.kind === 'trip' ? 'Travel agent' : 'Airline website')),
    h('td', { 'data-label': 'Listed fare' }, seller.price ? cash(seller.price) : h('span', { class: 'muted' }, 'Not listed')),
    h('td', { 'data-label': 'Booking page price' },
      h('input', {
        class: 'exact', type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: entry.exact?.[key] ?? '',
        'aria-label': `Price on ${seller.name}'s booking page, in ${search.query.currency}`,
        oninput: (e) => {
          entry.exact = { ...entry.exact, [key]: Number(e.target.value) > 0 ? Number(e.target.value) : undefined };
          paint();
          renderSummary();
          remember();
        },
      })),
    code, miles, pay,
    h('td', {}, sellerLink(seller)));
}

function sellerTable(entry) {
  const price = (seller) => costAt(entry, seller)?.final ?? 1e12;
  const sellers = placesToBuy(entry).sort((a, b) => price(a) - price(b));
  if (!sellers.length) return h('p', { class: 'muted' }, 'Your filters hide every seller of this flight.');
  return h('table', { class: 'sellers' },
    h('thead', {}, h('tr', {}, ['Buy from', 'Listed fare', 'Booking page price', 'Code', 'Cathay miles', 'You pay', ''].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, sellers.map((seller) => sellerRow(entry, seller))));
}

function flightCard(entry) {
  const { flight, status } = entry;
  const card = h('li', { class: 'flight' }, h('div', { class: 'legs' }, legRow(flight), entry.back && legRow(entry.back)));

  if (entry.returns?.length > 1 && entry.back) {
    card.append(h('label', { class: 'field change-return' }, 'Return flight',
      h('select', {
        disabled: status === 'checking',
        onchange: (e) => priceEntry(entry, entry.returns[e.target.selectedIndex]),
      }, entry.returns.map((r) =>
        h('option', { selected: r.id === entry.back.id },
          `${r.depart.slice(11)} – ${r.arrive.slice(11)}, ${airlineNames(r).join(', ')}, ${r.stops ? plural(r.stops, 'stop') : 'nonstop'}`)))));
  }

  if (status === 'unchecked') {
    card.append(h('button', { type: 'button', class: 'secondary', onclick: () => priceEntry(entry) }, 'Check price'));
  } else if (status === 'checking') {
    card.append(h('p', { class: 'muted' }, 'Checking airline websites and Trip.com…'));
  } else if (status === 'failed') {
    card.append(h('p', { class: 'muted' }, entry.error),
      h('button', { type: 'button', class: 'secondary', onclick: () => priceEntry(entry) }, 'Try again'));
  } else {
    const noReturn = search.query.return && !entry.back;
    card.append(noReturn ? h('p', { class: 'muted' }, 'No return flight matches your filters.') : sellerTable(entry));
  }
  return card;
}

function renderSummary() {
  const shown = visible();
  const best = shown.filter((e) => e.status === 'checked').map(cheapest).filter(Boolean).sort((a, b) => a.final - b.final)[0];
  const checked = shown.filter((e) => e.status === 'checked').length;
  const hidden = search.flights.length - shown.length;
  $('summary').textContent = !search.flights.length
    ? 'No flights found. Try other dates or a nearby airport.'
    : !shown.length
      ? `Your filters hide all ${plural(search.flights.length, 'flight')}.`
      : [
        best && `Lowest so far: ${money(best.final, search.query.currency)} at ${best.seller.name}.`,
        `${checked} of ${plural(shown.length, 'flight')} priced${hidden ? `, ${hidden} hidden by filters` : ''}.`,
      ].filter(Boolean).join(' ');
}

function renderFlights() {
  if (!search) return;
  const shown = visible();
  const rank = (e) => (e.status === 'checked' ? cheapest(e)?.final ?? 1e12 : 1e13);
  const ordered = shown.map((e) => [rank(e), e]).sort((a, b) => a[0] - b[0]).map(([, e]) => e);
  renderSummary();
  $('searched-at').textContent = new Date(search.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('track').hidden = $('fare-note').hidden = !search.flights.length;
  $('flights').replaceChildren(...ordered.map(flightCard));

  const unchecked = shown.filter((e) => e.status === 'unchecked').length;
  const next = Math.min(BATCH, unchecked);
  $('more').hidden = !unchecked;
  $('more').disabled = shown.some((e) => e.status === 'checking');
  $('more').textContent = `Price ${next === 1 ? 'the next flight' : `the next ${next} flights`} (uses ${plural(next * (search.query.return ? 2 : 1), 'search', 'searches')})`;
  remember();
}

/* ---------- Tracking ---------- */

const perCheck = (depth, isReturn) => 1 + depth * (isReturn ? 2 : 1);

function openTrackForm() {
  const { currency } = search.query;
  const depth = h('select', {}, [1, 3, 5].map((n) => h('option', { value: n, selected: n === 3 }, plural(n, 'flight'))));
  const every = h('select', {}, [[1, 'Every day'], [3, 'Every 3 days'], [7, 'Every week']].map(([v, t]) => h('option', { value: v }, t)));
  const target = h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', placeholder: 'No target' });
  const usage = h('p', { class: 'hint' });
  const showCost = () => {
    const each = perCheck(Number(depth.value), search.query.return);
    const monthly = each * Math.ceil(30 / Number(every.value));
    usage.textContent = `Uses about ${monthly} searches a month. Your limit is ${state.cap}, and ${state.used} are used this month.`;
  };
  depth.addEventListener('change', showCost);
  every.addEventListener('change', showCost);
  showCost();
  $('track-form').replaceChildren(
    h('h3', {}, `Track ${search.label}`),
    h('div', { class: 'details' },
      h('label', { class: 'field' }, 'Check', every),
      h('label', { class: 'field' }, 'Flights to price each time', depth),
      h('label', { class: 'field' }, `Target price in ${currency}`, target)),
    h('p', { class: 'hint' }, "Uses the filters and miles you have set now. You'll get an email when the price reaches your target."),
    usage,
    h('div', { class: 'actions' },
      h('button', { class: 'primary' }, 'Start tracking'),
      h('button', { type: 'button', class: 'quiet', onclick: () => { $('track-form').hidden = true; } }, 'Cancel')));
  $('track-form').onsubmit = (e) => {
    e.preventDefault();
    attempt(async () => {
      const next = await api('addTrip', {
        query: search.query, filters, miles: milesFor(search.query.currency), label: search.label,
        target: target.value, depth: depth.value, everyDays: every.value,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      $('track-form').hidden = true;
      setState(next);
      showView('tracked');
      await checkNow(next.added);
    }, e.submitter);
  };
  $('track-form').hidden = false;
  every.focus();
}

// Prices one trip now. Google keeps the page waiting until it finishes.
const checking = new Set();
async function checkNow(id) {
  checking.add(id);
  renderTrips();
  try {
    const next = await api('checkTrip', { id });
    checking.delete(id);
    setState(next);
  } finally {
    if (checking.delete(id)) renderTrips();
  }
}

// Asks once more before deleting. Pop-up questions can be blocked inside Google's page.
function stopButton(trip) {
  let sure = false;
  return h('button', { type: 'button', class: 'quiet', onclick: ({ target }) => {
    if (sure) return attempt(async () => setState(await api('removeTrip', { id: trip.id })), target);
    sure = true;
    target.textContent = 'Delete this trip and its history?';
    return null;
  } }, 'Stop tracking');
}

function tripCard(trip) {
  const { query, history } = trip;
  const busy = trip.pending || checking.has(trip.id);
  const priced = history.filter((e) => e.best);
  const latest = history.at(-1);
  const best = latest?.best;
  const previous = priced.filter((e) => e !== latest).at(-1)?.best;
  const cash = (v) => money(v, query.currency);
  const card = h('article', { class: 'trip' });

  card.append(h('div', { class: 'trip-head' },
    h('div', {}, h('h3', {}, trip.label || `${query.from} to ${query.to}`),
      h('p', { class: 'muted' }, [
        longDate(query.depart) + (query.return ? ` to ${longDate(query.return)}` : ', one way'),
        plural(query.adults, 'traveller'),
        trip.filters.hiddenAirlines.length > 0 && `${plural(trip.filters.hiddenAirlines.length, 'airline')} hidden`,
      ].filter(Boolean).join(', '))),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'secondary', disabled: busy || trip.ended, onclick: () => attempt(() => checkNow(trip.id)) },
        busy ? 'Checking…' : `Check now (${plural(perCheck(trip.depth, query.return), 'search', 'searches')})`),
      stopButton(trip))));

  if (trip.ended) card.append(h('p', { class: 'muted' }, 'This trip has departed, so checks have stopped.'));
  if (trip.lastError && !busy) card.append(h('p', { class: 'failed' }, `Last check failed: ${trip.lastError}`));

  if (best) {
    const change = previous ? best.final - previous.final : 0;
    card.append(h('div', {},
      h('p', { class: 'now' }, cash(best.final)),
      h('p', {}, `${best.seller}, ${best.numbers.join(' and ')}`),
      h('p', { class: 'muted' }, howPriced(best, query.currency)),
      previous && h('p', { class: 'muted' }, change === 0 ? 'Same as the last check.' : `${change < 0 ? 'Down' : 'Up'} ${cash(Math.abs(change))} since the last check.`),
      trip.target > 0 && h('p', { class: best.final <= trip.target ? 'met' : 'muted' },
        best.final <= trip.target ? `✓ At or below your ${cash(trip.target)} target` : `${cash(best.final - trip.target)} above your ${cash(trip.target)} target`),
      trip.emailed && h('p', { class: 'muted' }, `Emailed you at ${cash(trip.emailed.price)} on ${shortDate(trip.emailed.at)}.`),
      trip.emailFailed && h('p', { class: 'failed' }, "Your target was reached, but Google couldn't send the email.")));
  } else if (latest) {
    card.append(h('p', {}, 'The last check found no airline-direct or Trip.com price that fits your filters.'));
  } else if (busy || !trip.lastError) {
    card.append(h('p', { class: 'muted' }, busy ? 'Running the first check. This can take a minute.' : 'The first check will run within the hour.'));
  }

  if (priced.length > 1) {
    card.append(
      priceChart(priced.map((e) => ({ at: e.at, value: e.best.final, seller: e.best.seller })),
        { target: trip.target, money: cash, day: shortDate }));
  }
  if (priced.length) {
    card.append(h('details', {}, h('summary', {}, 'All checks'),
      h('div', { class: 'scroll' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ['Checked', 'You pay', 'Buy from', 'How'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, history.toReversed().map((e) => h('tr', {},
          h('td', {}, shortDate(e.at)),
          h('td', { class: 'num' }, e.best ? cash(e.best.final) : 'None found'),
          h('td', {}, e.best?.seller ?? ''),
          h('td', {}, e.best ? howPriced(e.best, query.currency) : ''))))))));
  }
  return card;
}

/* ---------- Codes and settings ---------- */

function offerTerms(o) {
  return [
    o.type === 'percent' ? `${o.value}% off` : `${money(o.value, o.currency)} off`,
    o.maxDiscount > 0 && `up to ${money(o.maxDiscount, o.currency)}`,
    o.minSpend > 0 && `spend ${money(o.minSpend, o.currency)} or more`,
    o.onlyAirline && `${o.onlyAirline} flights only`,
    o.withMiles && 'works with miles',
  ].filter(Boolean).join(', ');
}

function renderOffers() {
  $('offer-list').replaceChildren(state.offers.length
    ? h('div', { class: 'panel scroll' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Code', 'Works on', 'Discount', 'Expires', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, state.offers.map((o) => h('tr', { class: o.expires < today() ? 'expired' : '' },
        h('td', {}, o.code),
        h('td', {}, o.seller === 'trip.com' ? 'Trip.com' : o.seller),
        h('td', {}, offerTerms(o)),
        h('td', {}, o.expires < today() ? `Expired ${longDate(o.expires)}` : longDate(o.expires)),
        h('td', {}, h('button', { type: 'button', class: 'quiet', 'aria-label': `Remove ${o.code}`, onclick: (e) => attempt(async () => setState(await api('removeOffer', { id: o.id })), e.target) }, 'Remove')))))))
    : h('p', {}, 'No codes yet, so prices show the fare without any code.'));
}

function renderSettings() {
  $('api-key').placeholder = state.hasKey ? 'Saved. Type a new key to replace it.' : '';
  $('cap').value = state.cap;
  $('usage').textContent = `Flighttracker has used ${plural(state.used, 'search', 'searches')} this month. It stops at the limit you set here.`;
}

function renderTrips() {
  $('trips').replaceChildren(...(state.trips.length
    ? state.trips.map(tripCard)
    : [h('p', {}, 'Nothing tracked yet. Search for a flight, then choose Track this trip.')]));
}

let poll;
function setState(next) {
  // Redrawing results would interrupt typing, so do it only when prices can change.
  const codesChanged = JSON.stringify(next.offers) !== JSON.stringify(state.offers);
  state = next;
  renderTrips();
  renderOffers();
  renderSettings();
  if (codesChanged) renderFlights();
  // Checks started elsewhere, such as the hourly ones, finish on their own.
  clearTimeout(poll);
  if (state.trips.some((t) => t.pending && !checking.has(t.id))) {
    poll = setTimeout(async () => {
      try { setState(await api('state')); } catch (err) { notify(err.message); }
    }, 5000);
  }
}

function showView(name) {
  for (const button of document.querySelectorAll('nav button')) {
    const current = button.dataset.view === name;
    $(button.dataset.view).hidden = !current;
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
}

async function start() {
  try {
    const { prefs: kept, last, ...next } = await api('start');
    if (kept) {
      prefs = kept;
      filters.hiddenAirlines = kept.hiddenAirlines;
    }
    setupForm();
    setState(next);
    $('nav').hidden = false;
    showView('search');
    restoreSearch(last);
  } catch (err) {
    notify(err.message);
  } finally {
    $('loading').hidden = true;
  }
}

/* ---------- Start ---------- */

const AIRLINES = ['Air China', 'Air France', 'AirAsia', 'All Nippon Airways', 'British Airways', 'Cathay Pacific', 'China Airlines', 'China Eastern', 'Emirates', 'Etihad', 'EVA Air', 'Finnair', 'Hong Kong Airlines', 'Hong Kong Express', 'Japan Airlines', 'Jetstar', 'KLM', 'Korean Air', 'Lufthansa', 'Malaysia Airlines', 'Qantas', 'Qatar Airways', 'Scoot', 'Singapore Airlines', 'Thai Airways', 'Turkish Airlines', 'United', 'Vietnam Airlines'];

$('airlines').append(...AIRLINES.map((value) => h('option', { value })));
$('sellers').append(...['Trip.com', ...AIRLINES].map((value) => h('option', { value })));

$('search-form').addEventListener('submit', (e) => { e.preventDefault(); attempt(runSearch); });
$('swap').addEventListener('click', () => { [$('from').value, $('to').value] = [$('to').value, $('from').value]; });
$('depart').addEventListener('change', () => { $('return').min = $('depart').value || today(); });
$('country').addEventListener('change', () => {
  $('currency').value = MARKETS.find((m) => m.country === $('country').value).currency;
  showMilesRate();
});
$('currency').addEventListener('change', showMilesRate);
$('miles').addEventListener('input', () => { showMilesNote(); rememberForm(); renderFlights(); });
$('per1000').addEventListener('input', () => {
  prefs.milesRates[$('currency').value] = Number($('per1000').value) || 0;
  remember();
  renderFlights();
});
$('more').addEventListener('click', () => priceNext());
$('track').addEventListener('click', openTrackForm);

$('offer-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  attempt(async () => {
    setState(await api('addOffer', { ...Object.fromEntries(new FormData(form)), withMiles: form.withMiles.checked }));
    for (const name of ['code', 'value', 'expires', 'minSpend', 'maxDiscount', 'onlyAirline']) form[name].value = '';
    form.withMiles.checked = false;
  }, e.submitter);
});
$('settings-form').addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(async () => {
    setState(await api('settings', { apiKey: $('api-key').value, cap: $('cap').value }));
    $('api-key').value = '';
    $('usage').textContent = `Saved. ${$('usage').textContent}`;
  }, e.submitter);
});
for (const button of document.querySelectorAll('nav button')) {
  button.addEventListener('click', () => { notify(null); showView(button.dataset.view); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

start();
