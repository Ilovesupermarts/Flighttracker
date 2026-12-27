import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname, join } from 'node:path';
import { ApiError, createSerpApi, publicFlight } from './lib/serpapi.js';
import { openStore } from './lib/store.js';
import { checkTrip, isDue, localDate, priceFlight, rankFlights, searchesPerCheck } from './lib/tracker.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const FILES = {
  '/': 'public/index.html',
  '/app.js': 'public/app.js',
  '/chart.js': 'public/chart.js',
  '/places.js': 'public/places.js',
  '/style.css': 'public/style.css',
  '/pricing.js': 'shared/pricing.js',
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const bad = (message) => new ApiError(message, 400);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const amount = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function readQuery(q = {}) {
  const query = {
    from: text(q.from, 40).toUpperCase(),
    to: text(q.to, 40).toUpperCase(),
    depart: q.depart,
    return: q.return || null,
    adults: Math.trunc(Number(q.adults)) || 1,
    cabin: q.cabin,
    currency: text(q.currency, 3).toUpperCase(),
    country: text(q.country, 2).toLowerCase(),
  };
  const airports = /^[A-Z]{3}(,[A-Z]{3})*$/;
  if (!airports.test(query.from) || !airports.test(query.to)) throw bad('Choose where you fly from and to.');
  if (query.from === query.to) throw bad('The start and destination are the same.');
  if (!isDate(query.depart)) throw bad('Choose a departure date.');
  if (query.depart < localDate()) throw bad('The departure date has passed.');
  if (query.return && !isDate(query.return)) throw bad('Choose a return date.');
  if (query.return && query.return < query.depart) throw bad('The return date is before the departure date.');
  if (query.adults < 1 || query.adults > 9) throw bad('Travellers must be between 1 and 9.');
  if (!['economy', 'premium', 'business', 'first'].includes(query.cabin)) throw bad('Choose a cabin.');
  if (!/^[A-Z]{3}$/.test(query.currency) || !/^[a-z]{2}$/.test(query.country)) {
    throw bad('Choose a currency and country.');
  }
  return query;
}

function readFilters(f = {}) {
  const list = (v) => (Array.isArray(v) ? v.slice(0, 200) : []);
  return {
    hiddenAirlines: list(f.hiddenAirlines).map((a) => ({ code: text(a?.code, 3), name: text(a?.name) })),
    hiddenTimes: list(f.hiddenTimes).map((v) => text(v, 20)),
    hiddenSellers: list(f.hiddenSellers).map((v) => text(v, 20)),
    maxStops: f.maxStops == null ? null : Math.max(0, Math.trunc(Number(f.maxStops)) || 0),
  };
}

const readMiles = (m) => ({ balance: amount(m?.balance), per1000: amount(m?.per1000) });

function readOffer(o = {}) {
  const offer = {
    id: randomUUID(),
    code: text(o.code, 40),
    seller: text(o.seller).toLowerCase() === 'trip.com' ? 'trip.com' : text(o.seller),
    type: o.type === 'percent' ? 'percent' : 'fixed',
    value: amount(o.value),
    currency: text(o.currency, 3).toUpperCase(),
    minSpend: amount(o.minSpend),
    maxDiscount: amount(o.maxDiscount),
    starts: isDate(o.starts) ? o.starts : null,
    expires: isDate(o.expires) ? o.expires : null,
    onlyAirline: text(o.onlyAirline),
    withMiles: o.withMiles === true,
  };
  if (!offer.code) throw bad('Enter the discount code.');
  if (!offer.seller) throw bad('Choose where the code works.');
  if (!offer.value) throw bad('Enter how much the code takes off.');
  if (offer.type === 'percent' && offer.value > 100) throw bad('A percentage discount cannot be over 100.');
  if (!offer.expires) throw bad('Enter the date the code expires.');
  return offer;
}

