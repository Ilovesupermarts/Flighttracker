// Made by "npm run build". Change the files in src/ and page/ instead of this one.
var Flighttracker = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/main.js
  var main_exports = {};
  __export(main_exports, {
    api: () => api,
    checkDueTrips: () => checkDueTrips,
    doGet: () => doGet
  });

  // src/error.js
  var ApiError = class extends Error {
  };

  // src/input.js
  var bad = (message) => new ApiError(message);
  var isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v != null ? v : "") && !Number.isNaN(Date.parse(v));
  var text = (v, max = 80) => String(v != null ? v : "").trim().slice(0, max);
  var amount = (v) => {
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
      country: text(q.country, 2).toLowerCase()
    };
    const airports = /^[A-Z]{3}(,[A-Z]{3})*$/;
    if (!airports.test(query.from) || !airports.test(query.to)) throw bad("Choose where you fly from and to.");
    if (query.from === query.to) throw bad("The start and destination are the same.");
    if (!isDate(query.depart)) throw bad("Choose a departure date.");
    if (Date.parse(query.depart) < Date.now() - 2 * 864e5) throw bad("The departure date has passed.");
    if (query.return && !isDate(query.return)) throw bad("Choose a return date.");
    if (query.return && query.return < query.depart) throw bad("The return date is before the departure date.");
    if (query.adults < 1 || query.adults > 9) throw bad("Travellers must be between 1 and 9.");
    if (!["economy", "premium", "business", "first"].includes(query.cabin)) throw bad("Choose a cabin.");
    if (!/^[A-Z]{3}$/.test(query.currency) || !/^[a-z]{2}$/.test(query.country)) {
      throw bad("Choose a currency and country.");
    }
    return query;
  }
  function readFilters(f = {}) {
    const list = (v) => Array.isArray(v) ? v.slice(0, 200) : [];
    return {
      hiddenAirlines: list(f.hiddenAirlines).map((a) => ({ code: text(a == null ? void 0 : a.code, 3), name: text(a == null ? void 0 : a.name) })),
      hiddenTimes: list(f.hiddenTimes).map((v) => text(v, 20)),
      hiddenSellers: list(f.hiddenSellers).map((v) => text(v, 20)),
      maxStops: f.maxStops == null ? null : Math.max(0, Math.trunc(Number(f.maxStops)) || 0)
    };
  }
  var readMiles = (m) => ({ balance: amount(m == null ? void 0 : m.balance), per1000: amount(m == null ? void 0 : m.per1000) });
  var readTimeZone = (v) => /^[A-Za-z]+(\/[A-Za-z0-9_+-]+)*$/.test(v != null ? v : "") ? v : "UTC";
  var readTrip = (body) => ({
    id: Utilities.getUuid(),
    query: readQuery(body.query),
    filters: readFilters(body.filters),
    label: text(body.label, 120) || "Tracked trip",
    miles: readMiles(body.miles),
    target: amount(body.target),
    depth: [1, 3, 5].includes(Number(body.depth)) ? Number(body.depth) : 3,
    everyDays: [1, 3, 7].includes(Number(body.everyDays)) ? Number(body.everyDays) : 1,
    timeZone: readTimeZone(body.timeZone),
    history: [],
    checkingSince: null,
    lastTry: 0,
    lastError: null,
    emailed: null,
    emailFailed: false
  });
  function readOffer(o = {}) {
    const offer = {
      id: Utilities.getUuid(),
      code: text(o.code, 40),
      seller: text(o.seller).toLowerCase() === "trip.com" ? "trip.com" : text(o.seller),
      type: o.type === "percent" ? "percent" : "fixed",
      value: amount(o.value),
      currency: text(o.currency, 3).toUpperCase(),
      minSpend: amount(o.minSpend),
      maxDiscount: amount(o.maxDiscount),
      expires: isDate(o.expires) ? o.expires : null,
      onlyAirline: text(o.onlyAirline),
      withMiles: o.withMiles === true
    };
    if (!offer.code) throw bad("Enter the discount code.");
    if (!offer.seller) throw bad("Choose where the code works.");
    if (!offer.value) throw bad("Enter how much the code takes off.");
    if (offer.type === "percent" && offer.value > 100) throw bad("A percentage discount cannot be over 100.");
    if (!offer.expires) throw bad("Enter the date the code expires.");
    return offer;
  }
  function readSettings(body, current) {
    const next = { ...current };
    if (typeof body.apiKey === "string" && body.apiKey.trim()) {
      next.serpApiKey = text(body.apiKey, 200);
      if (!/^[A-Za-z0-9]+$/.test(next.serpApiKey)) throw bad("That doesn't look like a SerpApi key. Copy it again from your SerpApi account.");
    }
    if (body.cap !== void 0) {
      next.cap = Math.trunc(Number(body.cap));
      if (!(next.cap >= 1)) throw bad("The monthly limit must be at least 1.");
    }
    return next;
  }
  function readPrefs(p) {
    var _a, _b;
    const form = {};
    for (const id of ["from", "to", "depart", "return", "adults", "cabin", "miles", "country", "currency"]) {
      form[id] = text((_a = p == null ? void 0 : p.form) == null ? void 0 : _a[id]);
    }
    const milesRates = {};
    for (const [currency, rate] of Object.entries((_b = p == null ? void 0 : p.milesRates) != null ? _b : {}).slice(0, 50)) {
      if (/^[A-Z]{3}$/.test(currency)) milesRates[currency] = amount(rate);
    }
    return { form, milesRates, hiddenAirlines: readFilters(p).hiddenAirlines };
  }

  // src/pricing.js
  var MIN_MILES = 5e3;
  var round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  function nameKey(name = "") {
    return String(name).toLowerCase().replace(/\s+(airways|airlines|air lines)\s*$/, "").replace(/[^\p{L}\p{N}]/gu, "");
  }
  function sellerKind(name, flaggedAsAirline, flightAirlineNames = []) {
    if (/^trip\.com\b/i.test(String(name).trim())) return "trip";
    if (flaggedAsAirline === true) return "airline";
    return flightAirlineNames.some((a) => nameKey(a) === nameKey(name)) ? "airline" : null;
  }
  var isCathay = (seller) => seller.kind === "airline" && nameKey(seller.name) === "cathaypacific";
  function offerApplies(offer, { price, currency, seller, airlineNames: airlineNames2 = [], today }) {
    const sellerMatches = offer.seller === "trip.com" ? seller.kind === "trip" : seller.kind === "airline" && nameKey(offer.seller) === nameKey(seller.name);
    if (!sellerMatches) return false;
    if (offer.starts && today < offer.starts) return false;
    if (offer.expires && today > offer.expires) return false;
    const usesMoney = offer.type === "fixed" || offer.minSpend || offer.maxDiscount;
    if (usesMoney && offer.currency !== currency) return false;
    if (offer.minSpend && price < offer.minSpend) return false;
    if (offer.onlyAirline && !airlineNames2.some((a) => nameKey(a) === nameKey(offer.onlyAirline))) {
      return false;
    }
    return true;
  }
  function offerDiscount(offer, price) {
    let off = offer.type === "percent" ? price * offer.value / 100 : offer.value;
    if (offer.maxDiscount) off = Math.min(off, offer.maxDiscount);
    return round2(Math.min(off, price));
  }
  function milesDiscount(price, { balance = 0, per1000 = 0 } = {}) {
    if (!(balance >= MIN_MILES) || !(per1000 > 0) || !(price > 0)) return { miles: 0, off: 0 };
    const miles = Math.min(Math.floor(balance), Math.ceil(price / per1000 * 1e3));
    if (miles < MIN_MILES) return { miles: 0, off: 0 };
    return { miles, off: round2(Math.min(price, miles * per1000 / 1e3)) };
  }
  function finalPrice({ price, currency, seller, airlineNames: airlineNames2, offers = [], miles, today }) {
    const usable = offers.filter(
      (o) => offerApplies(o, { price, currency, seller, airlineNames: airlineNames2, today })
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
            final
          };
        }
      }
    }
    return best;
  }
  var TIME_BANDS = [
    { id: "night", label: "Midnight to 6am", from: 0, to: 6 },
    { id: "morning", label: "6am to noon", from: 6, to: 12 },
    { id: "afternoon", label: "Noon to 6pm", from: 12, to: 18 },
    { id: "evening", label: "6pm to midnight", from: 18, to: 24 }
  ];
  function timeBand(depart) {
    var _a, _b;
    const hour = Number(String(depart).slice(11, 13));
    return (_b = (_a = TIME_BANDS.find((b) => hour >= b.from && hour < b.to)) == null ? void 0 : _a.id) != null ? _b : null;
  }
  var usesHiddenAirline = (flight, hidden = []) => flight.segments.some(
    (s) => hidden.some(
      (h) => h.code === s.code || s.operator && nameKey(s.operator).startsWith(nameKey(h.name))
    )
  );
  function passesFilters(flight, filters = {}, { ignoreTimes = false } = {}) {
    var _a;
    if (usesHiddenAirline(flight, filters.hiddenAirlines)) return false;
    if (filters.maxStops != null && flight.stops > filters.maxStops) return false;
    if (!ignoreTimes && ((_a = filters.hiddenTimes) == null ? void 0 : _a.includes(timeBand(flight.depart)))) return false;
    return true;
  }
  function sellerAllowed(seller, filters = {}) {
    var _a, _b;
    if ((_a = filters.hiddenSellers) == null ? void 0 : _a.includes(seller.kind)) return false;
    return !((_b = filters.hiddenAirlines) != null ? _b : []).some(
      (h) => seller.kind === "airline" && nameKey(h.name) === nameKey(seller.name)
    );
  }
  var airlineNames = (...flights) => [
    ...new Set(flights.filter(Boolean).flatMap((f) => f.segments.map((s) => s.airline)))
  ];
  var thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
  function money(value, currency) {
    const [whole, cents] = Math.abs(value).toFixed(2).split(".");
    return `${value < 0 ? "\u2212" : ""}${currency} ${thousands(whole)}${cents === "00" ? "" : `.${cents}`}`;
  }
  var howPriced = (best, currency) => [
    `Fare ${money(best.cash, currency)}`,
    best.code && `code ${best.code} \u2212${money(best.codeOff, currency)}`,
    best.miles > 0 && `${thousands(best.miles)} miles \u2212${money(best.milesOff, currency)}`
  ].filter(Boolean).join(", ");

  // src/serpapi.js
  var CABINS = { economy: 1, premium: 2, business: 3, first: 4 };
  var MAX_URL = 2e3;
  function toFlight(raw) {
    var _a, _b, _c, _d, _e;
    const segments = ((_a = raw.flights) != null ? _a : []).map((f) => {
      var _a2, _b2, _c2, _d2, _e2, _f, _g, _h, _i, _j, _k, _l;
      return {
        code: String((_a2 = f.flight_number) != null ? _a2 : "").split(" ")[0],
        number: (_b2 = f.flight_number) != null ? _b2 : "",
        airline: (_c2 = f.airline) != null ? _c2 : "Unknown airline",
        operator: (_d2 = f.plane_and_crew_by) != null ? _d2 : null,
        from: (_f = (_e2 = f.departure_airport) == null ? void 0 : _e2.id) != null ? _f : "",
        to: (_h = (_g = f.arrival_airport) == null ? void 0 : _g.id) != null ? _h : "",
        depart: (_j = (_i = f.departure_airport) == null ? void 0 : _i.time) != null ? _j : "",
        arrive: (_l = (_k = f.arrival_airport) == null ? void 0 : _k.time) != null ? _l : ""
      };
    });
    if (!segments.length) return null;
    const last = segments[segments.length - 1];
    return {
      id: segments.map((s) => `${s.number}@${s.depart}`).join("|"),
      token: (_c = (_b = raw.booking_token) != null ? _b : raw.departure_token) != null ? _c : null,
      segments,
      stops: segments.length - 1,
      via: ((_d = raw.layovers) != null ? _d : []).map((l) => l.id).filter(Boolean),
      minutes: (_e = raw.total_duration) != null ? _e : null,
      depart: segments[0].depart,
      arrive: last.arrive,
      from: segments[0].from,
      to: last.to,
      hint: typeof raw.price === "number" ? raw.price : Infinity
    };
  }
  var publicFlight = ({ hint, ...flight }) => flight;
  function toSellers(options = [], airlineNames2 = []) {
    var _a, _b, _c;
    const sellers = [];
    for (const option of options) {
      const offer = option.together;
      const kind = offer && sellerKind(offer.book_with, offer.airline, airlineNames2);
      if (!kind || option.separate_tickets || typeof offer.price !== "number") continue;
      const request = offer.booking_request;
      const safeLink = ((_a = request == null ? void 0 : request.url) == null ? void 0 : _a.startsWith("https://www.google.com/")) ? request : null;
      sellers.push({
        name: offer.book_with,
        kind,
        price: offer.price,
        fare: (_b = offer.option_title) != null ? _b : null,
        booking: safeLink && { url: safeLink.url, postData: (_c = safeLink.post_data) != null ? _c : "" }
      });
    }
    const cheapest = /* @__PURE__ */ new Map();
    for (const s of sellers) {
      const seen = cheapest.get(s.name);
      if (!seen || s.price < seen.price) cheapest.set(s.name, s);
    }
    return [...cheapest.values()].sort((a, b) => a.price - b.price);
  }
  function createSerpApi({ key, spend }) {
    function call(query, extra = {}) {
      const params = {
        engine: "google_flights",
        hl: "en",
        gl: query.country,
        currency: query.currency,
        departure_id: query.from,
        arrival_id: query.to,
        outbound_date: query.depart,
        type: query.return ? "1" : "2",
        adults: query.adults,
        travel_class: CABINS[query.cabin],
        ...query.return && { return_date: query.return },
        ...extra,
        api_key: key()
      };
      const url = `https://serpapi.com/search.json?${Object.entries(params).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
      if (url.length > MAX_URL) throw new ApiError("Google can't look up this flight, because its details are too long.");
      spend();
      let res;
      try {
        res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      } catch (err) {
        throw new ApiError("Couldn't reach SerpApi. Try again in a few minutes.");
      }
      const status = res.getResponseCode();
      let body = null;
      try {
        body = JSON.parse(res.getContentText());
      } catch (err) {
      }
      if (status === 401) throw new ApiError("SerpApi rejected the key. Check it in Settings.");
      if (status === 429) throw new ApiError("Your SerpApi plan has no searches left, or too many were sent this hour.");
      if (body == null ? void 0 : body.error) {
        if (/hasn't returned any results/i.test(body.error)) return {};
        throw new ApiError(`SerpApi: ${body.error}`);
      }
      if (status !== 200 || !body) throw new ApiError(`SerpApi returned an error (${status}).`);
      return body;
    }
    const readFlights = (body) => {
      var _a, _b;
      return [...(_a = body.best_flights) != null ? _a : [], ...(_b = body.other_flights) != null ? _b : []].map(toFlight).filter((f) => f == null ? void 0 : f.token).sort((a, b) => a.hint - b.hint);
    };
    return {
      outbound: (query) => readFlights(call(query)),
      returns: (query, departureToken) => readFlights(call(query, { departure_token: departureToken })),
      sellers: (query, bookingToken, airlineNames2) => toSellers(call(query, { booking_token: bookingToken }).booking_options, airlineNames2)
    };
  }

  // src/store.js
  var PART = 8e3;
  var CACHE_PART = 9e4;
  var CACHE_PARTS = 5;
  var SIX_HOURS = 21600;
  var props = () => PropertiesService.getScriptProperties();
  var cache = () => CacheService.getScriptCache();
  var toText = (value) => JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  function toParts(key, value, size) {
    const parts = toText(value).match(new RegExp(`.{1,${size}}`, "g"));
    const entries = { [key]: String(parts.length) };
    parts.forEach((part, i) => {
      entries[`${key}/${i}`] = part;
    });
    return entries;
  }
  function fromParts(key, all) {
    if (all[key] == null) return void 0;
    const parts = Array.from({ length: Number(all[key]) }, (_, i) => all[`${key}/${i}`]);
    return parts.some((p) => p == null) ? void 0 : JSON.parse(parts.join(""));
  }
  var load = (key, fallback) => {
    var _a;
    return (_a = fromParts(key, props().getProperties())) != null ? _a : fallback;
  };
  function loadTrips() {
    const all = props().getProperties();
    return Object.keys(all).filter((key) => /^trip:[^/]+$/.test(key)).map((key) => fromParts(key, all)).sort((a, b) => a.created - b.created);
  }
  function save(key, value) {
    const entries = toParts(key, value, PART);
    const before = Number(props().getProperty(key)) || 0;
    try {
      props().setProperties(entries);
    } catch (err) {
      console.error(err);
      throw new ApiError("Google couldn't save that. If it keeps happening, stop tracking an old trip to free up space.");
    }
    for (let i = Number(entries[key]); i < before; i += 1) props().deleteProperty(`${key}/${i}`);
  }
  function remove(key) {
    const count = Number(props().getProperty(key)) || 0;
    props().deleteProperty(key);
    for (let i = 0; i < count; i += 1) props().deleteProperty(`${key}/${i}`);
  }
  function withLock(work) {
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(2e4);
    } catch (err) {
      throw new ApiError("Flighttracker is busy. Try again in a moment.");
    }
    try {
      return work();
    } finally {
      lock.releaseLock();
    }
  }
  function cacheSearch(value) {
    const entries = toParts("last", value, CACHE_PART);
    if (Number(entries.last) <= CACHE_PARTS) cache().putAll(entries, SIX_HOURS);
  }
  function cachedSearch() {
    var _a;
    const keys = ["last", ...Array.from({ length: CACHE_PARTS }, (_, i) => `last/${i}`)];
    return (_a = fromParts("last", cache().getAll(keys))) != null ? _a : null;
  }

  // src/trips.js
  var HOUR = 36e5;
  var CUT_OFF = 7 * 6e4;
  var dateIn = (timeZone, at = Date.now()) => Utilities.formatDate(new Date(at), timeZone, "yyyy-MM-dd");
  function rankFlights(flights, miles) {
    const likely = (f) => {
      const cathay = Number.isFinite(f.hint) && f.segments.some((s) => nameKey(s.airline) === "cathaypacific");
      return cathay ? f.hint - milesDiscount(f.hint, miles).off : f.hint;
    };
    return [...flights].sort((a, b) => likely(a) < likely(b) ? -1 : likely(a) > likely(b) ? 1 : 0);
  }
  function priceFlight(api2, query, flight, filters, returnFlight = null) {
    var _a;
    let returns = null;
    let back = returnFlight;
    if (query.return && !back) {
      returns = api2.returns(query, flight.token).filter(
        (f) => passesFilters(f, filters, { ignoreTimes: true })
      );
      back = (_a = returns[0]) != null ? _a : null;
      if (!back) return { returns: [], back: null, sellers: [] };
    }
    const token = query.return ? back.token : flight.token;
    const sellers = api2.sellers(query, token, airlineNames(flight, back));
    return { returns, back, sellers };
  }
  function findBest(api2, trip, offers, today) {
    const { query, filters, miles, depth } = trip;
    const flights = rankFlights(api2.outbound(query), miles).filter((f) => passesFilters(f, filters));
    let best = null;
    for (const flight of flights.slice(0, depth)) {
      const { back, sellers } = priceFlight(api2, query, flight, filters);
      for (const seller of sellers.filter((s) => sellerAllowed(s, filters))) {
        const cost = finalPrice({
          price: seller.price,
          currency: query.currency,
          seller,
          airlineNames: airlineNames(flight, back),
          offers,
          miles,
          today
        });
        if (!best || cost.final < best.final) {
          best = {
            ...cost,
            seller: seller.name,
            numbers: [flight, back].filter(Boolean).map((f) => f.segments.map((s) => s.number).join(", "))
          };
        }
      }
    }
    return best;
  }
  var hasLeft = (trip, now = Date.now()) => trip.query.depart < dateIn(trip.timeZone, now);
  var isChecking = (trip, now = Date.now()) => Boolean(trip.checkingSince) && now - trip.checkingSince < CUT_OFF;
  function nextCheck(trip, now = Date.now()) {
    if (hasLeft(trip, now)) return null;
    if (trip.lastError) return trip.lastTry + 6 * HOUR;
    return trip.lastTry + trip.everyDays * 24 * HOUR;
  }

  // src/main.js
  var MINUTE = 6e4;
  var HISTORY = 400;
  var TIMER = "checkDueTrips";
  var FIRST_SETTINGS = { cap: 250 };
  var thisMonth = () => dateIn("UTC").slice(0, 7);
  function used() {
    const usage = load("usage", {});
    return usage.month === thisMonth() ? usage.count : 0;
  }
  var serpapi = createSerpApi({
    key() {
      const { serpApiKey } = load("settings", FIRST_SETTINGS);
      if (!serpApiKey) throw new ApiError("Add your SerpApi key in Settings first.");
      return serpApiKey;
    },
    // Counts one search, or stops it if the monthly limit is reached.
    spend: () => withLock(() => {
      const { cap } = load("settings", FIRST_SETTINGS);
      const count = used();
      if (count >= cap) {
        throw new ApiError(`You've reached your limit of ${cap} searches this month. You can raise it in Settings.`);
      }
      save("usage", { month: thisMonth(), count: count + 1 });
    })
  });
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
    const day = (date) => Utilities.formatDate(/* @__PURE__ */ new Date(`${date}T12:00:00Z`), "UTC", "d MMM yyyy");
    const cash = (v) => money(v, query.currency);
    const page = ScriptApp.getService().getUrl();
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      name: "Flighttracker",
      subject: `${label}: ${cash(best.final)}`,
      body: [
        `${label}, ${day(query.depart)}${query.return ? ` to ${day(query.return)}` : ", one way"}`,
        "",
        `You pay: ${cash(best.final)} (your target is ${cash(target)})`,
        `Buy from: ${best.seller}`,
        `Flights: ${best.numbers.join(" and ")}`,
        `How: ${howPriced(best, query.currency)}`,
        "",
        "This is an estimate, so confirm the price on the booking page before you buy.",
        page ? `Your tracker: ${page}` : ""
      ].join("\n")
    });
  }
  function alertIfReached(trip, best) {
    if (!trip.target || !best) return {};
    if (best.final > trip.target) return { emailed: null, emailFailed: false };
    if (trip.emailed && best.final >= trip.emailed.price) return {};
    if (!load(`trip:${trip.id}`)) return {};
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
      if (!found) throw new ApiError("That tracked trip no longer exists.");
      if (isChecking(found)) return null;
      const begun = { ...found, checkingSince: Date.now(), lastTry: Date.now(), lastError: "The check was cut short." };
      save(key, begun);
      return begun;
    });
    if (!trip) return;
    let result;
    try {
      const best = findBest(serpapi, trip, load("offers", []), dateIn(trip.timeZone));
      result = { ...alertIfReached(trip, best), lastError: null, history: [...trip.history, { at: Date.now(), best }].slice(-HISTORY) };
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      result = { lastError: err instanceof ApiError ? err.message : "The check failed unexpectedly." };
    }
    withLock(() => {
      const latest = load(key);
      if (latest) save(key, { ...latest, ...result, checkingSince: null, lastTry: Date.now() });
    });
  }
  function checkDueTrips() {
    const started = Date.now();
    const due = withLock(loadTrips).map((trip) => ({ id: trip.id, at: nextCheck(trip) })).filter(({ at }) => at != null && at <= started + 30 * MINUTE).sort((a, b) => a.at - b.at);
    for (const { id } of due) {
      if (Date.now() - started > 3 * MINUTE) return;
      try {
        runCheck(id);
      } catch (err) {
        console.error(err);
      }
    }
  }
  var state = () => withLock(() => {
    const { serpApiKey, cap } = load("settings", FIRST_SETTINGS);
    return {
      hasKey: Boolean(serpApiKey),
      cap,
      used: used(),
      offers: load("offers", []),
      trips: loadTrips().map((t) => ({ ...t, pending: isChecking(t), ended: hasLeft(t) }))
    };
  });
  var actions = {
    state,
    start: () => ({ ...state(), prefs: load("prefs", null), last: cachedSearch() }),
    remember({ prefs, last }) {
      withLock(() => save("prefs", readPrefs(prefs)));
      if (last) cacheSearch(last);
      return {};
    },
    settings(body) {
      withLock(() => save("settings", readSettings(body, load("settings", FIRST_SETTINGS))));
      return state();
    },
    search({ query, miles }) {
      const flights = rankFlights(serpapi.outbound(readQuery(query)), readMiles(miles));
      return { flights: flights.map(publicFlight), used: used() };
    },
    price({ query, flight, returnFlight, filters }) {
      if (!(flight == null ? void 0 : flight.token) || !Array.isArray(flight.segments)) throw new ApiError("Choose a flight to check.");
      const { returns, back, sellers } = priceFlight(
        serpapi,
        readQuery(query),
        flight,
        readFilters(filters),
        returnFlight != null ? returnFlight : null
      );
      return { returns: returns && returns.map(publicFlight), back: back && publicFlight(back), sellers, used: used() };
    },
    addOffer(body) {
      const offer = readOffer(body);
      withLock(() => save("offers", [...load("offers", []), offer]));
      return state();
    },
    removeOffer({ id }) {
      withLock(() => save("offers", load("offers", []).filter((o) => o.id !== id)));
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
    }
  };
  function api(name, json) {
    try {
      if (!Object.keys(actions).includes(name)) throw new ApiError("That action does not exist.");
      return JSON.stringify(actions[name](JSON.parse(json || "{}")));
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      return JSON.stringify({ error: err instanceof ApiError ? err.message : "Something went wrong. Try again." });
    }
  }
  function doGet() {
    return HtmlService.createHtmlOutputFromFile("Index").setTitle("Flighttracker").addMetaTag("viewport", "width=device-width, initial-scale=1");
  }
  return __toCommonJS(main_exports);
})();

function doGet() { return Flighttracker.doGet(); }
function api(name, json) { return Flighttracker.api(name, json); }
function checkDueTrips() { return Flighttracker.checkDueTrips(); }
