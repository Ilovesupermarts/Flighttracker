// The online app. Cloudflare serves the files in public/ itself; everything
// under /api/ goes to one Tracker object, which holds the data and does the
// searching. Its alarm wakes it up to check tracked trips.
import { DurableObject } from 'cloudflare:workers';
import { readFilters, readMiles, readOffer, readQuery, readSettings, readTrip } from './input.js';
import { ApiError, createSerpApi, publicFlight } from './serpapi.js';
import { checkTrip, dateIn, hasLeft, nextCheck, priceFlight, rankFlights } from './trips.js';

const MIN_PASSWORD = 10;
const SESSION_DAYS = 90;
const LOGIN_TRIES = 10;
const LOGIN_WINDOW = 15 * 60_000;
const HISTORY = 730;

const encode = (v) => new TextEncoder().encode(v);
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sameText = async (a, b) => {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', encode(v))));
  return crypto.subtle.timingSafeEqual(x, y);
};

export class Tracker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.api = createSerpApi({ spend: () => this.spend(), base: env.SERPAPI_BASE });
  }

  get(key, fallback) {
    return this.ctx.storage.get(key).then((v) => v ?? fallback);
  }

  put(key, value) {
    return this.ctx.storage.put(key, value);
  }

  settings() {
    return this.get('settings', { cap: 250 });
  }

  async trips() {
    const all = [...(await this.ctx.storage.list({ prefix: 'trip:' })).values()];
    return all.sort((a, b) => a.created - b.created);
  }

  /* ---------- Signing in ---------- */

  // Changing the password signs every device out, because it is part of the signature.
  async sign(expires) {
    let secret = await this.get('secret');
    if (!secret) {
      secret = hex(crypto.getRandomValues(new Uint8Array(32)));
      await this.put('secret', secret);
    }
    const key = await crypto.subtle.importKey(
      'raw', encode(secret + this.env.SITE_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
    return hex(await crypto.subtle.sign('HMAC', key, encode(String(expires))));
  }

  async signedIn(request) {
    const [, expires, signature] = /(?:^|;\s*)session=(\d+)\.([0-9a-f]+)/.exec(request.headers.get('cookie') ?? '') ?? [];
    return Boolean(expires) && Number(expires) > Date.now() && sameText(signature, await this.sign(expires));
  }

  async signIn(request, password) {
    const who = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const now = Date.now();
    const recent = (await this.get('failures', [])).filter((f) => now - f.at < LOGIN_WINDOW);
    if (recent.filter((f) => f.who === who).length >= LOGIN_TRIES) {
      throw new ApiError('Too many wrong passwords. Try again in 15 minutes.', 429);
    }
    if (!(await sameText(String(password ?? ''), this.env.SITE_PASSWORD))) {
      await this.put('failures', [...recent, { who, at: now }].slice(-500));
      throw new ApiError('That password is wrong.', 401);
    }
    const expires = now + SESSION_DAYS * 86_400_000;
    return `session=${expires}.${await this.sign(expires)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86_400}`;
  }

  /* ---------- Searching ---------- */

  async used() {
    const usage = await this.get('usage', {});
    return usage.month === dateIn('UTC').slice(0, 7) ? usage.count : 0;
  }

  // Counts one search against the monthly limit, then hands over the key.
  async spend() {
    const { serpApiKey, cap } = await this.settings();
    if (!serpApiKey) throw new ApiError('Add your SerpApi key in Settings first.', 400);
    const count = await this.used();
    if (count >= cap) {
      throw new ApiError(`You've reached your limit of ${cap} searches this month. You can raise it in Settings.`, 429);
    }
    await this.put('usage', { month: dateIn('UTC').slice(0, 7), count: count + 1 });
    return serpApiKey;
  }

  async alarm() {
    for (const { id } of await this.trips()) {
      const trip = await this.get(`trip:${id}`);
      const due = trip && nextCheck(trip);
      if (due == null || due > Date.now()) continue;
      const entry = { at: Date.now() };
      let error = null;
      try {
        entry.best = await checkTrip(this.api, trip, await this.get('offers', []), dateIn(trip.timeZone));
      } catch (err) {
        if (!(err instanceof ApiError)) console.error(err);
        error = err instanceof ApiError ? err.message : 'The check failed unexpectedly.';
      }
      // The trip may have been removed while the search was running.
      const latest = await this.get(`trip:${id}`);
      if (!latest) continue;
      await this.put(`trip:${id}`, {
        ...latest, pending: false, lastTry: Date.now(), lastError: error,
        history: error ? latest.history : [...latest.history, entry].slice(-HISTORY),
      });
    }
    await this.schedule();
  }

  async schedule() {
    const times = (await this.trips()).map((t) => nextCheck(t)).filter((t) => t != null);
    if (times.length) await this.ctx.storage.setAlarm(Math.max(Date.now(), Math.min(...times)));
    else await this.ctx.storage.deleteAlarm();
  }

  /* ---------- Requests from the page ---------- */

  async state() {
    const { serpApiKey, cap } = await this.settings();
    return {
      hasKey: Boolean(serpApiKey),
      cap,
      used: await this.used(),
      offers: await this.get('offers', []),
      trips: (await this.trips()).map((t) => ({ ...t, ended: hasLeft(t) })),
    };
  }

  async route(name, body, id) {
    switch (name) {
      case 'GET /api/state':
        return this.state();
      case 'POST /api/settings':
        await this.put('settings', readSettings(body, await this.settings()));
        return this.state();
      case 'POST /api/search':
        return {
          flights: rankFlights(await this.api.outbound(readQuery(body.query)), readMiles(body.miles)).map(publicFlight),
          used: await this.used(),
        };
      case 'POST /api/price': {
        const { flight, returnFlight } = body;
        if (!flight?.token || !Array.isArray(flight.segments)) throw new ApiError('Choose a flight to check.', 400);
        const { returns, back, sellers } = await priceFlight(
          this.api, readQuery(body.query), flight, readFilters(body.filters), returnFlight ?? null,
        );
        return {
          returns: returns && returns.map(publicFlight),
          back: back && publicFlight(back),
          sellers,
          used: await this.used(),
        };
      }
      case 'POST /api/offers':
        await this.put('offers', [...(await this.get('offers', [])), readOffer(body)]);
        return this.state();
      case 'DELETE /api/offers':
        await this.put('offers', (await this.get('offers', [])).filter((o) => o.id !== id));
        return this.state();
      case 'POST /api/trips': {
        const trip = { ...readTrip(body), created: Date.now() };
        await this.put(`trip:${trip.id}`, trip);
        await this.schedule();
        return this.state();
      }
      case 'POST /api/trips/check': {
        const trip = await this.get(`trip:${id}`);
        if (!trip) throw new ApiError('That tracked trip no longer exists.', 404);
        await this.put(`trip:${id}`, { ...trip, pending: true });
        await this.schedule();
        return this.state();
      }
      case 'DELETE /api/trips':
        await this.ctx.storage.delete(`trip:${id}`);
        await this.schedule();
        return this.state();
      default:
        throw new ApiError('Not found.', 404);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const reply = (body, status = 200, headers = {}) =>
      Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
    try {
      if ((this.env.SITE_PASSWORD ?? '').length < MIN_PASSWORD) {
        throw new ApiError(`Setup isn't finished. Add a secret called SITE_PASSWORD, at least ${MIN_PASSWORD} characters long, in Cloudflare.`, 503);
      }
      let body = {};
      if (request.method !== 'GET') {
        // Requiring JSON stops other websites from posting here.
        if (!request.headers.get('content-type')?.startsWith('application/json')) throw new ApiError('Send JSON.', 415);
        const raw = await request.text();
        if (raw.length > 200_000) throw new ApiError('That request is too large.', 413);
        try {
          body = JSON.parse(raw || '{}');
        } catch {
          throw new ApiError('That request could not be read.', 400);
        }
      }
      const name = `${request.method} ${url.pathname}`;
      if (name === 'POST /api/login') return reply({ ok: true }, 200, { 'set-cookie': await this.signIn(request, body.password) });
      if (name === 'POST /api/logout') {
        return reply({ ok: true }, 200, { 'set-cookie': 'session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
      }
      if (!(await this.signedIn(request))) throw new ApiError('Sign in first.', 401);
      return reply(await this.route(name, body ?? {}, url.searchParams.get('id')));
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      return err instanceof ApiError
        ? reply({ error: err.message }, err.status)
        : reply({ error: 'Something went wrong. Try again.' }, 500);
    }
  }
}

export default {
  fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.TRACKER.get(env.TRACKER.idFromName('main')).fetch(request);
  },
};
