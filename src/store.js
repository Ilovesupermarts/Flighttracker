// Saves things in the script's own Google storage. Google allows 9 KB per item
// and 500 KB in all, so every value is kept as text split into parts:
// "trip:1" holds the number of parts, and "trip:1/0", "trip:1/1"... hold the text.
import { ApiError } from './error.js';

const PART = 8000;
const CACHE_PART = 90_000;
const CACHE_PARTS = 5;
const SIX_HOURS = 21_600; // The longest Google keeps something in its cache.

const props = () => PropertiesService.getScriptProperties();
const cache = () => CacheService.getScriptCache();

// Limits are in bytes, so everything is written as plain ASCII.
const toText = (value) =>
  JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function toParts(key, value, size) {
  const parts = toText(value).match(new RegExp(`.{1,${size}}`, 'g'));
  const entries = { [key]: String(parts.length) };
  parts.forEach((part, i) => { entries[`${key}/${i}`] = part; });
  return entries;
}

function fromParts(key, all) {
  if (all[key] == null) return undefined;
  const parts = Array.from({ length: Number(all[key]) }, (_, i) => all[`${key}/${i}`]);
  return parts.some((p) => p == null) ? undefined : JSON.parse(parts.join(''));
}

export const load = (key, fallback) => fromParts(key, props().getProperties()) ?? fallback;

export function loadTrips() {
  const all = props().getProperties();
  return Object.keys(all)
    .filter((key) => /^trip:[^/]+$/.test(key))
    .map((key) => fromParts(key, all))
    .sort((a, b) => a.created - b.created);
}

export function save(key, value) {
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

export function remove(key) {
  const count = Number(props().getProperty(key)) || 0;
  props().deleteProperty(key);
  for (let i = 0; i < count; i += 1) props().deleteProperty(`${key}/${i}`);
}

// The page and the hourly check can run at the same moment. Anything that reads
// a value, changes it and saves it goes through here, so nothing is lost.
export function withLock(work) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20_000);
  } catch (err) {
    throw new ApiError('Flighttracker is busy. Try again in a moment.');
  }
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

// The last search is only a convenience, so it lives in the short-term cache.
export function cacheSearch(value) {
  const entries = toParts('last', value, CACHE_PART);
  if (Number(entries.last) <= CACHE_PARTS) cache().putAll(entries, SIX_HOURS);
}

export function cachedSearch() {
  const keys = ['last', ...Array.from({ length: CACHE_PARTS }, (_, i) => `last/${i}`)];
  return fromParts('last', cache().getAll(keys)) ?? null;
}
