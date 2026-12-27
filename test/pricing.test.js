import test from 'node:test';
import assert from 'node:assert/strict';
import { finalPrice, milesDiscount, nameKey, passesFilters, sellerAllowed, sellerKind } from '../public/pricing.js';
import { toSellers } from '../src/serpapi.js';
import { nextCheck } from '../src/trips.js';
import { MARKETS, PLACES, toAirports } from '../public/places.js';

const cathay = { name: 'Cathay Pacific', kind: 'airline' };
const trip = { name: 'Trip.com', kind: 'trip' };
const code = (o) => ({ code: 'X', seller: 'trip.com', type: 'fixed', value: 100, currency: 'HKD', expires: '2027-12-31', ...o });
const price = (o) => finalPrice({ price: 2000, currency: 'HKD', seller: trip, airlineNames: ['Cathay Pacific'], today: '2027-01-10', ...o });

test('only airlines and Trip.com count as sellers', () => {
  assert.equal(sellerKind('Trip.com'), 'trip');
  assert.equal(sellerKind('Cathay Pacific', true), 'airline');
  assert.equal(sellerKind('Cathay Pacific Airways', undefined, ['Cathay Pacific']), 'airline');
  for (const name of ['Mytrip', 'Gotogate', 'Kiwi.com', 'Trip.community', 'Expedia']) {
    assert.equal(sellerKind(name, undefined, ['Cathay Pacific']), null, name);
  }
});

test('similar airline names stay separate', () => {
  assert.notEqual(nameKey('China Airlines'), nameKey('China Eastern'));
  assert.notEqual(nameKey('Hong Kong Airlines'), nameKey('Hong Kong Express'));
});

test('seller list drops other sites and separate tickets, and keeps the cheapest fare type', () => {
  const sellers = toSellers([
    { together: { book_with: 'Gotogate', price: 900 } },
    { together: { book_with: 'Cathay Pacific', price: 1300, airline: true } },
    { together: { book_with: 'Cathay Pacific', price: 1100, airline: true } },
    { separate_tickets: true, together: { book_with: 'Trip.com', price: 800 } },
    { together: { book_with: 'Trip.com', price: 1050, booking_request: { url: 'https://evil.example/', post_data: 'u=1' } } },
  ]);
  assert.deepEqual(sellers.map((s) => [s.name, s.price]), [['Trip.com', 1050], ['Cathay Pacific', 1100]]);
  assert.equal(sellers[0].booking, null);
});

test('miles come off Cathay direct fares only', () => {
  const miles = { balance: 10000, per1000: 39 };
  assert.deepEqual([price({ seller: cathay, miles }).final, price({ seller: cathay, miles }).miles], [1610, 10000]);
  assert.equal(price({ seller: trip, miles }).final, 2000);
  assert.equal(price({ seller: { name: 'Japan Airlines', kind: 'airline' }, miles }).final, 2000);
});

test('miles respect the minimum and never exceed the fare', () => {
  assert.equal(milesDiscount(2000, { balance: 4999, per1000: 39 }).miles, 0);
  assert.deepEqual(milesDiscount(2000, { balance: 200000, per1000: 39 }), { miles: 51283, off: 2000 });
  assert.equal(milesDiscount(100, { balance: 200000, per1000: 39 }).miles, 0);
});

test('the single best code is used, not a stack of codes', () => {
  const offers = [code({ code: 'A' }), code({ code: 'B', type: 'percent', value: 8 })];
  assert.deepEqual([price({ offers }).code, price({ offers }).final], ['B', 1840]);
});

test('codes follow their own rules', () => {
  const used = (o, extra) => price({ offers: [code(o)], ...extra }).code;
  assert.equal(used({}), 'X');
  assert.equal(used({ expires: '2027-01-10' }), 'X');
  assert.equal(used({ expires: '2027-01-09' }), null);
  assert.equal(used({ starts: '2027-01-11' }), null);
  assert.equal(used({ minSpend: 2001 }), null);
  assert.equal(used({ currency: 'SGD' }), null);
  assert.equal(used({ onlyAirline: 'Japan Airlines' }), null);
  assert.equal(used({ onlyAirline: 'Cathay Pacific' }), 'X');
  assert.equal(used({}, { seller: cathay }), null);
  assert.equal(price({ offers: [code({ type: 'percent', value: 10, maxDiscount: 50 })] }).final, 1950);
});

test('a code and miles combine only when the code allows it', () => {
  const run = (withMiles) => price({
    seller: cathay, miles: { balance: 10000, per1000: 39 },
    offers: [code({ seller: 'Cathay Pacific', withMiles })],
  });
  assert.deepEqual([run(false).code, run(false).final], [null, 1610]);
  assert.deepEqual([run(true).code, run(true).final], ['X', 1510]);
});

test('hiding an airline hides its flights, flights it operates, and its website', () => {
  const flight = { stops: 0, depart: '2027-03-01 10:00', segments: [{ code: 'CX', airline: 'Cathay Pacific', operator: 'Hong Kong Express' }] };
  const hide = (codeName, name) => ({ hiddenAirlines: [{ code: codeName, name }] });
  assert.equal(passesFilters(flight, hide('CX', 'Cathay Pacific')), false);
  assert.equal(passesFilters(flight, hide('UO', 'Hong Kong Express')), false);
  assert.equal(passesFilters(flight, hide('JL', 'Japan Airlines')), true);
  assert.equal(sellerAllowed({ name: 'British Airways', kind: 'airline' }, hide('BA', 'British Airways')), false);
});

test('checks run on schedule', () => {
  const [HOUR, now] = [3_600_000, Date.parse('2027-01-10T12:00Z')];
  const at = (o) => nextCheck({ query: { depart: '2027-03-01' }, timeZone: 'Asia/Hong_Kong', everyDays: 3, lastTry: now, lastError: null, ...o }, now);
  assert.equal(at({}), now + 72 * HOUR);
  assert.equal(at({ pending: true }), now);
  assert.equal(at({ lastError: 'x' }), now + 6 * HOUR);
  assert.equal(at({ query: { depart: '2027-01-09' } }), null);
  assert.notEqual(at({ query: { depart: '2027-01-10' } }), null);
});

test('typed places become airport codes', () => {
  assert.equal(toAirports('Hong Kong (HKG)'), 'HKG');
  assert.equal(toAirports('hong kong'), 'HKG');
  assert.equal(toAirports('tokyo'), 'HND,NRT');
  assert.equal(toAirports('kix'), 'KIX');
  assert.equal(toAirports('Nowhere Special'), null);
  assert.ok(PLACES.every((p) => /^[A-Z]{3}(,[A-Z]{3})*$/.test(p.codes)));
  assert.equal(new Set(MARKETS.map((m) => m.currency)).size, MARKETS.length);
});
