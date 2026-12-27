// Checks everything the page sends before it is used or stored.
import { ApiError } from './error.js';

const bad = (message) => new ApiError(message);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const amount = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function readQuery(q = {}) {
  const query = {
    from: text(q.from, 40).toUpperCase(),
    to: text(q.to, 40).toUpperCase(),
    depart: q.depart,
    return: q.return || null,
    adults: Math.trunc(Number(q.adults)) || 1,
    cabin: q.cabin,
    currency: text(q.currency, 3).toUpperCase(),
    country: text(q.country, 2).toLowerCase(),
  };
  const airports = /^[A-Z]{3}(,[A-Z]{3})*$/;
  if (!airports.test(query.from) || !airports.test(query.to)) throw bad('Choose where you fly from and to.');
  if (query.from === query.to) throw bad('The start and destination are the same.');
  if (!isDate(query.depart)) throw bad('Choose a departure date.');
  // Time zones differ, so allow a day either way.
  if (Date.parse(query.depart) < Date.now() - 2 * 86_400_000) throw bad('The departure date has passed.');
  if (query.return && !isDate(query.return)) throw bad('Choose a return date.');
  if (query.return && query.return < query.depart) throw bad('The return date is before the departure date.');
  if (query.adults < 1 || query.adults > 9) throw bad('Travellers must be between 1 and 9.');
  if (!['economy', 'premium', 'business', 'first'].includes(query.cabin)) throw bad('Choose a cabin.');
  if (!/^[A-Z]{3}$/.test(query.currency) || !/^[a-z]{2}$/.test(query.country)) {
    throw bad('Choose a currency and country.');
  }
  return query;
}

export function readFilters(f = {}) {
  const list = (v) => (Array.isArray(v) ? v.slice(0, 200) : []);
  return {
    hiddenAirlines: list(f.hiddenAirlines).map((a) => ({ code: text(a?.code, 3), name: text(a?.name) })),
    hiddenTimes: list(f.hiddenTimes).map((v) => text(v, 20)),
    hiddenSellers: list(f.hiddenSellers).map((v) => text(v, 20)),
    maxStops: f.maxStops == null ? null : Math.max(0, Math.trunc(Number(f.maxStops)) || 0),
  };
}

export const readMiles = (m) => ({ balance: amount(m?.balance), per1000: amount(m?.per1000) });

const readTimeZone = (v) => (/^[A-Za-z]+(\/[A-Za-z0-9_+-]+)*$/.test(v ?? '') ? v : 'UTC');

export const readTrip = (body) => ({
  id: Utilities.getUuid(),
  query: readQuery(body.query),
  filters: readFilters(body.filters),
  label: text(body.label, 120) || 'Tracked trip',
  miles: readMiles(body.miles),
  target: amount(body.target),
  depth: [1, 3, 5].includes(Number(body.depth)) ? Number(body.depth) : 3,
  everyDays: [1, 3, 7].includes(Number(body.everyDays)) ? Number(body.everyDays) : 1,
  timeZone: readTimeZone(body.timeZone),
  history: [],
  checkingSince: null,
  lastTry: 0,
  lastError: null,
  emailed: null,
  emailFailed: false,
});

export function readOffer(o = {}) {
  const offer = {
    id: Utilities.getUuid(),
    code: text(o.code, 40),
    seller: text(o.seller).toLowerCase() === 'trip.com' ? 'trip.com' : text(o.seller),
    type: o.type === 'percent' ? 'percent' : 'fixed',
    value: amount(o.value),
    currency: text(o.currency, 3).toUpperCase(),
    minSpend: amount(o.minSpend),
    maxDiscount: amount(o.maxDiscount),
    expires: isDate(o.expires) ? o.expires : null,
    onlyAirline: text(o.onlyAirline),
    withMiles: o.withMiles === true,
  };
  if (!offer.code) throw bad('Enter the discount code.');
  if (!offer.seller) throw bad('Choose where the code works.');
  if (!offer.value) throw bad('Enter how much the code takes off.');
  if (offer.type === 'percent' && offer.value > 100) throw bad('A percentage discount cannot be over 100.');
  if (!offer.expires) throw bad('Enter the date the code expires.');
  return offer;
}

export function readSettings(body, current) {
  const next = { ...current };
  if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
    next.serpApiKey = text(body.apiKey, 200);
    if (!/^[A-Za-z0-9]+$/.test(next.serpApiKey)) throw bad("That doesn't look like a SerpApi key. Copy it again from your SerpApi account.");
  }
  if (body.cap !== undefined) {
    next.cap = Math.trunc(Number(body.cap));
    if (!(next.cap >= 1)) throw bad('The monthly limit must be at least 1.');
  }
  return next;
}

// What the page fills in again next time.
export function readPrefs(p) {
  const form = {};
  for (const id of ['from', 'to', 'depart', 'return', 'adults', 'cabin', 'miles', 'country', 'currency']) {
    form[id] = text(p?.form?.[id]);
  }
  const milesRates = {};
  for (const [currency, rate] of Object.entries(p?.milesRates ?? {}).slice(0, 50)) {
    if (/^[A-Z]{3}$/.test(currency)) milesRates[currency] = amount(rate);
  }
  return { form, milesRates, hiddenAirlines: readFilters(p).hiddenAirlines };
}
