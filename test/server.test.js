import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { isDue } from '../lib/tracker.js';
import { fakeSerpApi } from './fake-serpapi.js';

const DAY = 86_400_000;
const future = (days) => new Date(Date.now() + days * DAY).toLocaleDateString('en-CA');
const query = (o) => ({ from: 'HKG', to: 'KIX', depart: future(60), return: null, adults: 1, cabin: 'economy', currency: 'HKD', country: 'hk', ...o });
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));

let dir, fake, app, port;
const call = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
};
const settled = async () => {
  for (let i = 0; i < 100; i += 1) {
    const { body } = await call('GET', '/api/state');
    if (!body.trips.some((t) => t.checking)) return body;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('The check never finished');
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'flights-'));
  fake = fakeSerpApi();
  const base = `http://127.0.0.1:${await listen(fake.server)}`;
  app = createApp({ file: join(dir, 'db.json'), base, envKey: '' });
  port = await listen(app.server);
});
after(() => { app.server.close(); fake.server.close(); rmSync(dir, { recursive: true }); });
beforeEach(() => {
  Object.assign(app.data, { settings: { apiKey: 'secret-key', cap: 250 }, usage: { month: '', count: 0 }, offers: [], trips: [] });
  Object.assign(fake.control, { cut: 0, failWith: null });
  fake.control.calls.length = 0;
});

test('search never exposes the headline price or the API key', async () => {
  const { status, body } = await call('POST', '/api/search', { query: query() });
  assert.equal(status, 200);
  assert.equal(body.flights.length, 5);
  assert.ok(!/"(price|hint)"/.test(JSON.stringify(body)));
  assert.ok(!JSON.stringify((await call('GET', '/api/state')).body).includes('secret-key'));
});

test('one-way pricing returns trusted sellers only', async () => {
  const { flights } = (await call('POST', '/api/search', { query: query() })).body;
  const flight = flights.find((f) => f.token === 'HX');
  const { body } = await call('POST', '/api/price', { query: query(), flight, filters: {} });
  assert.deepEqual(body.sellers.map((s) => s.name), ['Trip.com', 'Hong Kong Airlines']);
  assert.equal(body.used, 2);
});

test('return trips use the cheapest return, and another can be picked', async () => {
  const q = query({ return: future(67) });
  const { flights } = (await call('POST', '/api/search', { query: q })).body;
  const flight = flights.find((f) => f.token === 'CX');
  const first = (await call('POST', '/api/price', { query: q, flight, filters: {} })).body;
  assert.equal(first.back.token, 'CX-early');
  assert.equal(first.sellers[0].price, 3850);
  const late = first.returns.find((f) => f.token === 'CX-late');
  const second = (await call('POST', '/api/price', { query: q, flight, filters: {}, returnFlight: late })).body;
  assert.equal(second.sellers[0].price, 4050);
  assert.equal(fake.control.calls.at(-1).return_date, q.return);
});

test('a tracked trip applies filters, codes and miles, and records history', async () => {
  await call('POST', '/api/offers', { code: 'TRIP50', seller: 'Trip.com', type: 'fixed', value: 50, currency: 'HKD', expires: future(30) });
  await call('POST', '/api/trips', {
    query: query(), label: 'Test', depth: 5, everyDays: 1, target: 1500,
    miles: { balance: 20000, per1000: 39 },
    filters: { hiddenAirlines: [{ code: 'HX', name: 'Hong Kong Airlines' }], maxStops: 0 },
  });
  let trip = (await settled()).trips[0];
  // Cathay direct 2,100 less 20,000 miles worth 780.
  assert.deepEqual([trip.history[0].best.final, trip.history[0].best.seller], [1320, 'Cathay Pacific']);
  fake.control.cut = 100;
  await call('POST', `/api/trips/check?id=${trip.id}`);
  trip = (await settled()).trips[0];
  assert.deepEqual(trip.history.map((h) => h.best.final), [1320, 1220]);
});

test('miles are counted when choosing which flights to price first', async () => {
  const first = async (miles) =>
    (await call('POST', '/api/search', { query: query(), miles })).body.flights.slice(0, 3).map((f) => f.token);
  assert.deepEqual(await first(), ['HX', 'UO', 'CI']);
  assert.deepEqual(await first({ balance: 20000, per1000: 39 }), ['HX', 'UO', 'CX']);
});

test('a failed check is reported and keeps the history', async () => {
  await call('POST', '/api/trips', { query: query(), filters: {}, depth: 1 });
  const { id } = (await settled()).trips[0];
  fake.control.failWith = [401, { error: 'Invalid API key' }];
  await call('POST', `/api/trips/check?id=${id}`);
  const trip = (await settled()).trips[0];
  assert.match(trip.lastError, /rejected the key/);
  assert.equal(trip.history.length, 1);
});

test('the monthly limit stops searches before they are sent', async () => {
  app.data.settings.cap = 1;
  assert.equal((await call('POST', '/api/search', { query: query() })).status, 200);
  const second = await call('POST', '/api/search', { query: query() });
  assert.equal(second.status, 429);
  assert.equal(fake.control.calls.length, 1);
});

test('no results is an empty list, not an error', async () => {
  fake.control.failWith = [200, { error: "Google Flights hasn't returned any results for this query." }];
  const { status, body } = await call('POST', '/api/search', { query: query() });
  assert.deepEqual([status, body.flights], [200, []]);
});

test('bad input gets a clear message', async () => {
  for (const [change, message] of [
    [{ from: '' }, /where you fly from/], [{ to: 'HKG' }, /same/], [{ depart: '2020-01-01' }, /passed/],
    [{ return: future(1) }, /before the departure/], [{ adults: 12 }, /between 1 and 9/],
  ]) {
    const { status, body } = await call('POST', '/api/search', { query: query(change) });
    assert.equal(status, 400);
    assert.match(body.error, message);
  }
  assert.equal(fake.control.calls.length, 0);
});

test('other websites cannot reach the server', async () => {
  const plain = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"cap":9}' });
  assert.equal(plain.status, 415);
  const status = await new Promise((done) => {
    request({ port, host: '127.0.0.1', path: '/api/state', headers: { host: 'evil.example' } }, (r) => { r.resume(); done(r.statusCode); }).end();
  });
  assert.equal(status, 403);
});

test('checks run on schedule', () => {
  const now = Date.now();
  const trip = (o) => ({ query: { depart: future(30) }, everyDays: 1, lastTry: now, lastError: null, ...o });
  assert.equal(isDue(trip({ lastTry: 0 }), now), true);
  assert.equal(isDue(trip({ lastTry: now - 2 * 3_600_000 }), now), false);
  assert.equal(isDue(trip({ lastTry: now - DAY }), now), true);
  assert.equal(isDue(trip({ lastTry: now - DAY, everyDays: 7 }), now), false);
  assert.equal(isDue(trip({ lastTry: now - 7 * 3_600_000, lastError: 'x' }), now), true);
  assert.equal(isDue(trip({ lastTry: 0, query: { depart: '2020-01-01' } }), now), false);
});
