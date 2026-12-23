// The offline switch (public/ui/offline.js) against a fake navigator.serviceWorker (#33): quick toggles whose
// promises settle out of order, a worker that fails to install, a worker that belongs to another app, and a
// browser that refuses to list workers (private browsing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats', 'footer']);
const stored = new Map();
let writes = 0; // every change of the switch, and the sync on load, ends by storing the flag, also when it fails
globalThis.localStorage = {
  getItem: (k) => (stored.has(k) ? stored.get(k) : null),
  setItem: (k, v) => { stored.set(k, String(v)); if (k === 'rb:offline') writes += 1; },
  removeItem: (k) => stored.delete(k),
};
globalThis.window ??= globalThis; // offline.js once read caches through window
const ORIGIN = 'http://127.0.0.1:4780';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Wait for a result instead of a fixed time: on a busy machine a change can take longer. After 10 s the checks that follow say what is missing. */
async function until(done) {
  for (const end = Date.now() + 10_000; !done() && Date.now() < end;) await wait(2);
}

/** A service worker container whose register() and getRegistrations() take `delays` ms to settle. */
function fakeServiceWorker({ delays = {}, outcome = 'activated', existing = [], listFails = false } = {}) {
  const regs = new Set();
  const makeReg = (path, state) => {
    const worker = Object.assign(new EventTarget(), { scriptURL: `${ORIGIN}${path}`, state });
    const reg = {
      installing: state === 'installing' ? worker : null,
      waiting: null,
      active: state === 'activated' ? worker : null,
      async unregister() { regs.delete(reg); return true; },
    };
    regs.add(reg);
    return { reg, worker };
  };
  for (const path of existing) makeReg(path, 'activated');
  return Object.assign(new EventTarget(), {
    controller: null,
    regs,
    ours: () => [...regs].filter((r) => (r.installing ?? r.active)?.scriptURL === `${ORIGIN}/sw.js`).length,
    others: () => [...regs].filter((r) => (r.installing ?? r.active)?.scriptURL !== `${ORIGIN}/sw.js`).length,
    async register(path) {
      await wait(delays.register ?? 0);
      const found = [...regs].find((r) => r.active?.scriptURL === `${ORIGIN}${path}`);
      if (found) return found;
      const { reg, worker } = makeReg(path, 'installing');
      setTimeout(() => {
        worker.state = outcome;
        reg.installing = null;
        if (outcome === 'redundant') regs.delete(reg);
        else reg.active = worker;
        worker.dispatchEvent(new Event('statechange'));
      }, delays.install ?? 5);
      return reg;
    },
    async getRegistrations() {
      await wait(delays.list ?? 0);
      if (listFails) throw new DOMException('The operation is insecure.', 'SecurityError');
      return [...regs];
    },
  });
}

const { setupOffline, reloadOnNewWorker } = await import('../public/ui/offline.js');

/** A fresh switch and note, wired up with `sw` and the stored flag set to `on`. */
function setup(sw, on = false) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: sw } });
  stored.clear();
  if (on) stored.set('rb:offline', 'true');
  dom.get('footer').innerHTML = '<input id="offline-switch"><p id="offline-note"></p>';
  const before = writes;
  setupOffline();
  /** The sync on load is over. Until then a change in another tab is not shown, however long this machine takes. */
  const settled = async () => {
    await until(() => writes > before);
    await wait(0);
  };
  const box = dom.get('offline-switch');
  const toggle = (checked) => {
    box.checked = checked;
    box.dispatchEvent({ type: 'change' });
  };
  return { settled, box, note: dom.get('offline-note'), toggle, flag: () => stored.get('rb:offline') === 'true' };
}

