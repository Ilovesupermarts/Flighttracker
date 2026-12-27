// Pricing and filtering rules. Used both on Google (tracked trips) and in the
// browser (search results), so a price is always worked out the same way.
// A seller is { name, kind }, where kind is 'airline' or 'trip' (Trip.com).

export const MIN_MILES = 5000; // Cathay's minimum per Miles Plus Cash ticket booking

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// "Cathay Pacific Airways" and "Cathay Pacific" should count as the same seller.
export function nameKey(name = '') {
  return String(name)
    .toLowerCase()
    .replace(/\s+(airways|airlines|air lines)\s*$/, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

// Returns 'trip', 'airline', or null for a site that should never be shown.
export function sellerKind(name, flaggedAsAirline, flightAirlineNames = []) {
  if (/^trip\.com\b/i.test(String(name).trim())) return 'trip';
  if (flaggedAsAirline === true) return 'airline';
  return flightAirlineNames.some((a) => nameKey(a) === nameKey(name)) ? 'airline' : null;
}

export const isCathay = (seller) =>
  seller.kind === 'airline' && nameKey(seller.name) === 'cathaypacific';

export function offerApplies(offer, { price, currency, seller, airlineNames = [], today }) {
  const sellerMatches =
    offer.seller === 'trip.com'
      ? seller.kind === 'trip'
      : seller.kind === 'airline' && nameKey(offer.seller) === nameKey(seller.name);
  if (!sellerMatches) return false;
  if (offer.starts && today < offer.starts) return false;
  if (offer.expires && today > offer.expires) return false;
  // Any money amount on the code is only meaningful in the code's own currency.
  const usesMoney = offer.type === 'fixed' || offer.minSpend || offer.maxDiscount;
  if (usesMoney && offer.currency !== currency) return false;
  if (offer.minSpend && price < offer.minSpend) return false;
  if (offer.onlyAirline && !airlineNames.some((a) => nameKey(a) === nameKey(offer.onlyAirline))) {
    return false;
  }
  return true;
}

export function offerDiscount(offer, price) {
  let off = offer.type === 'percent' ? (price * offer.value) / 100 : offer.value;
  if (offer.maxDiscount) off = Math.min(off, offer.maxDiscount);
  return round2(Math.min(off, price));
}

export function milesDiscount(price, { balance = 0, per1000 = 0 } = {}) {
  if (!(balance >= MIN_MILES) || !(per1000 > 0) || !(price > 0)) return { miles: 0, off: 0 };
  const miles = Math.min(Math.floor(balance), Math.ceil((price / per1000) * 1000));
  if (miles < MIN_MILES) return { miles: 0, off: 0 };
  return { miles, off: round2(Math.min(price, (miles * per1000) / 1000)) };
}

// Works out the lowest amount payable to one seller. At most one code is used,
// because sellers take one per order. Miles are only used on Cathay's own site,
// and only alongside a code when that code is marked as allowing it.
export function finalPrice({ price, currency, seller, airlineNames, offers = [], miles, today }) {
  const usable = offers.filter((o) =>
    offerApplies(o, { price, currency, seller, airlineNames, today }),
  );
  const cathay = isCathay(seller);
  let best = { cash: price, code: null, codeOff: 0, miles: 0, milesOff: 0, final: price };
  for (const offer of [null, ...usable]) {
    const codeOff = offer ? offerDiscount(offer, price) : 0;
    const afterCode = round2(price - codeOff);
    const tries = [{ miles: 0, off: 0 }];
    if (cathay && (!offer || offer.withMiles)) tries.push(milesDiscount(afterCode, miles));
    for (const m of tries) {
      const final = round2(afterCode - m.off);
      if (final < best.final) {
        best = {
          cash: price,
          code: offer ? offer.code : null,
          codeOff,
          miles: m.miles,
          milesOff: m.off,
          final,
        };
      }
    }
  }
  return best;
}

export const TIME_BANDS = [
  { id: 'night', label: 'Midnight to 6am', from: 0, to: 6 },
  { id: 'morning', label: '6am to noon', from: 6, to: 12 },
  { id: 'afternoon', label: 'Noon to 6pm', from: 12, to: 18 },
  { id: 'evening', label: '6pm to midnight', from: 18, to: 24 },
];

export function timeBand(depart) {
  const hour = Number(String(depart).slice(11, 13));
  return TIME_BANDS.find((b) => hour >= b.from && hour < b.to)?.id ?? null;
}

export const usesHiddenAirline = (flight, hidden = []) =>
  flight.segments.some((s) =>
    hidden.some(
      (h) => h.code === s.code || (s.operator && nameKey(s.operator).startsWith(nameKey(h.name))),
    ),
  );

// `ignoreTimes` is for return flights: the time filter is about the outbound.
export function passesFilters(flight, filters = {}, { ignoreTimes = false } = {}) {
  if (usesHiddenAirline(flight, filters.hiddenAirlines)) return false;
  if (filters.maxStops != null && flight.stops > filters.maxStops) return false;
  if (!ignoreTimes && filters.hiddenTimes?.includes(timeBand(flight.depart))) return false;
  return true;
}

export function sellerAllowed(seller, filters = {}) {
  if (filters.hiddenSellers?.includes(seller.kind)) return false;
  // Hiding an airline also hides its website as a place to buy.
  return !(filters.hiddenAirlines ?? []).some(
    (h) => seller.kind === 'airline' && nameKey(h.name) === nameKey(seller.name),
  );
}

export const airlineNames = (...flights) => [
  ...new Set(flights.filter(Boolean).flatMap((f) => f.segments.map((s) => s.airline))),
];

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

export function money(value, currency) {
  const [whole, cents] = Math.abs(value).toFixed(2).split('.');
  return `${value < 0 ? '−' : ''}${currency} ${thousands(whole)}${cents === '00' ? '' : `.${cents}`}`;
}

// Spells out how a final price was reached.
export const howPriced = (best, currency) => [
  `Fare ${money(best.cash, currency)}`,
  best.code && `code ${best.code} −${money(best.codeOff, currency)}`,
  best.miles > 0 && `${thousands(best.miles)} miles −${money(best.milesOff, currency)}`,
].filter(Boolean).join(', ');
