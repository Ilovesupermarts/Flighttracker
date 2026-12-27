import { finalPrice, milesDiscount, nameKey, passesFilters, sellerAllowed } from '../shared/pricing.js';

const HOUR = 3_600_000;
export const localDate = (d = new Date()) => d.toLocaleDateString('en-CA');

export const airlineNames = (...flights) => [
  ...new Set(flights.filter(Boolean).flatMap((f) => f.segments.map((s) => s.airline))),
];

// Decides which flights are worth pricing first. Cathay flights are judged after
// the miles come off, or a few cheaper-looking fares would crowd them out.
export function rankFlights(flights, miles) {
  const likely = (f) => {
    const cathay = Number.isFinite(f.hint) && f.segments.some((s) => nameKey(s.airline) === 'cathaypacific');
    return cathay ? f.hint - milesDiscount(f.hint, miles).off : f.hint;
  };
  return [...flights].sort((a, b) => (likely(a) < likely(b) ? -1 : likely(a) > likely(b) ? 1 : 0));
}

// Looks up trusted sellers for one flight. For a return trip it pairs the
// outbound with the cheapest return that passes the filters, unless one was picked.
export async function priceFlight(api, query, flight, filters, returnFlight = null) {
  let returns = null;
  let back = returnFlight;
  if (query.return && !back) {
    returns = (await api.returns(query, flight.token)).filter((f) =>
      passesFilters(f, filters, { ignoreTimes: true }),
    );
    back = returns[0] ?? null;
    if (!back) return { returns: [], back: null, sellers: [], hidden: 0 };
  }
  const token = query.return ? back.token : flight.token;
  const { sellers, hidden } = await api.sellers(query, token, airlineNames(flight, back));
  return { returns, back, sellers, hidden };
}

export async function checkTrip(api, trip, offers, now = new Date()) {
  const { query, filters, miles, depth } = trip;
  const flights = rankFlights(await api.outbound(query), miles).filter((f) => passesFilters(f, filters));
  let best = null;
  for (const flight of flights.slice(0, depth)) {
    const { back, sellers } = await priceFlight(api, query, flight, filters);
    for (const seller of sellers.filter((s) => sellerAllowed(s, filters))) {
      const cost = finalPrice({
        price: seller.price,
        currency: query.currency,
        seller,
        airlineNames: airlineNames(flight, back),
        offers,
        miles,
        today: localDate(now),
      });
      if (!best || cost.final < best.final) {
        best = {
          ...cost,
          seller: seller.name,
          airlines: airlineNames(flight, back),
          numbers: [flight, back].filter(Boolean).map((f) => f.segments.map((s) => s.number).join(', ')),
        };
      }
    }
  }
  return best;
}

export function isDue(trip, now = Date.now()) {
  if (trip.query.depart < localDate(new Date(now))) return false;
  // After a failure wait six hours, so a broken key can't use up the allowance.
  if (trip.lastError) return now - trip.lastTry >= 6 * HOUR;
  // An hour of slack keeps a daily check from drifting later each day.
  return !trip.lastTry || now - trip.lastTry >= trip.everyDays * 24 * HOUR - HOUR;
}

export const searchesPerCheck = (trip) => 1 + trip.depth * (trip.query.return ? 2 : 1);