test('two quick changes whose promises settle out of order leave switch, stored flag and worker in agreement', async () => {
  // On, then off before register() answers; the switch-off's getRegistrations() answers first.
  const sw = fakeServiceWorker({ delays: { register: 30, list: 0 } });
  const s = setup(sw);
  await s.settled();
  s.toggle(true);
  s.toggle(false);
  await until(() => s.note.textContent);
  assert.equal(s.box.checked, false);
  assert.equal(s.flag(), false, 'stored flag');
  assert.equal(sw.ours(), 0, 'no worker is left registered behind a switch that is off');
  assert.equal(s.note.textContent, 'Off. The offline copy was removed.');

  // Off, then on again: the last position wins.
  s.toggle(false);
  s.toggle(true);
  await until(() => s.note.textContent.startsWith('On.'));
  assert.equal(s.box.checked, true);
  assert.equal(s.flag(), true);
  assert.equal(sw.ours(), 1);
  assert.match(s.note.textContent, /^On\./);
});

test('switching off unregisters only /sw.js, not another worker on the same origin', async () => {
  const sw = fakeServiceWorker({ existing: ['/sw.js', '/other-app/sw.js'] });
  const s = setup(sw, true);
  await s.settled();
  assert.equal(s.box.checked, true);
  s.toggle(false);
  await until(() => sw.ours() === 0 && !s.flag());
  assert.equal(sw.ours(), 0);
  assert.equal(sw.others(), 1, 'the other app keeps its worker');
  assert.equal(s.flag(), false);
});

test('a worker that ends redundant rolls the switch back and says so', async () => {
  const sw = fakeServiceWorker({ outcome: 'redundant' });
  const s = setup(sw);
  await s.settled();
  s.toggle(true);
  assert.equal(s.note.textContent, '', 'not reported as on while the worker is still installing');
  await until(() => s.note.textContent);
  assert.equal(s.box.checked, false);
  assert.equal(s.flag(), false);
  assert.equal(sw.ours(), 0);
  assert.equal(s.note.textContent, 'Could not change the offline setting.');
});

test('a failed sync on load leaves the switch off and the stored flag off', async () => {
  // Private browsing can refuse getRegistrations() with a SecurityError. Offline mode was never switched on.
  const sw = fakeServiceWorker({ listFails: true });
  const s = setup(sw);
  await s.settled();
  assert.equal(s.box.checked, false, 'the switch is not turned on by a failure');
  assert.equal(s.flag(), false, 'stored flag');
  assert.equal(sw.ours(), 0);
  assert.equal(s.note.textContent, '', 'no error under a switch the reader did not touch and that was off');
});

test('a failed sync on load while offline mode is on says so', async () => {
  const sw = fakeServiceWorker({ existing: ['/sw.js'], listFails: true });
  sw.register = async () => { throw new DOMException('Failed to register', 'SecurityError'); };
  const s = setup(sw, true);
  await until(() => s.note.textContent);
  assert.equal(s.box.checked, true);
  assert.equal(s.note.textContent, 'Could not change the offline setting.');
});

test('a switch-off that fails puts the switch back on, with the flag and the worker still on', async () => {
  const sw = fakeServiceWorker({ existing: ['/sw.js'], listFails: true });
  const s = setup(sw, true);
  await s.settled();
  assert.equal(s.box.checked, true);
  s.toggle(false);
  await until(() => s.note.textContent.startsWith('Could not'));
  assert.equal(s.box.checked, true);
  assert.equal(s.flag(), true);
  assert.equal(sw.ours(), 1);
  assert.equal(s.note.textContent, 'Could not change the offline setting.');
});

/** A container whose controller changes on `take(worker)`, a window for route changes and a session store. */
function controllerHarness(controller = null) {
  const sw = Object.assign(new EventTarget(), { controller });
  const routes = new EventTarget();
  const session = new Map();
  const reloads = [];
  let clock = 1_000_000;
  const options = {
    reload: () => reloads.push(clock),
    session: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)) },
    now: () => clock,
    routes,
  };
  const take = (worker) => {
    sw.controller = worker;
    sw.dispatchEvent(new Event('controllerchange'));
  };
  const navigate = () => routes.dispatchEvent(new Event('hashchange'));
  return { sw, options, reloads, take, navigate, session, tick: (ms) => { clock += ms; } };
}

