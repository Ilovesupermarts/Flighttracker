// Gets fares from airlines through Duffel (https://duffel.com/docs/api).
// Every fare names its owner: the airline selling the ticket.

export class ApiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const CABINS = { economy: 'economy', premium: 'premium_economy', business: 'business', first: 'first' };
const MAX_STOPS = 2;
const PAGE = 200;
const MAX_PAGES = 5; // Cheapest first, so later pages hold only dearer fares.

export function toMinutes(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(iso ?? '');
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export function toFlight(slice) {
  const segments = slice.segments.map((s) => ({
    code: s.marketing_carrier.iata_code ?? '',
    number: `${s.marketing_carrier.iata_code ?? ''} ${s.marketing_carrier_flight_number}`,
    airline: s.marketing_carrier.name,
    operator: s.operating_carrier && s.operating_carrier.name !== s.marketing_carrier.name
      ? s.operating_carrier.name : null,
    from: s.origin.iata_code,
    to: s.destination.iata_code,
    depart: s.departing_at.slice(0, 16),
    arrive: s.arriving_at.slice(0, 16),
  }));
  const [first, last] = [segments[0], segments[segments.length - 1]];
  return {
    id: segments.map((s) => `${s.number}@${s.depart}`).join('|'),
    segments,
    stops: segments.length - 1,
    via: segments.slice(1).map((s) => s.from),
    minutes: toMinutes(slice.duration),
    depart: first.depart,
    arrive: last.arrive,
    from: first.from,
    to: last.to,
  };
}

// Turns Duffel's offers into flights plus the cheapest fare from each airline
// for each pairing of flights.
export function toResults(offers) {
  const flights = {};
  const fares = new Map();
  for (const offer of offers) {
    const price = Number(offer.total_amount);
    if (!(price > 0) || !offer.slices?.length) continue;
    const [out, back] = offer.slices.map(toFlight);
    flights[out.id] = out;
    if (back) flights[back.id] = back;
    const key = [out.id, back?.id ?? '', offer.owner.name].join('||');
    const seen = fares.get(key);
    if (!seen || price < seen.price) {
      fares.set(key, {
        out: out.id, back: back?.id ?? null, price,
        seller: { name: offer.owner.name, code: offer.owner.iata_code ?? '', kind: 'airline' },
      });
    }
  }
  return {
    currency: offers[0]?.total_currency ?? null,
    live: offers[0]?.live_mode !== false,
    flights,
    fares: [...fares.values()].sort((a, b) => a.price - b.price),
  };
}

export async function searchFares(query, { key, base = 'https://api.duffel.com' }) {
  async function call(path, body) {
    let res;
    try {
      res = await fetch(`${base}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${key}`,
          'duffel-version': 'v2',
          accept: 'application/json',
          ...(body && { 'content-type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ApiError("Couldn't reach Duffel. Try again in a few minutes.");
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data) return data;
    if (res.status === 401) throw new ApiError('Duffel rejected the key. Check it in Settings.', 400);
    if (res.status === 429) throw new ApiError('Too many searches at once. Wait a minute and try again.', 429);
    const reason = data?.errors?.[0]?.message;
    throw new ApiError(reason ? `Duffel: ${reason}` : `Duffel returned an error (${res.status}).`);
  }

  const leg = (origin, destination, departure_date) => ({ origin, destination, departure_date });
  const request = await call('/air/offer_requests?return_offers=false&supplier_timeout=20000', {
    data: {
      slices: [
        leg(query.from, query.to, query.depart),
        ...(query.return ? [leg(query.to, query.from, query.return)] : []),
      ],
      passengers: Array.from({ length: query.adults }, () => ({ type: 'adult' })),
      cabin_class: CABINS[query.cabin],
      max_connections: MAX_STOPS,
    },
  });

  const offers = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      offer_request_id: request.data.id, sort: 'total_amount',
      max_connections: String(MAX_STOPS), limit: String(PAGE), ...(after && { after }),
    });
    const body = await call(`/air/offers?${params}`);
    offers.push(...body.data);
    after = body.meta?.after;
    if (!after) break;
  }
  return toResults(offers);
}
