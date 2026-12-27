// Reads Google Flights through SerpApi. Google's headline price can come from
// any website, so it is only used here to decide which flights to look at
// first. It is never sent to the browser; only checked seller prices are.
import { ApiError } from './error.js';
import { sellerKind } from './pricing.js';

const CABINS = { economy: 1, premium: 2, business: 3, first: 4 };

const MAX_URL = 2000; // Google allows 2 KB.

export function toFlight(raw) {
  const segments = (raw.flights ?? []).map((f) => ({
    code: String(f.flight_number ?? '').split(' ')[0],
    number: f.flight_number ?? '',
    airline: f.airline ?? 'Unknown airline',
    operator: f.plane_and_crew_by ?? null,
    from: f.departure_airport?.id ?? '',
    to: f.arrival_airport?.id ?? '',
    depart: f.departure_airport?.time ?? '',
    arrive: f.arrival_airport?.time ?? '',
  }));
  if (!segments.length) return null;
  const last = segments[segments.length - 1];
  return {
    id: segments.map((s) => `${s.number}@${s.depart}`).join('|'),
    token: raw.booking_token ?? raw.departure_token ?? null,
    segments,
    stops: segments.length - 1,
    via: (raw.layovers ?? []).map((l) => l.id).filter(Boolean),
    minutes: raw.total_duration ?? null,
    depart: segments[0].depart,
    arrive: last.arrive,
    from: segments[0].from,
    to: last.to,
    hint: typeof raw.price === 'number' ? raw.price : Infinity,
  };
}

export const publicFlight = ({ hint, ...flight }) => flight;

export function toSellers(options = [], airlineNames = []) {
  const sellers = [];
  for (const option of options) {
    const offer = option.together;
    const kind = offer && sellerKind(offer.book_with, offer.airline, airlineNames);
    // Separate tickets mean two bookings, often with two sellers, so skip them.
    if (!kind || option.separate_tickets || typeof offer.price !== 'number') continue;
    const request = offer.booking_request;
    const safeLink = request?.url?.startsWith('https://www.google.com/') ? request : null;
    sellers.push({
      name: offer.book_with,
      kind,
      price: offer.price,
      fare: offer.option_title ?? null,
      booking: safeLink && { url: safeLink.url, postData: safeLink.post_data ?? '' },
    });
  }
  // A seller can list several fare types. Keep the cheapest from each.
  const cheapest = new Map();
  for (const s of sellers) {
    const seen = cheapest.get(s.name);
    if (!seen || s.price < seen.price) cheapest.set(s.name, s);
  }
  return [...cheapest.values()].sort((a, b) => a.price - b.price);
}

// `key` returns the SerpApi key, and `spend` counts a search against the limit.
export function createSerpApi({ key, spend }) {
  function call(query, extra = {}) {
    const params = {
      engine: 'google_flights',
      hl: 'en',
      gl: query.country,
      currency: query.currency,
      departure_id: query.from,
      arrival_id: query.to,
      outbound_date: query.depart,
      type: query.return ? '1' : '2',
      adults: query.adults,
      travel_class: CABINS[query.cabin],
      ...(query.return && { return_date: query.return }),
      ...extra,
      api_key: key(),
    };
    const url = `https://serpapi.com/search.json?${
      Object.entries(params).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`;
    // Checked first, so a lookup Google would refuse doesn't count as a search.
    if (url.length > MAX_URL) throw new ApiError("Google can't look up this flight, because its details are too long.");
    spend();
    let res;
    try {
      res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    } catch (err) {
      // Google's own message repeats the address, which has the key in it.
      throw new ApiError("Couldn't reach SerpApi. Try again in a few minutes.");
    }
    const status = res.getResponseCode();
    let body = null;
    try {
      body = JSON.parse(res.getContentText());
    } catch (err) { /* Handled below. */ }
    if (status === 401) throw new ApiError('SerpApi rejected the key. Check it in Settings.');
    if (status === 429) throw new ApiError('Your SerpApi plan has no searches left, or too many were sent this hour.');
    if (body?.error) {
      if (/hasn't returned any results/i.test(body.error)) return {};
      throw new ApiError(`SerpApi: ${body.error}`);
    }
    if (status !== 200 || !body) throw new ApiError(`SerpApi returned an error (${status}).`);
    return body;
  }

  const readFlights = (body) =>
    [...(body.best_flights ?? []), ...(body.other_flights ?? [])]
      .map(toFlight)
      .filter((f) => f?.token)
      .sort((a, b) => a.hint - b.hint);

  return {
    outbound: (query) => readFlights(call(query)),
    returns: (query, departureToken) =>
      readFlights(call(query, { departure_token: departureToken })),
    sellers: (query, bookingToken, airlineNames) =>
      toSellers((call(query, { booking_token: bookingToken })).booking_options, airlineNames),
  };
}