test('a new worker taking over a page an older one controlled reloads it once, at the next route change', () => {
  const h = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  reloadOnNewWorker(h.sw, h.options);
  h.navigate();
  assert.equal(h.reloads.length, 0, 'no new worker yet');
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  assert.equal(h.reloads.length, 0, 'not while the reader is on the page (an editor draft would be lost)');
  h.navigate();
  assert.equal(h.reloads.length, 1, 'the next route change reloads');
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  h.navigate();
  assert.equal(h.reloads.length, 1, 'one reload per page');
});

test('blocked session storage, whose getter throws, neither breaks the setup nor stops the reload', () => {
  const h = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  const { session, ...options } = h.options;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try {
    assert.doesNotThrow(() => reloadOnNewWorker(h.sw, options));
    h.take({ scriptURL: `${ORIGIN}/sw.js` });
    h.navigate();
    assert.equal(h.reloads.length, 1, 'it still reloads, once');
  } finally {
    if (before) Object.defineProperty(globalThis, 'sessionStorage', before);
    else delete globalThis.sessionStorage;
  }
});

test('a reload the reader cancels (beforeunload) is tried again at a later route change', async () => {
  const h = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  reloadOnNewWorker(h.sw, h.options);
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  h.navigate();
  assert.equal(h.reloads.length, 1);
  await new Promise((r) => setTimeout(r, 0)); // the page is still here: the reader cancelled
  h.tick(60_000);
  h.navigate();
  assert.equal(h.reloads.length, 2, 'the next route change after the guard tries again');
});

test('a page without a worker is not reloaded when offline mode is switched on', () => {
  const h = controllerHarness(null);
  reloadOnNewWorker(h.sw, h.options);
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  h.navigate();
  assert.equal(h.reloads.length, 0, 'the first worker claiming the page changes no module');
  // A later new worker does replace modules the page already holds.
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  assert.equal(h.reloads.length, 0);
  h.navigate();
  assert.equal(h.reloads.length, 1);
});

test('the reload guard stops a loop across page loads, and lets a later update through', () => {
  const first = controllerHarness({});
  reloadOnNewWorker(first.sw, first.options);
  first.take({});
  first.navigate();
  assert.equal(first.reloads.length, 1);

  // The reloaded page sees another new worker at once and the reader moves on: no second reload yet.
  const again = controllerHarness({});
  again.session.set('rb:sw-reloaded', first.session.get('rb:sw-reloaded'));
  reloadOnNewWorker(again.sw, again.options);
  again.tick(2_000);
  again.take({});
  again.navigate();
  assert.equal(again.reloads.length, 0);

  // A minute later, the next route change reloads it.
  again.tick(60_000);
  again.navigate();
  assert.equal(again.reloads.length, 1);
});

test('setupOffline wires the reload: a page controlled at load reloads at the route change after a new worker', async () => {
  const sw = fakeServiceWorker({ existing: ['/sw.js'] });
  sw.controller = { scriptURL: `${ORIGIN}/sw.js` };
  const reloads = [];
  const routes = new EventTarget();
  const fakeSession = { getItem: () => null, setItem() {} };
  const standIns = {
    location: { hash: '', reload: () => reloads.push(1) },
    sessionStorage: fakeSession,
    addEventListener: routes.addEventListener.bind(routes),
  };
  // Replace the property itself: assigning would go through Node's own sessionStorage setter, which keeps the
  // stand-in in its backing store even after the descriptor is put back.
  const saved = Object.keys(standIns).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  try {
    for (const [key, value] of Object.entries(standIns)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    await setup(sw, true).settled();
    sw.controller = { scriptURL: `${ORIGIN}/sw.js` };
    sw.dispatchEvent(new Event('controllerchange'));
    assert.equal(reloads.length, 0);
    routes.dispatchEvent(new Event('hashchange'));
    assert.equal(reloads.length, 1);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
  for (const [key, descriptor] of saved) {
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), descriptor, `${key} is put back`);
  }
  if (saved.find(([key]) => key === 'sessionStorage')[1]) assert.notEqual(globalThis.sessionStorage, fakeSession, 'the real session storage is back');
});

