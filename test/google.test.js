// Runs the finished Code.gs against invented fares and a strict stand-in for Google.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeGoogle } from './fake-google.js';
import { fakeSerpApi } from './fake-serpapi.js';

const KEY = 'abc123testkey';
const HOUR = 3_600_000;
const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const query = (o) => ({ from: 'HKG', to: 'KIX', depart: future(60), return: null, adults: 1, cabin: 'economy', currency: 'HKD', country: 'hk', ...o });
const tripOf = (o) => ({ query: query(), label: 'Hong Kong to Osaka', target: 0, everyDays: 1, depth: 3, miles: { balance: 20000, per1000: 39 }, filters: {}, timeZone: 'Asia/Hong_Kong', ...o });

let google, run, control;
beforeEach(() => {
  const serpapi = fakeSerpApi();
  control = serpapi.control;
  google = fakeGoogle(serpapi);
  run = google.run;
  run('settings', { apiKey: KEY, cap: 5000 });
});
const track = (o) => {
  const { added } = run('addTrip', tripOf(o));
  return run('checkTrip', { id: added }).trips.find((t) => t.id === added);
};
const only = () => run('state').trips[0];

test('the page opens on a phone, holds no secrets, and asks Google for the right functions', () => {
  const { html, title, meta } = google.page();
  assert.deepEqual([title, meta.viewport], ['Flighttracker', 'width=device-width, initial-scale=1']);
  assert.ok(!html.includes(KEY) && !JSON.stringify(run('start')).includes(KEY));
  assert.ok(!/(src|href)="(?!https:|#)/.test(html), 'Everything the page needs must be inside it');
  const script = html.slice(html.indexOf('<script>'));
  assert.ok(!script.includes('//'));
  const code = readFileSync('google/Code.gs', 'utf8');
  for (const name of ['doGet', 'api', 'checkDueTrips']) assert.match(code, new RegExp(`^function ${name}\\(`, 'm'));
});

test('a key is needed before searching', () => {
  const fresh = fakeGoogle(fakeSerpApi());
  assert.equal(fresh.run('start').hasKey, false);
  assert.match(fresh.run('search', { query: query() }).error, /Add your SerpApi key/);
  assert.equal(fresh.run('state').used, 0);
});

test("search never exposes Google's headline price", () => {
  const found = run('search', { query: query() });
  assert.equal(found.flights.length, 5);
  assert.ok(!/"(price|hint)"/.test(JSON.stringify(found)));
  assert.equal(control.calls[0].api_key, KEY);
});

test('miles are counted when choosing which flights to price first', () => {
  const first = (miles) => run('search', { query: query(), miles }).flights.slice(0, 3).map((f) => f.token);
  assert.deepEqual(first(), ['HX', 'UO', 'CI']);
  assert.deepEqual(first({ balance: 20000, per1000: 39 }), ['HX', 'UO', 'CX']);
});

test('only airline websites and Trip.com are ever returned', () => {
  const names = run('search', { query: query() }).flights
    .flatMap((flight) => run('price', { query: query(), flight, filters: {} }).sellers.map((s) => s.name));
  assert.deepEqual([...new Set(names)].sort(), ['Cathay Pacific', 'China Airlines', 'Hong Kong Airlines', 'Japan Airlines', 'Trip.com']);
});

test('return trips use the cheapest return, and another can be picked', () => {
  const q = query({ return: future(67) });
  const flight = run('search', { query: q }).flights.find((f) => f.token === 'CX');
  const first = run('price', { query: q, flight, filters: {} });
  assert.deepEqual([first.back.token, first.sellers[0].price], ['CX-early', 3850]);
  const returnFlight = first.returns.find((f) => f.token === 'CX-late');
  assert.equal(run('price', { query: q, flight, filters: {}, returnFlight }).sellers[0].price, 4050);
});

test('no results is an empty list, not an error', () => {
  control.failWith = [200, { error: "Google Flights hasn't returned any results for this query." }];
  assert.deepEqual(run('search', { query: query() }).flights, []);
});

test('failed searches explain themselves without revealing the key', () => {
  const problem = (failWith) => { control.failWith = failWith; return run('search', { query: query() }).error; };
  assert.match(problem([401, { error: 'Invalid API key' }]), /rejected the key/);
  assert.match(problem([429, {}]), /no searches left/);
  assert.match(problem([500, '<html>']), /error \(500\)/);
  google.refuse.fetch = true;
  assert.match(problem(null), /Couldn't reach SerpApi/);
  assert.ok(!google.errors.some((e) => String(e?.stack ?? e).includes(KEY)));
});

test('a lookup too long for Google is refused before it counts as a search', () => {
  const [flight] = run('search', { query: query() }).flights;
  const { used } = run('state');
  assert.match(run('price', { query: query(), flight: { ...flight, token: 'x'.repeat(2000) }, filters: {} }).error, /too long/);
  assert.equal(run('state').used, used);
});

test('the monthly limit stops searches before they are sent', () => {
  run('settings', { cap: 1 });
  assert.equal(run('search', { query: query() }).used, 1);
  assert.match(run('search', { query: query() }).error, /limit of 1 searches/);
  assert.equal(control.calls.length, 1);
});

test('a tracked trip is checked on demand and keeps its history', () => {
  const trip = track();
  assert.deepEqual([trip.history[0].best.seller, trip.history[0].best.final, trip.pending], ['Cathay Pacific', 1320, false]);
  control.cut = 100;
  assert.deepEqual(run('checkTrip', { id: trip.id }).trips[0].history.map((e) => e.best.final), [1320, 1220]);
});

test('trips are checked by the timer when due, and only then', () => {
  track({ everyDays: 1 });
  google.hourPasses(23);
  assert.equal(only().history.length, 1);
  google.hourPasses(1);
  assert.equal(only().history.length, 2);
  google.hourPasses(24 * 7);
  assert.equal(only().history.length, 9);
});

test('a trip is still checked if the page closed before its first check', () => {
  run('addTrip', tripOf());
  google.hourPasses();
  assert.equal(only().history.length, 1);
});

test('checks stop once the trip has departed', () => {
  track({ query: query({ depart: future(2) }), depth: 1 });
  google.hourPasses(24 * 5);
  const { ended, history } = only();
  assert.equal(ended, true);
  assert.ok(history.length >= 2 && history.length <= 4, `${history.length} checks`);
});

test('there is one timer while trips are tracked, and none afterwards', () => {
  const ids = [track().id, track().id];
  assert.deepEqual([google.triggers.length, google.triggers[0].hours], [1, 1]);
  run('removeTrip', { id: ids[0] });
  assert.equal(google.triggers.length, 1);
  run('removeTrip', { id: ids[1] });
  assert.equal(google.triggers.length, 0);
  assert.ok(![...google.props.keys()].some((k) => k.startsWith('trip:')), 'Removed trips leave nothing behind');
});

test('a trip is not saved if Google refuses automatic checks', () => {
  google.refuse.trigger = true;
  assert.match(run('addTrip', tripOf()).error, /didn't allow automatic checks/);
  assert.deepEqual(run('state').trips, []);
});

test('an email is sent at the target, then only if the price drops further', () => {
  const { id } = track({ target: 1300 });
  const check = (cut) => { control.cut = cut; run('checkTrip', { id }); return google.emails.length; };
  assert.equal(google.emails.length, 0);
  assert.deepEqual([check(20), check(20), check(10), check(50)], [1, 1, 1, 2]);
  assert.deepEqual([check(0), check(20)], [2, 3], 'Rising above the target resets it');
  const [{ to, subject, body }] = google.emails;
  assert.deepEqual([to, subject], ['owner@example.com', 'Hong Kong to Osaka: HKD 1,300']);
  for (const line of ['You pay: HKD 1,300 (your target is HKD 1,300)', 'Buy from: Cathay Pacific', 'Flights: CX 520', 'How: Fare HKD 2,080, 20,000 miles −HKD 780', 'https://script.google.com/']) assert.ok(body.includes(line), line);
  assert.deepEqual([only().emailed.price, only().emailFailed], [1300, false]);
});

test('trips without a target never send email, and a failed email is shown and retried', () => {
  track();
  assert.equal(google.emails.length, 0);
  google.refuse.email = true;
  const { id, emailFailed, history } = track({ target: 5000 });
  assert.deepEqual([emailFailed, history.length], [true, 1]);
  google.refuse.email = false;
  run('checkTrip', { id });
  assert.equal(google.emails.length, 1);
});

test('a failed check is reported, keeps the history and waits six hours', () => {
  const { id } = track();
  control.failWith = [401, { error: 'Invalid API key' }];
  const failed = run('checkTrip', { id }).trips[0];
  assert.match(failed.lastError, /rejected the key/);
  assert.equal(failed.history.length, 1);
  const sent = control.calls.length;
  google.hourPasses(5);
  assert.equal(control.calls.length, sent);
  control.failWith = null;
  google.hourPasses(1);
  assert.deepEqual([only().lastError, only().history.length], [null, 2]);
});

test('a check that Google cuts short does not repeat every hour', () => {
  const { id } = track();
  const key = `trip:${id}/0`;
  // What is left in storage if the script is stopped partway through.
  control.during = () => { control.during = null; google.stopped = google.props.get(key); };
  run('checkTrip', { id });
  google.props.set(key, google.stopped);
  assert.equal(only().pending, true);
  const sent = control.calls.length;
  google.hourPasses(5);
  assert.deepEqual([only().pending, only().lastError, control.calls.length], [false, 'The check was cut short.', sent]);
  google.hourPasses(1);
  assert.equal(only().lastError, null);
});

test('the same trip is never checked twice at once', () => {
  const { id } = track();
  const sent = control.calls.length;
  control.during = () => { control.during = null; assert.equal(run('checkTrip', { id }).trips[0].pending, true); };
  run('checkTrip', { id });
  assert.deepEqual([control.calls.length - sent, only().history.length], [4, 2]);
});

test('a trip removed during its check stays removed and sends nothing', () => {
  const { added } = run('addTrip', tripOf({ target: 5000 }));
  control.during = () => { control.during = null; run('removeTrip', { id: added }); };
  run('checkTrip', { id: added });
  assert.deepEqual([run('state').trips, google.emails], [[], []]);
});

test('a long history and names in other scripts fit within Google limits', () => {
  track({ label: '香港 to 大阪 '.repeat(10), depth: 1 });
  const { id } = only();
  for (let i = 0; i < 420; i += 1) run('checkTrip', { id });
  assert.equal(only().history.length, 400);
  assert.ok(only().label.startsWith('香港 to 大阪'));
  assert.ok(google.props.size > 5);
});

test('preferences and the last search come back next time', () => {
  const prefs = { form: { from: 'Hong Kong', miles: '20000' }, milesRates: { HKD: 41 }, hiddenAirlines: [{ code: 'HX', name: 'Hong Kong Airlines' }] };
  const last = { at: 1, query: query(), flights: Array.from({ length: 120 }, (_, i) => ({ n: i, token: 'é'.repeat(300) })) };
  assert.deepEqual(run('remember', { prefs, last }), {});
  const back = run('start');
  assert.equal(back.prefs.form.miles, '20000');
  assert.deepEqual([back.prefs.milesRates, back.prefs.hiddenAirlines], [prefs.milesRates, prefs.hiddenAirlines]);
  assert.deepEqual(back.last, last);
});

test('codes are saved, used and removed', () => {
  const { offers } = run('addOffer', { code: 'TRIP8', seller: 'Trip.com', type: 'percent', value: 50, currency: 'HKD', expires: future(30) });
  assert.equal(offers[0].seller, 'trip.com');
  assert.deepEqual([track().history[0].best.seller, only().history[0].best.code], ['Trip.com', 'TRIP8']);
  assert.deepEqual(run('removeOffer', { id: offers[0].id }).offers, []);
});

test('bad input gets a clear message', () => {
  for (const [change, message] of [
    [{ from: '' }, /where you fly from/], [{ to: 'HKG' }, /same/], [{ depart: '2020-01-01' }, /passed/],
    [{ return: future(1) }, /before the departure/], [{ adults: 12 }, /between 1 and 9/], [{ currency: '' }, /currency/],
  ]) assert.match(run('search', { query: query(change) }).error, message);
  assert.match(run('settings', { apiKey: 'not a key' }).error, /SerpApi key/);
  assert.match(run('constructor').error, /does not exist/);
  assert.equal(control.calls.length, 0);
});
