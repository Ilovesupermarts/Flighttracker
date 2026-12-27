import test from 'node:test';
import assert from 'node:assert/strict';
import { finalPrice, milesDiscount, nameKey, passesFilters, sellerAllowed } from '../public/pricing.js';
import { PLACES, toAirport } from '../public/places.js';
import { toMinutes, toResults } from '../src/duffel.js';
import { bestFare, nextCheck } from '../src/trips.js';
import { makeOffers } from './fake-duffel.js';

const cathay = { name: 'Cathay Pacific', kind: 'airline' };
const trip = { name: 'Trip.com', kind: 'trip' };
const code = (o) => ({ code: 'X', seller: 'trip.com', type: 'fixed', value: 100, currency: 'HKD', expires: '2027-12-31', ...o });
const price = (o) => finalPrice({ price: 2000, currency: 'HKD', seller: trip, airlineNames: ['Cathay Pacific'], today: '2027-01-10', ...o });

test('similar airline names stay separate', () => {
  assert.notEqual(nameKey('China Airlines'), nameKey('China Eastern'));
  assert.notEqual(nameKey('Hong Kong Airlines'), nameKey('Hong Kong Express'));
});

const request = (second) => ({
  slices: [{ origin: 'HKG', destination: 'KIX', departure_date: '2027-03-01' }, ...(second ? [{ departure_date: '2027-03-08' }] : [])],
  passengers: [{ type: 'adult' }],
});

test('offers become flights with the cheapest fare from each airline', () => {
  const { flights, fares, currency, live } = toResults(makeOffers(request()));
  assert.deepEqual([currency, live, Object.keys(flights).length, fares.length], ['HKD', true, 5, 6]);
  assert.deepEqual(fares.filter((f) => f.out.startsWith('CX')).map((f) => [f.seller.name, f.price]),
    [['British Airways', 2090], ['Cathay Pacific', 2100]]);
  const china = Object.values(flights).find((f) => f.segments[0].code === 'CI');
  assert.deepEqual([china.stops, china.via, china.minutes, china.depart], [1, ['TPE'], 455, '2027-03-01T09:10']);
});

test('return trips pair each outbound with each return', () => {
  const { fares, flights } = toResults(makeOffers(request(true)));
  assert.equal(fares.length, 10);
  assert.ok(fares.every((f) => flights[f.out] && flights[f.back]));
});

test('durations are read correctly', () => {
  assert.deepEqual(['PT4H5M', 'P1DT2H', 'PT45M', null, 'nonsense'].map(toMinutes), [245, 1560, 45, null, null]);
});

test('a tracked trip counts miles, codes and filters when finding the best fare', () => {
  const results = toResults(makeOffers(request()));
  const trip = { filters: {}, miles: { balance: 20000, per1000: 39 } };
  const find = (change, offers = []) => bestFare(results, { ...trip, ...change }, offers, '2027-01-10');
  assert.deepEqual([find({}).seller, find({}).final], ['Cathay Pacific', 1320]);
  assert.deepEqual([find({ miles: {} }).seller, find({ miles: {} }).final], ['HK Express', 1500]);
  const noCathay = { filters: { hiddenAirlines: [{ code: 'CX', name: 'Cathay Pacific' }] } };
  assert.equal(find(noCathay, [code({ seller: 'Hong Kong Airlines', value: 200 })]).final, 1440);
  assert.equal(find({ filters: { maxStops: 0, hiddenTimes: ['night', 'morning', 'afternoon', 'evening'] } }), null);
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

test('typed places become airport codes', () => {
  assert.equal(toAirport('Hong Kong (HKG)'), 'HKG');
  assert.equal(toAirport('hong kong'), 'HKG');
  assert.equal(toAirport('tokyo'), 'TYO');
  assert.equal(toAirport('kix'), 'KIX');
  assert.equal(toAirport('Nowhere Special'), null);
  assert.ok(PLACES.every((p) => /^[A-Z]{3}$/.test(p.code)));
});