test('a new worker waits with the reload while a kitchen timer runs: a reload would lose it', () => {
  const h = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  let running = true;
  reloadOnNewWorker(h.sw, { ...h.options, busy: () => running });
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  h.navigate();
  assert.equal(h.reloads.length, 0, 'to another recipe with the rice still on the stove');
  running = false;
  h.navigate();
  assert.equal(h.reloads.length, 1, 'the first route change after the timer ends');
});

test('setupOffline asks the kitchen timers before that reload', async () => {
  const source = await readFile(new URL('../public/ui/offline.js', import.meta.url), 'utf8');
  assert.match(source, /reloadOnNewWorker\(navigator\.serviceWorker, \{ busy: timersRunning, starting \}\)/);
});

// A page that starts imports the feature modules last. With a new worker in charge by then, they would be the new
// version's, beside the old app.js and lib/ files this page has already.
test('a new worker taking over while the page is still starting reloads it at once, but never in a loop', () => {
  const h = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  let starting = true;
  const options = { ...h.options, starting: () => starting, busy: () => true };
  reloadOnNewWorker(h.sw, options);
  h.take({ scriptURL: `${ORIGIN}/sw.js` });
  assert.equal(h.reloads.length, 1, 'no waiting for a route change, nor for a timer that is not drawn yet');

  const again = controllerHarness({ scriptURL: `${ORIGIN}/sw.js` });
  again.session.set('rb:sw-reloaded', h.session.get('rb:sw-reloaded'));
  reloadOnNewWorker(again.sw, { ...again.options, starting: () => starting });
  again.tick(2_000);
  again.take({ scriptURL: `${ORIGIN}/sw.js` });
  assert.equal(again.reloads.length, 0, 'another one within seconds');
  starting = false;
  again.tick(60_000);
  again.navigate();
  assert.equal(again.reloads.length, 1, 'it is made up for at a later route change');

  const first = controllerHarness(null);
  reloadOnNewWorker(first.sw, { ...first.options, starting: () => true });
  first.take({ scriptURL: `${ORIGIN}/sw.js` });
  assert.equal(first.reloads.length, 0, 'the first worker of a page changes no module');
});

test('the dashboard is starting until its features are in', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // What is typed in Add video, which works from the first moment, is not lost: the reload waits for the next page.
  assert.match(app, /setupOffline\(\{ starting: \(\) => !featuresIn && !\$\('#add-dialog'\)\.open \}\);/);
  assert.match(app, /await installFeatures\(\);\s*featuresIn = true;/);
  assert.equal(app.match(/featuresIn = true/g).length, 1);
});

test('a change made in another tab shows here too: switch, note, and what a failed change goes back to', async () => {
  const heard = {};
  const before = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => { heard[type] = fn; };
  try {
    const sw = fakeServiceWorker({ existing: ['/sw.js'] });
    const s = setup(sw, true);
    await until(() => s.note.textContent.startsWith('On.'));
    assert.match(s.note.textContent, /^On\./);

    stored.set('rb:offline', 'false'); // the other tab switched it off and removed the copy
    heard.storage({ key: 'rb:offline' });
    assert.equal(s.box.checked, false);
    assert.equal(s.note.textContent, '', 'no promise that recipes open without a connection');

    stored.set('rb:offline', 'true');
    heard.storage({ key: 'rb:theme' });
    assert.equal(s.box.checked, false, 'another setting changes nothing');
    heard.storage({ key: 'rb:offline' });
    assert.equal(s.box.checked, true);
    assert.match(s.note.textContent, /^On\./);
  } finally {
    globalThis.addEventListener = before;
  }
});

