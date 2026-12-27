import {
  MIN_MILES, TIME_BANDS, airlineNames, finalPrice, passesFilters, sellerAllowed, timeBand,
} from '/pricing.js';
import { MILES_RATES, PLACES, airlineSite, toAirport } from '/places.js';
import { priceChart } from '/chart.js';

const PAGE = 15; // Flights shown at a time.
const TRIP = { name: 'Trip.com', kind: 'trip' };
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

const saved = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing. */ }
  },
};

const money = (value, currency) =>
  new Intl.NumberFormat('en', {
    style: 'currency', currency, currencyDisplay: 'code',
    minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(value).replace(/\u00a0/g, ' ');
const shortDate = (value) =>
  new Date(typeof value === 'string' ? `${value.slice(0, 10)}T12:00` : value)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const longDate = (value) =>
  new Date(`${value}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const duration = (min) => (min == null ? '' : `${Math.floor(min / 60)}h ${pad(min % 60)}m`);

let state = { hasKey: false, cap: 300, used: 0, currency: null, offers: [], trips: [] };
let search = null; // The last results, plus the return flight and Trip.com price chosen for each flight.
let filters = { hiddenAirlines: saved.get('hiddenAirlines', []), hiddenTimes: [], maxStops: null };

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error("Couldn't reach Flighttracker. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({ error: 'Flighttracker is unavailable. Try again in a minute.' }));
  if (res.status === 401 && path !== '/api/login') showView(false);
  if (!res.ok) throw new Error(data.error);
  return data;
}

function notify(message) {
  $('notice').textContent = message ?? '';
  $('notice').hidden = !message;
  if (message) $('notice').scrollIntoView({ block: 'nearest' });
}

async function attempt(work) {
  notify(null);
  try { return await work(); } catch (err) { notify(err.message); return null; }
}

/* ---------- Search form ---------- */

const currency = () => search?.currency ?? state.currency ?? 'USD';
const milesRate = () => saved.get('milesRates', {})[currency()] ?? MILES_RATES[currency()] ?? 0;
const miles = () => ({ balance: Number($('miles').value) || 0, per1000: Number($('per1000').value) || 0 });
const FIELDS = ['from', 'to', 'depart', 'return', 'adults', 'cabin', 'miles'];

function setupForm() {
  $('places').append(...PLACES.map((p) => h('option', { value: p.label })));
  $('offer-currency').append(...Object.keys(MILES_RATES).sort().map((c) => h('option', { value: c }, c)));
  const last = saved.get('form', {});
  for (const id of FIELDS) if (last[id]) $(id).value = last[id];
  $('depart').min = $('return').min = today();
  if ($('depart').value < today()) $('depart').value = $('return').value = '';
}

// Fares arrive in the currency of the Duffel account, so the miles rate follows it.
function showCurrency() {
  if ($('per1000-unit').textContent === currency()) return;
  $('per1000-unit').textContent = currency();
  $('per1000').value = milesRate() || '';
  $('offer-currency').value = currency();
}

function showMilesNote() {
  const balance = Number($('miles').value) || 0;
  $('miles-note').textContent = balance > 0 && balance < MIN_MILES
    ? `Cathay needs at least ${MIN_MILES.toLocaleString()} miles per booking, so these won't be used.`
    : "Miles only reduce the price on Cathay Pacific's own website. The rate is a rough estimate from 2021 reviews. Replace it with what Cathay's checkout shows you.";
}

const rememberForm = () => saved.set('form', Object.fromEntries(FIELDS.map((id) => [id, $(id).value])));

function readForm() {
  const from = toAirport($('from').value);
  const to = toAirport($('to').value);
  if (!from) throw new Error('Choose where you fly from. Pick a city from the list or type an airport code.');
  if (!to) throw new Error('Choose where you fly to. Pick a city from the list or type an airport code.');
  return {
    from, to, depart: $('depart').value, return: $('return').value || null,
    adults: Number($('adults').value), cabin: $('cabin').value,
  };
}

async function runSearch() {
  if (!state.hasKey) throw new Error('Add your Duffel key in Settings before your first search.');
  const query = readForm();
  rememberForm();
  $('go').disabled = true;
  $('go').textContent = 'Asking airlines…';
  $('results').classList.add('stale');
  try {
    const found = await api('POST', '/api/search', { query });
    state.used = found.used;
    state.currency = found.currency ?? state.currency;
    const cards = new Map();
    for (const fare of found.fares) {
      if (!cards.has(fare.out)) cards.set(fare.out, { out: found.flights[fare.out], backs: new Map(), chosen: null, tripPrices: {} });
      const { backs } = cards.get(fare.out);
      if (!backs.has(fare.back)) backs.set(fare.back, { flight: found.flights[fare.back] ?? null, fares: [] });
      backs.get(fare.back).fares.push(fare);
    }
    search = {
      query, currency: found.currency, live: found.live, limit: PAGE, cards: [...cards.values()],
      flights: Object.values(found.flights),
      label: `${$('from').value.trim()} to ${$('to').value.trim()}`,
    };
    filters = { ...filters, hiddenTimes: [], maxStops: null };
    $('track-form').hidden = true;
    $('sample').hidden = found.live;
    $('results').hidden = false;
    if (matchMedia('(max-width: 820px)').matches) $('filters').open = false;
    showCurrency();
    renderSettings();
    renderFilters();
    renderFlights();
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } finally {
    $('go').disabled = false;
    $('go').textContent = 'Search flights';
    $('results').classList.remove('stale');
  }
}

/* ---------- Prices ---------- */

const cost = (price, seller, ...flights) => ({
  seller,
  ...finalPrice({
    price, currency: search.currency, seller, airlineNames: airlineNames(...flights),
    offers: state.offers, miles: miles(), today: today(),
  }),
});

// Everything needed to show one outbound flight, or null if filters hide it.
function view(card) {
  if (!passesFilters(card.out, filters)) return null;
  const pairs = [...card.backs]
    .filter(([, { flight }]) => !flight || passesFilters(flight, filters, { ignoreTimes: true }))
    .map(([id, { flight, fares }]) => {
      const rows = fares.filter((f) => sellerAllowed(f.seller, filters)).map((f) => cost(f.price, f.seller, card.out, flight));
      const typed = card.tripPrices[id];
      if (typed > 0) rows.push(cost(typed, TRIP, card.out, flight));
      rows.sort((a, b) => a.final - b.final);
      return { id, flight, rows };
    })
    .filter((pair) => pair.rows.length)
    .sort((a, b) => a.rows[0].final - b.rows[0].final);
  if (!pairs.length) return null;
  return { card, pairs, pair: pairs.find((p) => p.id === card.chosen) ?? pairs[0] };
}

/* ---------- Filters ---------- */

function renderFilters() {
  const outbound = search.cards.map((c) => c.out);
  const count = (test) => outbound.filter(test).length;
  const toggle = (list, value) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  const box = (label, checked, onchange, n) =>
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange }), label,
      n != null && h('span', { class: 'count' }, String(n)));
  const group = (title, ...rows) => h('fieldset', {}, h('legend', {}, title), h('div', {}, ...rows));

  // Hidden airlines stay listed even when this search didn't find them.
  const airlines = new Map(filters.hiddenAirlines.map((a) => [a.code, a.name]));
  for (const flight of search.flights) for (const s of flight.segments) airlines.set(s.code, s.airline);
  const isHidden = (code) => filters.hiddenAirlines.some((a) => a.code === code);
  const setAirlines = (list) => {
    filters.hiddenAirlines = list;
    saved.set('hiddenAirlines', list);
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
    group(search.query.return ? 'Outbound departure' : 'Departure time', ...TIME_BANDS.map((band) =>
      box(band.label, !filters.hiddenTimes.includes(band.id), () => {
        filters.hiddenTimes = toggle(filters.hiddenTimes, band.id);
        renderFlights();
      }, count((f) => timeBand(f.depart) === band.id)))),
  );
}

