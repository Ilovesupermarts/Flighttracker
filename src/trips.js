import { airlineNames, finalPrice, passesFilters, sellerAllowed } from '../public/pricing.js';

const HOUR = 3_600_000;

export const dateIn = (timeZone, at = Date.now()) => new Date(at).toLocaleDateString('en-CA', { timeZone });

// The lowest price for a tracked trip, after filters, codes and miles.
export function bestFare(results, trip, offers, today) {
  let best = null;
  for (const fare of results.fares) {
    const out = results.flights[fare.out];
    const back = fare.back && results.flights[fare.back];
    if (!sellerAllowed(fare.seller, trip.filters) || !passesFilters(out, trip.filters)) continue;
    if (back && !passesFilters(back, trip.filters, { ignoreTimes: true })) continue;
    const cost = finalPrice({
      price: fare.price, currency: results.currency, seller: fare.seller,
      airlineNames: airlineNames(out, back), offers, miles: trip.miles, today,
    });
    if (!best || cost.final < best.final) {
      best = {
        ...cost,
        currency: results.currency,
        seller: fare.seller.name,
        numbers: [out, back].filter(Boolean).map((f) => f.segments.map((s) => s.number).join(', ')),
      };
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