// Some browsers bring an unregistered worker back when it is registered again while a page it controls is still open:
// no install runs, and its caches went with the switch-off.
test('switched off and on again without a new install, the worker is asked to save everything again', async () => {
  for (const answer of [true, false]) {
    const sw = fakeServiceWorker({ existing: ['/sw.js'] });
    const asked = [];
    const { active } = [...sw.regs][0];
    active.postMessage = (message, [port]) => { asked.push(message); port.postMessage(answer); port.close(); };
    globalThis.caches = { keys: async () => ['another-app'] };
    try {
      const s = setup(sw);
      await until(() => sw.regs.size === 0); // the sync on load, with the switch off, unregisters it
      sw.regs.add({ active, installing: null, waiting: null, async unregister() { sw.regs.clear(); return true; } });
      s.toggle(true);
      await until(() => s.note.textContent);
      assert.deepEqual(asked, [{ type: 'fill' }]);
      assert.equal(s.box.checked, answer);
      assert.equal(s.flag(), answer);
      assert.match(s.note.textContent, answer ? /^On\./ : /Could not change/);
    } finally {
      delete globalThis.caches;
    }
  }
});

test('a worker that still has its copy is not asked to save it again', async () => {
  const sw = fakeServiceWorker({ existing: ['/sw.js'] });
  const asked = [];
  [...sw.regs][0].active.postMessage = (message) => asked.push(message);
  globalThis.caches = { keys: async () => ['recipe-bank-shell-v8', 'recipe-bank-data-v8'], match: async () => ({}) };
  try {
    const s = setup(sw, true);
    await s.settled();
    assert.deepEqual(asked, []);
    assert.equal(s.box.checked, true);
  } finally {
    delete globalThis.caches;
  }
});

test('a save that failed is cleared away, and an empty cache never counts as a copy', async () => {
  // The browser brings the same worker back each time, as above. Its first fill() fails on the app files and, stopped
  // half way, leaves the cache it had opened: there, but empty.
  const sw = fakeServiceWorker({ existing: ['/sw.js'] });
  const { active } = [...sw.regs][0];
  const kept = new Map(); // cache name → the paths in it
  let signal = false;
  let asked = 0;
  active.postMessage = (message, [port]) => {
    asked += 1;
    kept.set('recipe-bank-shell-v8', new Set(signal ? ['/'] : []));
    port.postMessage(signal);
    port.close();
  };
  globalThis.caches = {
    keys: async () => [...kept.keys()],
    match: async (path, { cacheName } = {}) => ([...kept].some(([name, paths]) => (!cacheName || name === cacheName) && paths.has(path)) ? {} : undefined),
    delete: async (name) => kept.delete(name),
  };
  const back = () => sw.regs.add({ active, installing: null, waiting: null, async unregister() { sw.regs.clear(); return true; } });
  try {
    const s = setup(sw);
    await until(() => sw.regs.size === 0);
    back();
    s.toggle(true);
    await until(() => s.note.textContent);
    assert.equal(asked, 1);
    assert.equal(s.box.checked, false);
    assert.deepEqual([...kept.keys()], [], 'nothing stays behind a switch that is off');

    signal = true;
    kept.set('recipe-bank-shell-v8', new Set()); // an earlier version left one
    back();
    s.toggle(true);
    await until(() => s.note.textContent.startsWith('On.'));
    assert.equal(asked, 2, 'an empty cache is not a copy');
    assert.equal(s.box.checked, true);
  } finally {
    delete globalThis.caches;
  }
});

test('only a change is announced: a page that loads with offline use on shows its note in silence', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="offline-note" aria-live="off">/);
  const heard = {};
  const before = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => { heard[type] = fn; };
  try {
    const sw = () => fakeServiceWorker({ existing: ['/sw.js'] });
    const loaded = setup(sw(), true);
    await until(() => loaded.note.textContent.startsWith('On.'));
    assert.match(loaded.note.textContent, /^On\./, 'the note is there to read');
    assert.equal(loaded.note.getAttribute('aria-live'), null, 'and index.html has it off');

    loaded.toggle(false);
    assert.equal(loaded.note.getAttribute('aria-live'), 'polite', 'the reader changed it: live before the note is written');
    await until(() => loaded.note.textContent.startsWith('Off.'));
    assert.equal(loaded.note.textContent, 'Off. The offline copy was removed.');

    const other = setup(sw(), false);
    await other.settled();
    stored.set('rb:offline', 'true');
    heard.storage({ key: 'rb:offline' });
    assert.equal(other.note.getAttribute('aria-live'), 'polite', 'another tab changed it');
    assert.match(other.note.textContent, /^On\./);
  } finally {
    globalThis.addEventListener = before;
  }
});