/* ---------- Results ---------- */

function legRow(flight) {
  const days = Math.round((Date.parse(flight.arrive.slice(0, 10)) - Date.parse(flight.depart.slice(0, 10))) / 864e5);
  const operators = [...new Set(flight.segments.map((s) => s.operator).filter(Boolean))];
  const stops = flight.stops ? `${plural(flight.stops, 'stop')}${flight.via.length ? ` via ${flight.via.join(', ')}` : ''}` : 'Nonstop';
  return h('div', { class: 'leg' },
    h('div', { class: 'times' }, `${flight.depart.slice(11, 16)} – ${flight.arrive.slice(11, 16)}`,
      days !== 0 && h('span', { class: 'muted' }, ` ${days > 0 ? '+' : ''}${plural(days, 'day')}`)),
    h('div', { class: 'names' }, airlineNames(flight).join(', '),
      h('div', { class: 'muted' },
        `${shortDate(flight.depart)}, ${flight.from} to ${flight.to}, ${flight.segments.map((s) => s.number).join(' + ')}`,
        operators.length > 0 && `, operated by ${operators.join(', ')}`)),
    h('div', { class: 'stops' }, duration(flight.minutes), h('div', { class: 'muted' }, stops)));
}

function sellerLink({ name, kind, code }) {
  const { from, to } = search.query;
  const href = kind === 'trip' ? `https://www.trip.com/flights?dcity=${from}&acity=${to}` : airlineSite(code);
  if (!href) return h('span', { class: 'muted' }, 'Book on its website');
  return h('a', { class: 'link', href, target: '_blank', rel: 'noopener noreferrer' }, `Open ${name}`);
}

