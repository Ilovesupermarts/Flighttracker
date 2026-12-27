import {
  airlineNames, finalPrice, milesDiscount, nameKey, passesFilters, sellerAllowed,
} from '../public/pricing.js';

const HOUR = 3_600_000;

export const dateIn = (timeZone, at = Date.now()) => new Date(at).toLocaleDateString('en-CA', { timeZone });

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
    if (!back) return { returns: [], back: null, sellers: [] };
  }
  const token = query.return ? back.token : flight.token;
  const sellers = await api.sellers(query, token, airlineNames(flight, back));
  return { returns, back, sellers };
}

// The lowest price for a tracked trip, after filters, codes and miles.
export async function checkTrip(api, trip, offers, today) {
  const { query, filters, miles, depth } = trip;
  const flights = rankFlights(await api.outbound(query), miles).filter((f) => passesFilters(f, filters));
  let best = null;
  for (const flight of flights.slice(0, depth)) {
    const { back, sellers } = await priceFlight(api, query, flight, filters);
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

// When a trip should next be checked, or null once it has departed.
export function nextCheck(trip, now = Date.now()) {
  if (hasLeft(trip, now)) return null;
  if (trip.pending) return now;
  // After a failure wait six hours, so a bad key can't use up the allowance.
  if (trip.lastError) return trip.lastTry + 6 * HOUR;
  return trip.lastTry + trip.everyDays * 24 * HOUR;
}