// ---------- offline audit, 14 Dec ----------

// A save that hits the storage limit failed with the general sentence, which gives the reader nothing to do.
test('a switch-on that fails on a device out of storage says so in plain words', async () => {
  const sw = fakeServiceWorker({ outcome: 'redundant' });
  const s = setup(sw);
  navigator.storage = { estimate: async () => ({ usage: 99_500_000, quota: 100_000_000 }) };
  try {
    await s.settled();
    s.toggle(true);
    await until(() => s.note.textContent);
    assert.equal(s.box.checked, false);
    assert.equal(s.flag(), false);
    assert.equal(s.note.textContent, 'There is not enough storage on this device for the offline copy. Free some space, then try again.');

    navigator.storage.estimate = async () => ({ usage: 1_000_000, quota: 100_000_000 });
    s.note.textContent = '';
    s.toggle(true);
    await until(() => s.note.textContent);
    assert.equal(s.note.textContent, 'Could not change the offline setting.', 'room enough: the general sentence');

    navigator.storage.estimate = async () => { throw new Error('not allowed'); };
    s.note.textContent = '';
    s.toggle(true);
    await until(() => s.note.textContent);
    assert.equal(s.note.textContent, 'Could not change the offline setting.', 'no estimate: the general sentence');
  } finally {
    delete navigator.storage;
  }
});

// ---------- review, 14 Dec (R-O5) ----------

// Low free room alone does not make a failure a storage failure: switched on with no network, the install fails on the
// network. Only a storage error, or a failure while the browser is online with little room left, gets the storage note.
test('the storage note only for a storage error, or for a failure while online with little room', async () => {
  const FULL = 'There is not enough storage on this device for the offline copy. Free some space, then try again.';
  const FAILED = 'Could not change the offline setting.';
  const tryOn = async (s) => {
    s.note.textContent = '';
    s.toggle(true);
    await until(() => s.note.textContent);
    return s.note.textContent;
  };
  const sw = fakeServiceWorker({ outcome: 'redundant' });
  const s = setup(sw);
  try {
    navigator.storage = { estimate: async () => ({ usage: 99_500_000, quota: 100_000_000 }) };
    navigator.onLine = false;
    await s.settled();
    assert.equal(await tryOn(s), FAILED, 'offline: the network was the cause');
    navigator.onLine = true;
    assert.equal(await tryOn(s), FULL, 'online with little room');

    navigator.storage.estimate = async () => ({ usage: 1_000_000, quota: 100_000_000 });
    sw.register = async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    assert.equal(await tryOn(s), FULL, 'a storage error, whatever the estimate');
    navigator.onLine = false;
    assert.equal(await tryOn(s), FULL, 'a storage error, also offline');
  } finally {
    delete navigator.storage;
    delete navigator.onLine;
  }
});

// ---------- an update that cannot be saved ----------

// With offline use on, a new version whose files do not fit on the device failed in silence: the older version went on
// for good and nobody knew why. The new worker says what stopped it (public/sw.js); the page tells the reader once.
const UPDATE_FULL = 'An update of this app could not be saved: there is not enough storage on this device. Free some space, then reload the page.';

/** A page with offline use set to `on` and a worker that can send it messages; `session` is its session storage. */
async function updatePage({ on = true, session = new Map(), blocked = false, worker = { existing: ['/sw.js'] } } = {}) {
  const sw = fakeServiceWorker(worker);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      if (blocked) throw new Error('SecurityError');
      return { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)) };
    },
  });
  const s = setup(sw, on);
  dom.get('stats').innerHTML = '<div id="update-note"></div>';
  const line = dom.get('update-note');
  line.children = [];
  line.replaceChildren = (...children) => { line.children = children; };
  const createElement = dom.document.createElement;
  dom.document.createElement = () => ({ addEventListener(type, fn) { this[type] = fn; } });
  await wait(20);
  return {
    s,
    sw,
    say: async (data) => {
      sw.dispatchEvent(Object.assign(new Event('message'), { data }));
      await wait(10);
    },
    text: () => line.children[0] ?? '',
    button: () => line.children.at(-1),
    end() {
      dom.document.createElement = createElement;
      if (before) Object.defineProperty(globalThis, 'sessionStorage', before);
      else delete globalThis.sessionStorage;
    },
  };
}

