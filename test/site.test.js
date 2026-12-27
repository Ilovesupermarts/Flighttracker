// Runs the whole app in Cloudflare's local runtime, against invented fares.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDuffel } from './fake-duffel.js';

const PASSWORD = 'correct horse battery';
const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const query = (o) => ({ from: 'HKG', to: 'KIX', depart: future(60), return: null, adults: 1, cabin: 'economy', ...o });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));

let dir, fake, app, base, cookie;
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', cookie, ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
};
const settled = async () => {
  for (let i = 0; i < 200; i += 1) {
    const { body } = await call('GET', '/api/state');
    if (!body.trips.some((t) => t.pending)) return body;
    await wait(50);
  }
  throw new Error('The check never finished');
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'flights-'));
  fake = fakeDuffel();
  const duffel = await listen(fake.server);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((done) => { probe.close(done); });
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'dev', '--port', port, '--inspector-port', '0', '--persist-to', dir,
    '--var', `SITE_PASSWORD:${PASSWORD}`, '--var', `DUFFEL_BASE:http://127.0.0.1:${duffel}`,
  ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = '';
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (d) => { log += d; });
  for (let i = 0; ; i += 1) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    if (i > 250 || app.exitCode != null) throw new Error(`The app didn't start:\n${log}`);
    await wait(100);
  }
  cookie = (await call('POST', '/api/login', { password: PASSWORD })).cookie.split(';')[0];
}, { timeout: 40_000 });

after(async () => {
  const closed = new Promise((done) => { app.on('exit', done); });
  app.kill('SIGTERM');
  await closed;
  fake.server.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  Object.assign(fake.control, { requests: [], cut: 0, fail: null, delay: 0, test: false, pageSize: 200 });
  const { body } = await call('POST', '/api/settings', { apiKey: 'duffel_live_secret', cap: 300 });
  for (const t of body.trips) await call('DELETE', `/api/trips?id=${t.id}`);
  for (const o of body.offers) await call('DELETE', `/api/offers?id=${o.id}`);
});

test('nothing is available without signing in', async () => {
  const paths = [['GET', '/api/state'], ['POST', '/api/search'], ['POST', '/api/settings'], ['POST', '/api/trips'], ['DELETE', '/api/trips']];
  for (const [method, path] of paths) {
    for (const bad of ['', 'session=9999999999999.abcdef', cookie.replace(/=\d/, '=9')]) {
      assert.equal((await call(method, path, {}, { cookie: bad })).status, 401, `${method} ${path}`);
    }
  }
  assert.equal(fake.control.requests.length, 0);
});

test('the sign-in cookie is locked down and wrong passwords are limited', async () => {
  const from = { 'cf-connecting-ip': '203.0.113.9', cookie: '' };
  const good = await call('POST', '/api/login', { password: PASSWORD }, { cookie: '' });
  for (const rule of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(good.cookie.includes(rule));
  const tries = [];
  for (let i = 0; i < 11; i += 1) tries.push((await call('POST', '/api/login', { password: `wrong ${i}` }, from)).status);
  assert.deepEqual(tries.slice(0, 10), Array(10).fill(401));
  assert.equal(tries[10], 429);
});

test('other websites cannot post here', async () => {
  const res = await fetch(`${base}/api/settings`, { method: 'POST', headers: { 'content-type': 'text/plain', cookie }, body: '{"cap":9}' });
  assert.equal(res.status, 415);
});

test('the page is served with protective headers and no secrets', async () => {
  const res = await fetch(base);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.ok(!JSON.stringify((await call('GET', '/api/state')).body).includes('duffel_live_secret'));
  for (const path of ['/src/worker.js', '/wrangler.jsonc', '/package.json']) assert.equal((await fetch(base + path)).status, 404, path);
});

test('one search returns every fare, across pages', async () => {
  fake.control.pageSize = 4;
  const { status, body } = await call('POST', '/api/search', { query: query({ return: future(67), adults: 2, cabin: 'premium' }) });
  assert.equal(status, 200);
  assert.deepEqual([body.fares.length, body.currency, body.live], [10, 'HKD', true]);
  const [{ data, headers }] = fake.control.requests;
  assert.equal(fake.control.requests.length, 1);
  assert.deepEqual([data.passengers.length, data.cabin_class, data.slices.length], [2, 'premium_economy', 2]);
  assert.deepEqual([data.slices[1].origin, data.slices[1].destination], ['KIX', 'HKG']);
  assert.deepEqual([headers.authorization, headers['duffel-version']], ['Bearer duffel_live_secret', 'v2']);
});

test('fares from a test key are marked as not real', async () => {
  fake.control.test = true;
  assert.equal((await call('POST', '/api/search', { query: query() })).body.live, false);
});

test('a tracked trip is checked straight away and on demand', async () => {
  await call('POST', '/api/trips', { query: query(), label: 'Osaka', target: 1500, everyDays: 1, miles: { balance: 20000, per1000: 39 }, filters: {}, timeZone: 'Asia/Hong_Kong' });
  let [trip] = (await settled()).trips;
  assert.deepEqual([trip.history[0].best.seller, trip.history[0].best.final, trip.timeZone], ['Cathay Pacific', 1320, 'Asia/Hong_Kong']);
  fake.control.cut = 100;
  await call('POST', `/api/trips/check?id=${trip.id}`);
  [trip] = (await settled()).trips;
  assert.deepEqual(trip.history.map((h) => h.best.final), [1320, 1220]);
});

test('a failed check is reported and keeps the history', async () => {
  await call('POST', '/api/trips', { query: query(), filters: {} });
  const { id } = (await settled()).trips[0];
  fake.control.fail = [401, { errors: [{ message: 'bad token' }] }];
  await call('POST', `/api/trips/check?id=${id}`);
  const [trip] = (await settled()).trips;
  assert.match(trip.lastError, /rejected the key/);
  assert.equal(trip.history.length, 1);
});

test('a trip removed during its check stays removed', async () => {
  fake.control.delay = 300;
  const { body } = await call('POST', '/api/trips', { query: query(), filters: {} });
  await wait(100);
  await call('DELETE', `/api/trips?id=${body.trips[0].id}`);
  await wait(1200);
  assert.deepEqual((await call('GET', '/api/state')).body.trips, []);
});

test('the monthly limit stops searches before they are sent', async () => {
  const { body } = await call('GET', '/api/state');
  await call('POST', '/api/settings', { cap: body.used + 1 });
  assert.equal((await call('POST', '/api/search', { query: query() })).status, 200);
  assert.equal((await call('POST', '/api/search', { query: query() })).status, 429);
  assert.equal(fake.control.requests.length, 1);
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
  assert.match((await call('POST', '/api/settings', { apiKey: 'nonsense' })).body.error, /duffel_live_/);
  assert.equal(fake.control.requests.length, 0);
});
