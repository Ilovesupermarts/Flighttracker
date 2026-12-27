import {
  airlineNames, finalPrice, milesDiscount, nameKey, passesFilters, sellerAllowed,
} from './pricing.js';

const HOUR = 3_600_000;

const CUT_OFF = 7 * 60_000; // Google stops a script after six minutes.

export const dateIn = (timeZone, at = Date.now()) => Utilities.formatDate(new Date(at), timeZone, 'yyyy-MM-dd');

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
export function priceFlight(api, query, flight, filters, returnFlight = null) {
  let returns = null;
  let back = returnFlight;
  if (query.return && !back) {
    returns = api.returns(query, flight.token).filter((f) =>
      passesFilters(f, filters, { ignoreTimes: true }),
    );
    back = returns[0] ?? null;
    if (!back) return { returns: [], back: null, sellers: [] };
  }
  const token = query.return ? back.token : flight.token;
  const sellers = api.sellers(query, token, airlineNames(flight, back));
  return { returns, back, sellers };
}

// The lowest price for a tracked trip, after filters, codes and miles.
export function findBest(api, trip, offers, today) {
  const { query, filters, miles, depth } = trip;
  const flights = rankFlights(api.outbound(query), miles).filter((f) => passesFilters(f, filters));
  let best = null;
  for (const flight of flights.slice(0, depth)) {
    const { back, sellers } = priceFlight(api, query, flight, filters);
    for (const seller of sellers.filter((s) => sellerAllowed(s, filters))) {
      const cost = finalPrice({
        price: seller.price, currency: query.currency, seller,
        airlineNames: airlineNames(flight, back), offers, miles, today,
      });
      if (!best || cost.final < best.final) {
        best = {
          ...cost,
          seller: seller.name,
          numbers: [flight, back].filter(Boolean).map((f) => f.segments.map((s) => s.number).join(', ')),
        };
      }
    }
  }
  return best;
}

export const hasLeft = (trip, now = Date.now()) => trip.query.depart < dateIn(trip.timeZone, now);

// True while a check is running. One that never finished stops counting.
export const isChecking = (trip, now = Date.now()) => Boolean(trip.checkingSince) && now - trip.checkingSince < CUT_OFF;

// When a trip should next be checked, or null once it has departed.
export function nextCheck(trip, now = Date.now()) {
  if (hasLeft(trip, now)) return null;
  // After a failure wait six hours, so repeated failures can't use up the allowance.
  if (trip.lastError) return trip.lastTry + 6 * HOUR;
  return trip.lastTry + trip.everyDays * 24 * HOUR;
}