test('an update that does not fit on the device says so once per session, and can be dismissed', async () => {
  const session = new Map();
  const p = await updatePage({ session });
  try {
    await p.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(p.text(), UPDATE_FULL);
    assert.equal(p.button().textContent, 'Dismiss');
    p.button().click();
    assert.equal(p.text(), '');
    await p.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(p.text(), '', 'not again on this page');
  } finally {
    p.end();
  }
  const reloaded = await updatePage({ session });
  try {
    await reloaded.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(reloaded.text(), '', 'nor after a reload in the same session');
  } finally {
    reloaded.end();
  }
});

test('an update stopped by a weak signal stays silent, whatever the room: the browser tries it again', async () => {
  const p = await updatePage();
  try {
    navigator.storage = { estimate: async () => ({ usage: 99_500_000, quota: 100_000_000 }) };
    await p.say({ type: 'install-failed', error: 'TypeError' });
    await p.say({ type: 'something else' });
    await p.say(null);
    assert.equal(p.text(), '');
    // Some browsers report a full disk under another name: little room left then decides.
    await p.say({ type: 'install-failed', error: 'UnknownError' });
    assert.equal(p.text(), UPDATE_FULL);
  } finally {
    delete navigator.storage;
    p.end();
  }
});

test('no update note while offline use is off, and it goes when the update gets in after all', async () => {
  const off = await updatePage({ on: false });
  try {
    await off.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(off.text(), '', 'the footer note covers a switch-on');
  } finally {
    off.end();
  }
  const on = await updatePage({ blocked: true });
  try {
    await on.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(on.text(), UPDATE_FULL, 'blocked session storage does not stop it');
    on.sw.dispatchEvent(new Event('controllerchange'));
    assert.equal(on.text(), '');
  } finally {
    on.end();
  }
});

test('the update note is a status line under the header, in the flow of the page', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<\/header>[\s\S]*<div class="saved-copy" id="update-note" role="status" aria-live="polite"><\/div>\s*<main/);
});

test('the update note goes with offline use: switched off here, or in another tab', async () => {
  const p = await updatePage();
  try {
    await p.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(p.text(), UPDATE_FULL);
    p.s.toggle(false);
    await until(() => p.s.note.textContent.startsWith('Off.'));
    assert.equal(p.text(), '');
  } finally {
    p.end();
  }
  const heard = {};
  const before = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn) => { heard[type] = fn; };
  const other = await updatePage();
  try {
    await other.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(other.text(), UPDATE_FULL);
    stored.set('rb:offline', 'false');
    heard.storage({ key: 'rb:offline' });
    assert.equal(other.text(), '');
  } finally {
    globalThis.addEventListener = before;
    other.end();
  }
});

test('a save on load with no older version in charge is no failed update: only the footer says so', async () => {
  const p = await updatePage({ worker: { existing: ['/other-app/sw.js'], outcome: 'redundant' } });
  try {
    await p.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(p.text(), '');
    assert.equal(p.s.note.textContent, 'Could not change the offline setting.');
  } finally {
    p.end();
  }
});

test('offline, little room is not taken for the reason an update failed', async () => {
  const p = await updatePage();
  try {
    navigator.storage = { estimate: async () => ({ usage: 99_500_000, quota: 100_000_000 }) };
    navigator.onLine = false;
    await p.say({ type: 'install-failed', error: 'UnknownError' });
    assert.equal(p.text(), '');
    await p.say({ type: 'install-failed', error: 'QuotaExceededError' });
    assert.equal(p.text(), UPDATE_FULL, 'a storage error is one, also offline');
  } finally {
    delete navigator.storage;
    delete navigator.onLine;
    p.end();
  }
});