export function createApp({ file, base, fetchFn, envKey = process.env.SERPAPI_KEY } = {}) {
  const store = openStore(file);
  const { data } = store;
  const month = () => localDate().slice(0, 7);
  const usage = () => (data.usage.month === month() ? data.usage.count : 0);

  const api = createSerpApi({
    base,
    fetchFn,
    getKey: () => data.settings.apiKey || envKey,
    spend() {
      if (usage() >= data.settings.cap) {
        throw new ApiError(`You've reached your limit of ${data.settings.cap} searches this month. You can raise it in Settings.`, 429);
      }
      data.usage = { month: month(), count: usage() + 1 };
      store.save();
    },
  });

  const running = new Set();
  async function runCheck(trip) {
    if (running.has(trip.id)) return;
    running.add(trip.id);
    try {
      const best = await checkTrip(api, trip, data.offers);
      trip.lastError = null;
      trip.history.push({ at: Date.now(), best });
      trip.history = trip.history.slice(-730);
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      trip.lastError = err instanceof ApiError ? err.message : 'The check failed unexpectedly.';
    } finally {
      trip.lastTry = Date.now();
      running.delete(trip.id);
      store.save();
    }
  }

  async function runDue() {
    for (const trip of [...data.trips]) if (isDue(trip)) await runCheck(trip);
  }

  const state = () => ({
    hasKey: Boolean(data.settings.apiKey || envKey),
    cap: data.settings.cap,
    used: usage(),
    offers: data.offers,
    trips: data.trips.map((t) => ({ ...t, searches: searchesPerCheck(t), checking: running.has(t.id) })),
  });

  const findTrip = (id) => {
    const trip = data.trips.find((t) => t.id === id);
    if (!trip) throw new ApiError('That tracked trip no longer exists.', 404);
    return trip;
  };

  const routes = {
    'GET /api/state': () => state(),
    'POST /api/settings': (body) => {
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) data.settings.apiKey = text(body.apiKey, 200);
      if (body.cap !== undefined) {
        const cap = Math.trunc(Number(body.cap));
        if (!(cap >= 1)) throw bad('The monthly limit must be at least 1.');
        data.settings.cap = cap;
      }
      store.save();
      return state();
    },
    'POST /api/search': async (body) => ({
      flights: rankFlights(await api.outbound(readQuery(body.query)), readMiles(body.miles)).map(publicFlight),
      used: usage(),
    }),
    'POST /api/price': async (body) => {
      const query = readQuery(body.query);
      if (!body.flight?.token || !Array.isArray(body.flight.segments)) throw bad('Choose a flight to check.');
      const result = await priceFlight(api, query, body.flight, readFilters(body.filters), body.returnFlight ?? null);
      return {
        returns: result.returns && result.returns.map(publicFlight),
        back: result.back && publicFlight(result.back),
        sellers: result.sellers,
        hidden: result.hidden,
        used: usage(),
      };
    },
    'POST /api/offers': (body) => {
      data.offers.push(readOffer(body));
      store.save();
      return state();
    },
    'DELETE /api/offers': (_body, id) => {
      data.offers = data.offers.filter((o) => o.id !== id);
      store.save();
      return state();
    },
    'POST /api/trips': (body) => {
      const trip = {
        id: randomUUID(),
        query: readQuery(body.query),
        filters: readFilters(body.filters),
        label: text(body.label, 120),
        miles: readMiles(body.miles),
        target: amount(body.target),
        depth: Math.min(10, Math.max(1, Math.trunc(Number(body.depth)) || 3)),
        everyDays: [1, 3, 7].includes(Number(body.everyDays)) ? Number(body.everyDays) : 1,
        history: [],
        lastTry: 0,
        lastError: null,
      };
      data.trips.push(trip);
      store.save();
      runCheck(trip); // The page polls while this runs.
      return state();
    },
    'DELETE /api/trips': (_body, id) => {
      data.trips = data.trips.filter((t) => t.id !== id);
      store.save();
      return state();
    },
    'POST /api/trips/check': (_body, id) => {
      runCheck(findTrip(id));
      return state();
    },
  };

  async function readBody(req) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 200_000) throw new ApiError('That request is too large.', 413);
    }
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      throw bad('That request could not be read.');
    }
  }

  const server = createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      });
      res.end(body);
    };
    try {
      // The app holds an API key, so only answer pages opened on this computer.
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1'].includes(host)) throw new ApiError('Open this site at http://localhost.', 403);
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) {
        const path = FILES[url.pathname];
        if (!path || req.method !== 'GET') throw new ApiError('Not found.', 404);
        return send(200, TYPES[extname(path)], await readFile(join(root, path)));
      }
      // Requiring JSON stops other websites from posting to this server.
      if (req.method !== 'GET' && !req.headers['content-type']?.startsWith('application/json')) {
        throw new ApiError('Send JSON.', 415);
      }
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) throw new ApiError('Not found.', 404);
      const body = req.method === 'GET' ? {} : await readBody(req);
      send(200, 'application/json', JSON.stringify(await route(body, url.searchParams.get('id'))));
    } catch (err) {
      const known = err instanceof ApiError;
      if (!known) console.error(err);
      const message = known ? err.message : 'Something went wrong. The terminal window has the details.';
      send(known ? err.status : 500, 'application/json', JSON.stringify({ error: message }));
    }
  });

  return { server, runDue, data };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp({
    file: process.env.DATA_FILE || join(root, 'data', 'db.json'),
    base: process.env.SERPAPI_BASE,
  });
  app.server.listen(port, '127.0.0.1', () => {
    console.log(`Flighttracker is running. Open http://localhost:${port}`);
    app.runDue();
    setInterval(app.runDue, 15 * 60_000);
  });
}