function sellerTable(rows) {
  const cash = (v) => money(v, search.currency);
  return h('table', { class: 'sellers' },
    h('thead', {}, h('tr', {}, ['Buy from', 'Fare', 'Code', 'Cathay miles', 'You pay', ''].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {},
      h('td', {}, r.seller.name, h('span', { class: 'tag' }, r.seller.kind === 'trip' ? 'Price you entered' : 'Airline fare')),
      h('td', { 'data-label': 'Fare' }, cash(r.cash)),
      h('td', { 'data-label': 'Code', class: r.code ? 'off' : 'none' },
        r.code ? h('span', {}, `−${cash(r.codeOff)}`, h('small', {}, r.code)) : '–'),
      h('td', { 'data-label': 'Cathay miles', class: r.miles ? 'off' : 'none' },
        r.miles ? h('span', {}, `−${cash(r.milesOff)}`, h('small', {}, `${r.miles.toLocaleString()} miles`)) : '–'),
      h('td', { 'data-label': 'You pay', class: 'pay' }, cash(r.final)),
      h('td', {}, sellerLink(r.seller))))));
}

function flightCard({ card, pairs, pair }) {
  const node = h('li', { class: 'flight' },
    h('div', { class: 'legs' }, legRow(card.out), pair.flight && legRow(pair.flight)));
  if (pairs.length > 1) {
    node.append(h('label', { class: 'field change-return' }, 'Return flight',
      h('select', { onchange: (e) => { card.chosen = pairs[e.target.selectedIndex].id; renderFlights(); } },
        pairs.map((p) => h('option', { selected: p === pair },
          `${p.flight.depart.slice(11, 16)}, ${airlineNames(p.flight).join(', ')}, ${p.flight.stops ? plural(p.flight.stops, 'stop') : 'nonstop'}, ${money(p.rows[0].final, search.currency)}`)))));
  }
  const typed = card.tripPrices[pair.id];
  node.append(sellerTable(pair.rows),
    h('div', { class: 'trip-price' },
      h('label', { class: 'field' }, `Trip.com's price in ${search.currency}`,
        h('input', {
          type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: typed ?? '',
          onchange: (e) => { card.tripPrices[pair.id] = Number(e.target.value) || undefined; card.chosen = pair.id; renderFlights(); },
        })),
      !typed && sellerLink(TRIP)));
  return node;
}

function renderFlights() {
  if (!search) return;
  const shown = search.cards.map(view).filter(Boolean).sort((a, b) => a.pair.rows[0].final - b.pair.rows[0].final);
  const best = shown[0]?.pair.rows[0];
  const hidden = search.cards.length - shown.length;
  const flights = plural(search.cards.length, 'flight');
  $('summary').textContent = !search.cards.length
    ? 'No flights found. Try other dates or a nearby airport.'
    : !shown.length
      ? `Your filters hide all ${flights}.`
      : `Lowest: ${money(best.final, search.currency)} with ${best.seller.name}. ${flights} found${hidden ? `, ${hidden} hidden by filters` : ''}.`;
  $('track').hidden = $('fare-note').hidden = !search.cards.length;
  $('flights').replaceChildren(...shown.slice(0, search.limit).map(flightCard));
  const left = shown.length - search.limit;
  $('more').hidden = left <= 0;
  $('more').textContent = `Show ${Math.min(PAGE, left)} more`;
}

/* ---------- Tracking ---------- */

