// The part that runs on Google. Google calls doGet to open the page, api when
// the page asks for something, and checkDueTrips every hour.
import { ApiError } from './error.js';
import { readFilters, readMiles, readOffer, readPrefs, readQuery, readSettings, readTrip } from './input.js';
import { howPriced, money } from './pricing.js';
import { createSerpApi, publicFlight } from './serpapi.js';
import { cachedSearch, cacheSearch, load, loadTrips, remove, save, withLock } from './store.js';
import { dateIn, findBest, hasLeft, isChecking, nextCheck, priceFlight, rankFlights } from './trips.js';

const MINUTE = 60_000;
const HISTORY = 400; // Fares go on sale under a year ahead, so this covers daily checks.
const TIMER = 'checkDueTrips';
const FIRST_SETTINGS = { cap: 250 };

/* ---------- Searching ---------- */

const thisMonth = () => dateIn('UTC').slice(0, 7);
function used() {
  const usage = load('usage', {});
  return usage.month === thisMonth() ? usage.count : 0;
}

const serpapi = createSerpApi({
  key() {
    const { serpApiKey } = load('settings', FIRST_SETTINGS);
    if (!serpApiKey) throw new ApiError('Add your SerpApi key in Settings first.');
    return serpApiKey;
  },
  // Counts one search, or stops it if the monthly limit is reached.
  spend: () => withLock(() => {
    const { cap } = load('settings', FIRST_SETTINGS);
    const count = used();
    if (count >= cap) {
      throw new ApiError(`You've reached your limit of ${cap} searches this month. You can raise it in Settings.`);
    }
    save('usage', { month: thisMonth(), count: count + 1 });
  }),
});

/* ---------- Tracked trips ---------- */

function startTimer() {
  try {
    if (ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === TIMER)) return;
    ScriptApp.newTrigger(TIMER).timeBased().everyHours(1).create();
  } catch (err) {
    console.error(err);
    throw new ApiError("Google didn't allow automatic checks. Deploy the script again and approve all its permissions.");
  }
}

function stopTimer() {
  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === TIMER) ScriptApp.deleteTrigger(t);
}

function sendAlert({ label, query, target }, best) {
  const day = (date) => Utilities.formatDate(new Date(`${date}T12:00:00Z`), 'UTC', 'd MMM yyyy');
  const cash = (v) => money(v, query.currency);
  const page = ScriptApp.getService().getUrl();
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    name: 'Flighttracker',
    subject: `${label}: ${cash(best.final)}`,
    body: [
      `${label}, ${day(query.depart)}${query.return ? ` to ${day(query.return)}` : ', one way'}`,
      '',
      `You pay: ${cash(best.final)} (your target is ${cash(target)})`,
      `Buy from: ${best.seller}`,
      `Flights: ${best.numbers.join(' and ')}`,
      `How: ${howPriced(best, query.currency)}`,
      '',
      'This is an estimate, so confirm the price on the booking page before you buy.',
      page ? `Your tracker: ${page}` : '',
    ].join('\n'),
  });
}

// Emails when a trip reaches its target, then again only if it gets cheaper.
function alertIfReached(trip, best) {
  if (!trip.target || !best) return {};
  if (best.final > trip.target) return { emailed: null, emailFailed: false };
  if (trip.emailed && best.final >= trip.emailed.price) return {};
  if (!load(`trip:${trip.id}`)) return {}; // Removed while the search was running.
  try {
    sendAlert(trip, best);
    return { emailed: { at: Date.now(), price: best.final }, emailFailed: false };
  } catch (err) {
    console.error(err);
    return { emailFailed: true };
  }
}

