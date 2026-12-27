// Checks everything the browser sends before it is used or stored.
import { ApiError } from './duffel.js';

const bad = (message) => new ApiError(message, 400);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const amount = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function readQuery(q = {}) {
  const query = {
    from: text(q.from, 3).toUpperCase(),
    to: text(q.to, 3).toUpperCase(),
    depart: q.depart,
    return: q.return || null,
    adults: Math.trunc(Number(q.adults)) || 1,
    cabin: q.cabin,
  };
  const airport = /^[A-Z]{3}$/;
  if (!airport.test(query.from) || !airport.test(query.to)) throw bad('Choose where you fly from and to.');
  if (query.from === query.to) throw bad('The start and destination are the same.');
  if (!isDate(query.depart)) throw bad('Choose a departure date.');
  // The server runs on UTC, so allow a day for travellers behind it.
  if (Date.parse(query.depart) < Date.now() - 2 * 86_400_000) throw bad('The departure date has passed.');
  if (query.return && !isDate(query.return)) throw bad('Choose a return date.');
  if (query.return && query.return < query.depart) throw bad('The return date is before the departure date.');
  if (query.adults < 1 || query.adults > 9) throw bad('Travellers must be between 1 and 9.');
  if (!['economy', 'premium', 'business', 'first'].includes(query.cabin)) throw bad('Choose a cabin.');
  return query;
}

function readFilters(f = {}) {
  const list = (v) => (Array.isArray(v) ? v.slice(0, 200) : []);
  return {
    hiddenAirlines: list(f.hiddenAirlines).map((a) => ({ code: text(a?.code, 3), name: text(a?.name) })),
    hiddenTimes: list(f.hiddenTimes).map((v) => text(v, 20)),
    maxStops: f.maxStops == null ? null : Math.max(0, Math.trunc(Number(f.maxStops)) || 0),
  };
}

function readTimeZone(v) {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: v }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export const readTrip = (body) => ({
  id: crypto.randomUUID(),
  query: readQuery(body.query),
  filters: readFilters(body.filters),
  label: text(body.label, 120),
  miles: { balance: amount(body.miles?.balance), per1000: amount(body.miles?.per1000) },
  target: amount(body.target),
  everyDays: [1, 3, 7].includes(Number(body.everyDays)) ? Number(body.everyDays) : 1,
  timeZone: readTimeZone(body.timeZone),
  history: [],
  pending: true,
  lastTry: 0,
  lastError: null,
});

export function readOffer(o = {}) {
  const offer = {
    id: crypto.randomUUID(),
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
    next.apiKey = text(body.apiKey, 300);
    if (!/^duffel_(live|test)_/.test(next.apiKey)) throw bad('A Duffel key starts with duffel_live_ or duffel_test_.');
  }
  if (body.cap !== undefined) {
    next.cap = Math.trunc(Number(body.cap));
    if (!(next.cap >= 1)) throw bad('The monthly limit must be at least 1.');
  }
  return next;
}