function openTrackForm() {
  const every = h('select', {}, [[1, 'Every day'], [3, 'Every 3 days'], [7, 'Every week']].map(([v, t]) => h('option', { value: v }, t)));
  const target = h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', placeholder: 'No target' });
  $('track-form').replaceChildren(
    h('h3', {}, `Track ${search.label}`),
    h('div', { class: 'details' },
      h('label', { class: 'field' }, 'Check', every),
      h('label', { class: 'field' }, `Target price in ${search.currency}`, target)),
    h('p', { class: 'hint' }, 'Uses the filters and miles you have set now. Each check counts as one search.'),
    h('div', { class: 'actions' },
      h('button', { class: 'primary' }, 'Start tracking'),
      h('button', { type: 'button', class: 'quiet', onclick: () => { $('track-form').hidden = true; } }, 'Cancel')));
  $('track-form').onsubmit = (e) => {
    e.preventDefault();
    attempt(async () => {
      setState(await api('POST', '/api/trips', {
        query: search.query, filters, miles: miles(), label: search.label, target: target.value, everyDays: every.value,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }));
      $('track-form').hidden = true;
      location.hash = '#tracked';
    });
  };
  $('track-form').hidden = false;
  every.focus();
}

function priceMeaning(best) {
  const { currency } = best;
  const parts = [`Fare ${money(best.cash, currency)}`];
  if (best.code) parts.push(`code ${best.code} −${money(best.codeOff, currency)}`);
  if (best.miles) parts.push(`${best.miles.toLocaleString()} miles −${money(best.milesOff, currency)}`);
  return parts.join(', ');
}

function tripCard(trip) {
  const { query, history } = trip;
  const priced = history.filter((e) => e.best);
  const latest = history.at(-1);
  const best = latest?.best;
  const previous = priced.filter((e) => e !== latest).at(-1)?.best;
  const cash = (v) => money(v, best?.currency ?? priced.at(-1)?.best.currency ?? currency());
  const card = h('article', { class: 'trip' });

  card.append(h('div', { class: 'trip-head' },
    h('div', {}, h('h3', {}, trip.label || `${query.from} to ${query.to}`),
      h('p', { class: 'muted' }, [
        longDate(query.depart) + (query.return ? ` to ${longDate(query.return)}` : ', one way'),
        plural(query.adults, 'traveller'),
        trip.filters.hiddenAirlines.length > 0 && `${plural(trip.filters.hiddenAirlines.length, 'airline')} hidden`,
      ].filter(Boolean).join(', '))),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'secondary', disabled: trip.pending || trip.ended, onclick: () => attempt(async () => setState(await api('POST', `/api/trips/check?id=${trip.id}`))) },
        trip.pending && !trip.ended ? 'Checking…' : 'Check now'),
      h('button', { type: 'button', class: 'quiet', onclick: () => {
        if (confirm(`Stop tracking ${trip.label} and delete its price history?`)) {
          attempt(async () => setState(await api('DELETE', `/api/trips?id=${trip.id}`)));
        }
      } }, 'Stop tracking'))));

  if (trip.ended) card.append(h('p', { class: 'muted' }, 'This trip has departed, so checks have stopped.'));
  if (latest?.live === false) card.append(h('p', { class: 'failed' }, "This price isn't real, because your Duffel key is a test key."));
  if (trip.lastError) card.append(h('p', { class: 'failed' }, `Last check failed: ${trip.lastError}`));

  if (best) {
    const change = previous ? best.final - previous.final : 0;
    card.append(h('div', {},
      h('p', { class: 'now' }, cash(best.final)),
      h('p', {}, `${best.seller}, ${best.numbers.join(' and ')}`),
      h('p', { class: 'muted' }, priceMeaning(best)),
      previous && h('p', { class: 'muted' }, change === 0 ? 'Same as the last check.' : `${change < 0 ? 'Down' : 'Up'} ${cash(Math.abs(change))} since the last check.`),
      trip.target > 0 && h('p', { class: best.final <= trip.target ? 'met' : 'muted' },
        best.final <= trip.target ? `✓ At or below your ${cash(trip.target)} target` : `${cash(best.final - trip.target)} above your ${cash(trip.target)} target`)));
  } else if (latest) {
    card.append(h('p', {}, 'The last check found no fare that fits your filters.'));
  } else if (!trip.lastError) {
    card.append(h('p', { class: 'muted' }, 'Running the first check. This can take a minute.'));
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
          h('td', {}, e.best ? priceMeaning(e.best) : ''))))))));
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
        h('td', {}, h('button', { type: 'button', class: 'quiet', 'aria-label': `Remove ${o.code}`, onclick: () => attempt(async () => setState(await api('DELETE', `/api/offers?id=${o.id}`))) }, 'Remove')))))))
    : h('p', {}, 'No codes yet, so prices show the fare without any code.'));
}