function runCheck(id) {
  const key = `trip:${id}`;
  const trip = withLock(() => {
    const found = load(key);
    if (!found) throw new ApiError('That tracked trip no longer exists.');
    if (isChecking(found)) return null;
    // Marked as failed until it finishes. If Google cuts it short, it then waits
    // before trying again instead of using up searches every hour.
    const begun = { ...found, checkingSince: Date.now(), lastTry: Date.now(), lastError: 'The check was cut short.' };
    save(key, begun);
    return begun;
  });
  if (!trip) return;

  let result;
  try {
    const best = findBest(serpapi, trip, load('offers', []), dateIn(trip.timeZone));
    result = { ...alertIfReached(trip, best), lastError: null, history: [...trip.history, { at: Date.now(), best }].slice(-HISTORY) };
  } catch (err) {
    if (!(err instanceof ApiError)) console.error(err);
    result = { lastError: err instanceof ApiError ? err.message : 'The check failed unexpectedly.' };
  }
  withLock(() => {
    const latest = load(key);
    if (latest) save(key, { ...latest, ...result, checkingSince: null, lastTry: Date.now() });
  });
}

export function checkDueTrips() {
  const started = Date.now();
  // The timer isn't exact, so a trip due within half an hour counts as due now.
  const due = withLock(loadTrips)
    .map((trip) => ({ id: trip.id, at: nextCheck(trip) }))
    .filter(({ at }) => at != null && at <= started + 30 * MINUTE)
    .sort((a, b) => a.at - b.at);
  for (const { id } of due) {
    // Google stops a script after six minutes. Any trips left wait for the next hour.
    if (Date.now() - started > 3 * MINUTE) return;
    try {
      runCheck(id);
    } catch (err) {
      console.error(err);
    }
  }
}

/* ---------- Requests from the page ---------- */

const state = () => withLock(() => {
  const { serpApiKey, cap } = load('settings', FIRST_SETTINGS);
  return {
    hasKey: Boolean(serpApiKey),
    cap,
    used: used(),
    offers: load('offers', []),
    trips: loadTrips().map((t) => ({ ...t, pending: isChecking(t), ended: hasLeft(t) })),
  };
});

const actions = {
  state,
  start: () => ({ ...state(), prefs: load('prefs', null), last: cachedSearch() }),
  remember({ prefs, last }) {
    withLock(() => save('prefs', readPrefs(prefs)));
    if (last) cacheSearch(last);
    return {};
  },
  settings(body) {
    withLock(() => save('settings', readSettings(body, load('settings', FIRST_SETTINGS))));
    return state();
  },
  search({ query, miles }) {
    const flights = rankFlights(serpapi.outbound(readQuery(query)), readMiles(miles));
    return { flights: flights.map(publicFlight), used: used() };
  },
  price({ query, flight, returnFlight, filters }) {
    if (!flight?.token || !Array.isArray(flight.segments)) throw new ApiError('Choose a flight to check.');
    const { returns, back, sellers } = priceFlight(
      serpapi, readQuery(query), flight, readFilters(filters), returnFlight ?? null,
    );
    return { returns: returns && returns.map(publicFlight), back: back && publicFlight(back), sellers, used: used() };
  },
  addOffer(body) {
    const offer = readOffer(body);
    withLock(() => save('offers', [...load('offers', []), offer]));
    return state();
  },
  removeOffer({ id }) {
    withLock(() => save('offers', load('offers', []).filter((o) => o.id !== id)));
    return state();
  },
  addTrip(body) {
    const trip = { ...readTrip(body), created: Date.now() };
    startTimer();
    withLock(() => save(`trip:${trip.id}`, trip));
    return { ...state(), added: trip.id };
  },
  checkTrip({ id }) {
    runCheck(id);
    return state();
  },
  removeTrip({ id }) {
    withLock(() => remove(`trip:${id}`));
    const next = state();
    if (!next.trips.length) stopTimer();
    return next;
  },
};

// Answers are sent as text, because Google changes some values it passes along.
export function api(name, json) {
  try {
    if (!Object.keys(actions).includes(name)) throw new ApiError('That action does not exist.');
    return JSON.stringify(actions[name](JSON.parse(json || '{}')));
  } catch (err) {
    if (!(err instanceof ApiError)) console.error(err);
    return JSON.stringify({ error: err instanceof ApiError ? err.message : 'Something went wrong. Try again.' });
  }
}

export function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Flighttracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
