// A stand-in for Google Apps Script that runs the finished Code.gs. Like the real
// thing it has no browser or Node features, and it refuses whatever breaks Google's
// published limits. It can't prove that Google itself behaves the same way.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bytes = (text) => Buffer.byteLength(text);

export function fakeGoogle({ answer }) {
  const props = new Map();
  const cache = new Map();
  const triggers = [];
  const emails = [];
  const errors = [];
  const refuse = { fetch: false, email: false, trigger: false };
  let locked = false;
  let ahead = 0; // How far the clock has been moved forward.

  const setAll = (entries) => {
    assert.ok(locked, 'Saved something without the lock');
    for (const [key, value] of Object.entries(entries)) {
      assert.equal(typeof value, 'string');
      if (bytes(value) > 9 * 1024) throw new Error('Argument too large: value');
      props.set(key, value);
    }
    if ([...props].reduce((sum, [k, v]) => sum + bytes(k) + bytes(v), 0) > 500 * 1024) throw new Error('Property storage quota exceeded');
  };
  const properties = {
    getProperty: (key) => props.get(key) ?? null,
    getProperties: () => Object.fromEntries(props),
    setProperties: setAll,
    deleteProperty(key) { assert.ok(locked, 'Deleted something without the lock'); props.delete(key); },
  };

  const context = vm.createContext({
    console: { error: (e) => errors.push(e), log() {} },
    PropertiesService: { getScriptProperties: () => properties },
    CacheService: { getScriptCache: () => ({
      getAll: (keys) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
      putAll(entries, seconds) {
        assert.ok(seconds <= 21_600);
        for (const [key, value] of Object.entries(entries)) {
          if (bytes(value) > 100 * 1024) throw new Error('Argument too large: value');
          cache.set(key, value);
        }
      },
    }) },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.ok(!locked, 'Waited for a lock it already holds'); locked = true; },
      releaseLock() { locked = false; },
    }) },
    UrlFetchApp: { fetch(url, options) {
      assert.ok(!locked, 'Searched while holding the lock, which would block the page');
      assert.deepEqual({ ...options }, { muteHttpExceptions: true });
      if (url.length > 2082) throw new Error('Limit Exceeded: URLFetch URL Length.');
      if (refuse.fetch) throw new Error(`Address unavailable: ${url}`);
      const [status, body] = answer(url);
      return { getResponseCode: () => status, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) };
    } },
    ScriptApp: {
      getProjectTriggers: () => [...triggers],
      newTrigger: (name) => ({ timeBased: () => ({ everyHours: (hours) => ({ create() {
        if (refuse.trigger) throw new Error('You do not have permission to call ScriptApp.newTrigger');
        triggers.push({ getHandlerFunction: () => name, hours });
      } }) }) }),
      deleteTrigger(t) { triggers.splice(triggers.indexOf(t), 1); },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }),
    },
    MailApp: { sendEmail(message) {
      if (refuse.email) throw new Error('Service invoked too many times for one day: email.');
      emails.push({ ...message });
    } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate(date, timeZone, pattern) {
        const part = (options) => new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date);
        if (pattern === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);
        assert.equal(pattern, 'd MMM yyyy');
        return `${part({ day: 'numeric' })} ${part({ month: 'short' })} ${part({ year: 'numeric' })}`;
      },
    },
    HtmlService: { createHtmlOutputFromFile(name) {
      const page = { html: readFileSync(`google/${name}.html`, 'utf8'), title: '', meta: {} };
      const output = {
        page,
        setTitle(title) { page.title = title; return output; },
        addMetaTag(key, content) { page.meta[key] = content; return output; },
      };
      return output;
    } },
  });
  const clock = vm.runInContext('Date', context);
  clock.now = () => Date.now() + ahead;
  vm.runInContext(readFileSync('google/Code.gs', 'utf8'), context, { filename: 'Code.gs' });

  return {
    props, triggers, emails, errors, refuse,
    page: () => context.doGet().page,
    // Everything crosses to the page as text, exactly as google.script.run sends it.
    run: (name, body = {}) => JSON.parse(context.api(name, JSON.stringify(body))),
    hourPasses(hours = 1) {
      for (let i = 0; i < hours; i += 1) {
        ahead += 3_600_000;
        for (const t of [...triggers]) context[t.getHandlerFunction()]();
      }
    },
    skip(ms) { ahead += ms; },
  };
}