function renderSettings() {
  $('api-key').placeholder = state.hasKey ? 'Saved. Type a new key to replace it.' : '';
  $('cap').value = state.cap;
  $('usage').textContent = `${plural(state.used, 'search', 'searches')} used this month. Duffel charges US$0.005 for each search beyond 1,500 per booking, so ${state.cap.toLocaleString()} searches cost at most US$${(state.cap * 0.005).toFixed(2)}.`;
}

let poll;
function setState(next) {
  state = next;
  $('trips').replaceChildren(...(state.trips.length
    ? state.trips.map(tripCard)
    : [h('p', {}, 'Nothing tracked yet. ', h('a', { href: '#search' }, 'Search for a flight'), ', then choose Track this trip.')]));
  showCurrency();
  renderOffers();
  renderSettings();
  renderFlights();
  clearTimeout(poll);
  if (state.trips.some((t) => t.pending && !t.ended)) {
    poll = setTimeout(async () => {
      try { setState(await api('GET', '/api/state')); } catch (err) { notify(err.message); }
    }, 2000);
  }
}

let signedIn = false;
function showView(allowed = signedIn) {
  signedIn = allowed;
  const views = ['search', 'tracked', 'codes', 'settings'];
  const wanted = location.hash.slice(1);
  const id = !signedIn ? 'login' : views.includes(wanted) ? wanted : 'search';
  for (const v of ['login', ...views]) $(v).hidden = v !== id;
  $('nav').hidden = !signedIn;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === `#${id}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
}

async function start() {
  const next = await api('GET', '/api/state');
  showView(true);
  setState(next);
  showMilesNote();
}

/* ---------- Start ---------- */

const AIRLINES = ['Air China', 'Air France', 'AirAsia', 'All Nippon Airways', 'British Airways', 'Cathay Pacific', 'China Airlines', 'China Eastern', 'Emirates', 'Etihad', 'EVA Air', 'Finnair', 'Hong Kong Airlines', 'Hong Kong Express', 'Japan Airlines', 'Jetstar', 'KLM', 'Korean Air', 'Lufthansa', 'Malaysia Airlines', 'Qantas', 'Qatar Airways', 'Scoot', 'Singapore Airlines', 'Thai Airways', 'Turkish Airlines', 'United', 'Vietnam Airlines'];

setupForm();
$('airlines').append(...AIRLINES.map((value) => h('option', { value })));
$('sellers').append(...['Trip.com', ...AIRLINES].map((value) => h('option', { value })));

$('search-form').addEventListener('submit', (e) => { e.preventDefault(); attempt(runSearch); });
$('swap').addEventListener('click', () => { [$('from').value, $('to').value] = [$('to').value, $('from').value]; });
$('depart').addEventListener('change', () => { $('return').min = $('depart').value || today(); });
$('miles').addEventListener('input', () => { showMilesNote(); rememberForm(); renderFlights(); });
$('per1000').addEventListener('input', () => {
  saved.set('milesRates', { ...saved.get('milesRates', {}), [currency()]: Number($('per1000').value) || 0 });
  renderFlights();
});
$('more').addEventListener('click', () => { search.limit += PAGE; renderFlights(); });
$('track').addEventListener('click', openTrackForm);

$('offer-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  attempt(async () => {
    setState(await api('POST', '/api/offers', { ...Object.fromEntries(new FormData(form)), withMiles: form.withMiles.checked }));
    for (const name of ['code', 'value', 'expires', 'minSpend', 'maxDiscount', 'onlyAirline']) form[name].value = '';
    form.withMiles.checked = false;
  });
});
$('settings-form').addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(async () => {
    setState(await api('POST', '/api/settings', { apiKey: $('api-key').value, cap: $('cap').value }));
    $('api-key').value = '';
    $('usage').textContent = `Saved. ${$('usage').textContent}`;
  });
});
addEventListener('hashchange', () => { notify(null); showView(); });

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(async () => {
    await api('POST', '/api/login', { password: $('password').value });
    $('password').value = '';
    await start();
  });
});
$('logout').addEventListener('click', () => attempt(async () => {
  await api('POST', '/api/logout');
  location.reload();
}));

// Not being signed in yet is expected on a first visit, so it isn't an error.
start().catch((err) => { if (err.message !== 'Sign in first.') { showView(false); notify(err.message); } });
