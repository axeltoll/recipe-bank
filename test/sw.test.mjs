// The service worker is a classic script, so it is loaded here in a vm sandbox with a fake `self`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ORIGIN = 'https://bank.example';
const source = await readFile(join(ROOT, 'public', 'sw.js'), 'utf8');

function loadWorker(globals = {}) {
  const listeners = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  // As in a browser, but with the path as it was given, and Node's own Request takes no relative URL.
  class Request { constructor(url, init) { Object.assign(this, init, { url }); } }
  vm.runInNewContext(source, { self, URL, Response, Headers, Request, ...globals });
  return { api: self.RB_SW, listeners, self };
}

/** Run the worker's fetch handler for one request; resolves to what it responded with, or undefined. */
function dispatchFetch(listeners, method, path) {
  const event = {
    request: { method, url: path.startsWith('http') ? path : ORIGIN + path },
    responded: undefined,
    waiting: [],
    respondWith(p) { this.responded = p; },
    waitUntil(p) { this.waiting.push(p); },
  };
  listeners.fetch(event);
  return event;
}

const exists = (path) => access(path).then(() => true, () => false);
const fileFor = (urlPath) => {
  if (urlPath === '/') return join(ROOT, 'public', 'index.html');
  if (urlPath.startsWith('/lib/')) return join(ROOT, urlPath);
  return join(ROOT, 'public', urlPath);
};

test('the worker registers install, activate and fetch handlers', () => {
  const { listeners, api } = loadWorker();
  assert.deepEqual(Object.keys(listeners).sort(), ['activate', 'fetch', 'install', 'message']);
  assert.match(api.VERSION, /^v\d+$/);
});

test('policy: the shell is cached, recipes and the queue are network-first, everything else is left alone', () => {
  const { api } = loadWorker();
  const p = (method, url) => api.policy(method, url.startsWith('http') ? url : ORIGIN + url, ORIGIN);
  assert.equal(p('GET', '/api/recipes'), 'recipes');
  assert.equal(p('GET', '/api/recipes.json'), 'recipes');
  assert.equal(p('GET', '/api/queue'), 'queue');
  assert.equal(p('GET', '/api/queue.json?x=1'), 'queue');
  assert.equal(p('GET', '/api/queue/abc'), 'network');
  assert.equal(p('GET', '/'), 'shell');
  assert.equal(p('GET', '/styles.css'), 'shell');
  assert.equal(p('GET', '/lib/video.mjs'), 'shell');
  assert.equal(p('GET', '/app.js?v=2'), 'shell', 'the query string does not matter');
  // Same-origin paths outside SHELL are not cache first: only the precached shell is.
  assert.equal(p('GET', '/not-in-the-shell.js'), 'network');
  assert.equal(p('GET', '/features/unknown-feature.js'), 'network');
  assert.equal(p('GET', '/recipes/gochujang-chicken-thighs.json'), 'network');
  assert.equal(p('GET', '/api/whatever'), 'network');
  assert.equal(p('POST', '/api/queue'), 'network');
  assert.equal(p('DELETE', '/api/queue/abc'), 'network');
  assert.equal(p('GET', 'https://i.ytimg.com/vi/mhNQ8y5ud0A/hqdefault.jpg'), 'network');
  assert.equal(p('GET', 'https://www.youtube-nocookie.com/embed/mhNQ8y5ud0A'), 'network');
  assert.equal(api.policy('GET', 'not a url', ORIGIN), 'network');
});

test('every precached shell file exists, so install cannot fail on a 404', async () => {
  const { api } = loadWorker();
  const shell = [...api.SHELL];
  assert.ok(shell.includes('/'));
  assert.equal(new Set(shell).size, shell.length, 'no duplicates');
  for (const path of shell) assert.ok(await exists(fileFor(path)), `${path} is missing`);
});

test('every module the dashboard imports statically is precached', async () => {
  const { api } = loadWorker();
  const shell = new Set(api.SHELL);
  const seen = new Set();
  const todo = ['/app.js'];
  while (todo.length) {
    const urlPath = todo.pop();
    if (seen.has(urlPath)) continue;
    seen.add(urlPath);
    assert.ok(shell.has(urlPath), `${urlPath} is imported but not in SHELL`);
    const text = (await readFile(fileFor(urlPath), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
    for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      todo.push(spec.startsWith('/') ? spec : join(dirname(urlPath), spec));
    }
  }
  assert.ok(seen.size > 10, 'the crawl found the ui and lib modules');
});

test('every feature module, everything it imports and every stylesheet it adds is precached', async () => {
  const { api } = loadWorker();
  const shell = new Set(api.SHELL);
  const index = await readFile(fileFor('/features/index.js'), 'utf8');
  const loaders = [...index.replace(/^\s*\/\/.*$/gm, '').matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)]
    .map((m) => join('/features', m[1]));
  assert.ok(loaders.length >= 6, 'features/index.js lists the features');
  const seen = new Set();
  const todo = ['/features/index.js', ...loaders];
  while (todo.length) {
    const urlPath = todo.pop();
    if (seen.has(urlPath)) continue;
    seen.add(urlPath);
    assert.ok(shell.has(urlPath), `${urlPath} is loaded by a feature but not in SHELL`);
    if (urlPath.endsWith('.css')) continue;
    // Strip block and line comments: examples in comments are not imports.
    const text = (await readFile(fileFor(urlPath), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      todo.push(m[1].startsWith('/') ? m[1] : join(dirname(urlPath), m[1]));
    }
    for (const m of text.matchAll(/new URL\(\s*['"](\.\/[^'"]+\.css)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      todo.push(join(dirname(urlPath), m[1]));
    }
  }
  assert.ok([...seen].some((p) => p.endsWith('.css')), 'the crawl found the feature stylesheets');
});

test('writes and other origins never go through the worker', () => {
  const { listeners } = loadWorker();
  assert.equal(dispatchFetch(listeners, 'POST', '/api/queue').responded, undefined);
  assert.equal(dispatchFetch(listeners, 'DELETE', '/api/queue/abc').responded, undefined);
  assert.equal(dispatchFetch(listeners, 'GET', 'https://i.ytimg.com/vi/x/hqdefault.jpg').responded, undefined);
});

test('cache first: a cached file is served at once and refreshed in the background', async () => {
  const puts = [];
  const fresh = { ok: true, clone() { return 'FRESH-COPY'; } };
  const { listeners } = loadWorker({
    // The server still ships this version of the worker (see the audit tests at the end).
    fetch: async (req) => (req === '/sw.js' ? new Response(source) : fresh),
    caches: { has: async () => true, open: async (name) => ({ match: async () => 'CACHED', put: async (req, res) => { puts.push([name, res]); } }) },
  });
  const event = dispatchFetch(listeners, 'GET', '/styles.css');
  assert.equal(await event.responded, 'CACHED');
  assert.equal(event.waiting.length, 1);
  await event.waiting[0];
  assert.equal(puts.length, 1);
  assert.match(puts[0][0], /^recipe-bank-shell-/);
  assert.equal(puts[0][1], 'FRESH-COPY');
});

test('network first: the recipes answer is returned and stored in the data cache', async () => {
  const puts = [];
  const fresh = { ok: true, clone() { return 'FRESH-COPY'; } };
  const { listeners } = loadWorker({
    fetch: async () => fresh,
    caches: { has: async () => true, open: async (name) => ({ match: async () => undefined, put: async (req, res) => { puts.push([name, res]); } }) },
  });
  const event = dispatchFetch(listeners, 'GET', '/api/recipes');
  assert.equal(await event.responded, fresh);
  assert.equal(puts.length, 1);
  assert.match(puts[0][0], /^recipe-bank-data-/);
});

test('cache first: a failed refresh does not break a cached answer, and an error response is not stored', async () => {
  const puts = [];
  const cache = { match: async () => 'CACHED', put: async (...args) => { puts.push(args); } };
  const offline = loadWorker({ fetch: async () => { throw new Error('offline'); }, caches: { has: async () => true, open: async () => cache } });
  const a = dispatchFetch(offline.listeners, 'GET', '/app.js');
  assert.equal(await a.responded, 'CACHED');
  await assert.doesNotReject(a.waiting[0]);

  const failing = loadWorker({ fetch: async () => ({ ok: false, clone() { return this; } }), caches: { has: async () => true, open: async () => cache } });
  const b = dispatchFetch(failing.listeners, 'GET', '/app.js');
  assert.equal(await b.responded, 'CACHED');
  await b.waiting[0];
  assert.equal(puts.length, 0);
});

test('the queue is network first, and offline with nothing cached it is an empty queue rather than an error', async () => {
  const online = loadWorker({
    fetch: async () => ({ ok: true, clone() { return this; }, tag: 'LIVE' }),
    caches: { has: async () => true, open: async () => ({ match: async () => 'STALE', put: async () => {} }) },
  });
  assert.equal((await dispatchFetch(online.listeners, 'GET', '/api/queue').responded).tag, 'LIVE');

  const stale = loadWorker({
    fetch: async () => { throw new Error('offline'); },
    caches: { has: async () => true, open: async () => ({ match: async () => 'STALE', put: async () => {} }) },
  });
  assert.equal(await dispatchFetch(stale.listeners, 'GET', '/api/queue').responded, 'STALE');

  const empty = loadWorker({
    fetch: async () => { throw new Error('offline'); },
    caches: { has: async () => true, open: async () => ({ match: async () => undefined, put: async () => {} }) },
  });
  const res = await dispatchFetch(empty.listeners, 'GET', '/api/queue.json').responded;
  assert.deepEqual(await res.json(), { queue: [] });
});

test('the manifest is valid and its icons exist', async () => {
  const manifest = JSON.parse(await readFile(join(ROOT, 'public', 'manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length > 0);
  for (const icon of manifest.icons) assert.ok(await exists(fileFor(icon.src)), icon.src);
});

test('recipes are network first: a save or an import shows at once, offline falls back to the cache or an empty list', async () => {
  const online = loadWorker({
    fetch: async () => ({ ok: true, clone() { return this; }, tag: 'LIVE' }),
    caches: { has: async () => true, open: async () => ({ match: async () => 'STALE', put: async () => {} }) },
  });
  assert.equal((await dispatchFetch(online.listeners, 'GET', '/api/recipes').responded).tag, 'LIVE');

  const stale = loadWorker({
    fetch: async () => { throw new Error('offline'); },
    caches: { has: async () => true, open: async () => ({ match: async () => 'STALE', put: async () => {} }) },
  });
  assert.equal(await dispatchFetch(stale.listeners, 'GET', '/api/recipes.json').responded, 'STALE');

  const empty = loadWorker({
    fetch: async () => { throw new Error('offline'); },
    caches: { has: async () => true, open: async () => ({ match: async () => undefined, put: async () => {} }) },
  });
  const res = await dispatchFetch(empty.listeners, 'GET', '/api/recipes').responded;
  assert.deepEqual(await res.json(), { recipes: [], invalid: [] });
});

test('network first: a cache that refuses to store the answer does not hide it', async () => {
  for (const path of ['/api/recipes', '/api/queue']) {
    const { listeners } = loadWorker({
      fetch: async () => ({ ok: true, clone() { return this; }, tag: 'LIVE' }),
      caches: { has: async () => true, open: async () => ({ match: async () => 'STALE', put: async () => { throw new Error('QuotaExceededError'); } }) },
    });
    assert.equal((await dispatchFetch(listeners, 'GET', path).responded).tag, 'LIVE', path);
  }
});

/**
 * A small CacheStorage that fetches with `fetchFn`; each plain answer it gives says which cache it came from. A real
 * Response is given back as a clone, as a browser does.
 */
function fakeCacheStorage(fetchFn) {
  const store = new Map();
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
  const answer = (hit, name) => (hit instanceof Response ? hit.clone() : hit && { ...hit, from: name });
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    return {
      match: async (req) => answer(entries.get(keyOf(req)), name),
      put: async (req, res) => { entries.set(keyOf(req), res); },
      addAll: async (paths) => {
        for (const path of paths) entries.set(keyOf(path), await fetchFn(path));
      },
    };
  };
  return {
    store,
    caches: {
      open,
      keys: async () => [...store.keys()],
      has: async (name) => store.has(name),
      delete: async (name) => store.delete(name),
      match: async (req) => {
        for (const [name, entries] of store) if (entries.has(keyOf(req))) return answer(entries.get(keyOf(req)), name);
        return undefined;
      },
    },
  };
}

test('upgrading from a v4 cache: once the new worker is active, no request is answered from the v4 shell', async () => {
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    return { ok: true, body: `new ${path}`, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { store, caches } = fakeCacheStorage(network);
  const { api, listeners } = loadWorker({ fetch: network, caches });
  // The caches an older worker left behind, with an old copy of every shell file.
  for (const name of ['recipe-bank-shell-v4', 'recipe-bank-data-v4']) store.set(name, new Map());
  for (const path of api.SHELL) store.get('recipe-bank-shell-v4').set(path, { ok: true, body: `v4 ${path}`, clone() { return this; } });

  const run = async (type) => {
    const waits = [];
    listeners[type]({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  await run('install');
  await run('activate');

  assert.deepEqual([...store.keys()].filter((n) => n.endsWith('-v4')), [], 'activate deletes the v4 caches');
  for (const path of api.SHELL) {
    const res = await dispatchFetch(listeners, 'GET', path).responded;
    assert.notEqual(res.from, 'recipe-bank-shell-v4', `${path} came from the v4 cache`);
    assert.equal(res.body, `new ${path}`, `${path} is the copy install fetched`);
  }
});

/** Run one of the worker's lifecycle handlers to the end. */
async function lifecycle(listeners, type) {
  const waits = [];
  listeners[type]({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}

// A worker older than the stamp saved its copies without x-rb-saved. Kept as they were, the page would take them for
// live answers: the copy is stamped with its own date header, or 'unknown' (the line then says "Saved copy.").
test('an update whose signal drops after the app files keeps the recipes the older worker had saved, as a saved copy', async () => {
  const SAVED = { '/api/recipes.json': 'saved recipes', '/api/queue.json': 'saved queue' };
  const DATE = { '/api/recipes.json': 'Wed, 09 Dec 2026 10:00:00 GMT' };
  const STAMPED = { '/api/recipes.json': '2026-12-09T10:00:00.000Z', '/api/queue.json': 'unknown' };
  for (const dataAnswer of ['no signal', 'server error']) {
    let offline = false;
    const network = async (req) => {
      const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
      if (offline || (path.startsWith('/api/') && dataAnswer === 'no signal')) throw new TypeError('Failed to fetch');
      const ok = !path.startsWith('/api/');
      return { ok, body: `new ${path}`, headers: { get: () => 'application/json' }, clone() { return this; } };
    };
    const { store, caches } = fakeCacheStorage(network);
    const { listeners } = loadWorker({ fetch: network, caches });
    store.set('recipe-bank-data-v4', new Map(Object.entries(SAVED).map(([path, body]) => [path,
      new Response(body, { headers: { 'content-type': 'application/json', ...(DATE[path] && { date: DATE[path] }) } })])));

    await lifecycle(listeners, 'install');
    await lifecycle(listeners, 'activate');
    offline = true;
    assert.ok(!store.has('recipe-bank-data-v4'), 'the old cache is still cleaned up');
    for (const [path, body] of Object.entries(SAVED)) {
      const res = await dispatchFetch(listeners, 'GET', path).responded;
      assert.equal(await res.text(), body, `${path}, ${dataAnswer}`);
      assert.equal(res.headers.get('x-rb-saved'), STAMPED[path], `${path}, ${dataAnswer}: a saved copy`);
      assert.equal(res.headers.get('content-type'), 'application/json', 'the other headers stay');
    }
  }
});

// A copy that already has a stamp keeps it: its own date header (here a later one) must not replace the time it was
// saved, and a stamp must never fall back to 'unknown'.
test('an update keeps the stamp of a copy that already has one', async () => {
  const SAVED_AT = '2026-12-08T08:00:00.000Z';
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path.startsWith('/api/')) throw new TypeError('Failed to fetch');
    return { ok: true, body: `new ${path}`, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { store, caches } = fakeCacheStorage(network);
  const { listeners } = loadWorker({ fetch: network, caches });
  store.set('recipe-bank-data-v4', new Map([['/api/recipes.json', new Response('saved recipes', { headers: {
    'content-type': 'application/json', date: 'Thu, 10 Dec 2026 12:00:00 GMT', 'x-rb-saved': SAVED_AT,
  } })]]));

  await lifecycle(listeners, 'install');
  await lifecycle(listeners, 'activate');
  const res = await dispatchFetch(listeners, 'GET', '/api/recipes.json').responded;
  assert.equal(await res.text(), 'saved recipes');
  assert.equal(res.headers.get('x-rb-saved'), SAVED_AT, 'the stamp it was saved with, not its date header');
});

test('after the offline switch is off, a page the old worker still controls saves nothing again', async () => {
  const network = async () => ({ ok: true, body: 'live', headers: { get: () => 'application/json' }, clone() { return this; } });
  const { store, caches } = fakeCacheStorage(network);
  const { listeners } = loadWorker({ fetch: network, caches });
  await lifecycle(listeners, 'install');
  assert.ok(store.size > 0);
  store.clear(); // ui/offline.js deletes the caches; the worker stays in charge of open pages until they close
  for (const path of ['/api/recipes', '/api/queue', '/features/packs-feature.js', '/lib/pack.mjs']) {
    const event = dispatchFetch(listeners, 'GET', path);
    assert.equal((await event.responded).body, 'live', 'the page still gets its answer');
    await Promise.all(event.waiting);
  }
  assert.deepEqual([...store.keys()], []);
});

test('a page can ask a worker whose caches are gone to save everything again, and hears how it went', async () => {
  let signal = true;
  const network = async (req) => {
    if (!signal) throw new TypeError('Failed to fetch');
    return { ok: true, body: `live ${req}`, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { store, caches } = fakeCacheStorage(network);
  const { api, listeners } = loadWorker({ fetch: network, caches });
  const ask = async (data) => {
    const answers = [];
    const waits = [];
    listeners.message({ data, ports: [{ postMessage: (v) => answers.push(v) }], waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return answers;
  };
  assert.deepEqual(await ask({ type: 'fill' }), [true]);
  assert.equal(store.get(`recipe-bank-shell-${api.VERSION}`).size, api.SHELL.length);
  assert.ok(store.get(`recipe-bank-data-${api.VERSION}`).has('/api/recipes'));
  signal = false;
  store.clear();
  assert.deepEqual(await ask({ type: 'fill' }), [false]);
  assert.deepEqual(await ask('something else'), []);
});

test('a save that fails leaves nothing behind, so a switch that is off stays off and the next save is a whole one', async () => {
  let broken = '/ui/cook.js';
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === broken) throw new TypeError('Failed to fetch');
    return { ok: true, body: `new ${path}`, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { store, caches } = fakeCacheStorage(network);
  const { api, listeners } = loadWorker({ fetch: network, caches });
  const fill = () => new Promise((done) => {
    listeners.message({ data: { type: 'fill' }, ports: [{ postMessage: done }], waitUntil() {} });
  });
  assert.equal(await fill(), false);
  assert.deepEqual([...store.keys()], [], 'no empty or half-filled cache');
  const event = dispatchFetch(listeners, 'GET', '/');
  await event.responded;
  await Promise.all(event.waiting);
  assert.deepEqual([...store.keys()], [], 'what the page loads afterwards is not saved');
  await assert.rejects(lifecycle(listeners, 'install'));
  assert.deepEqual([...store.keys()], [], 'the same for a first install');

  broken = null;
  assert.equal(await fill(), true);
  const shell = [...store.keys()].find((name) => name.includes('-shell-'));
  assert.equal(store.get(shell).size, api.SHELL.length);

  broken = '/ui/cook.js';
  await assert.rejects(lifecycle(listeners, 'install'));
  assert.equal(store.get(shell)?.size, api.SHELL.length, 'a copy that was there before is kept');
});

test('a slow save the page has given up on saves nothing when it ends at last', async () => {
  let go;
  const started = new Promise((resolve) => { go = resolve; });
  const network = async (req) => {
    await started;
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    return { ok: true, body: `new ${path}`, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { store, caches } = fakeCacheStorage(network);
  const { listeners } = loadWorker({ fetch: network, caches });
  const answer = new Promise((done) => {
    listeners.message({ data: { type: 'fill' }, ports: [{ postMessage: done }], waitUntil() {} });
  });
  while (!store.size) await new Promise((resolve) => setImmediate(resolve));
  store.clear(); // ui/offline.js goes back to off and removes the copies
  go();
  assert.equal(await answer, false);
  assert.deepEqual([...store.keys()], []);
});

/** A cache that keeps what is put in it, answers as real Responses and remembers each put. */
function recordingCache() {
  const entries = new Map();
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
  const cache = {
    entries,
    match: async (req) => entries.get(keyOf(req))?.clone(),
    put: async (req, res) => { entries.set(keyOf(req), res); },
    addAll: async () => {},
  };
  return { cache, caches: { has: async () => true, open: async () => cache, keys: async () => [], match: cache.match } };
}
const live = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test('stored answers carry x-rb-saved with the time they were stored; the live answer does not', async () => {
  for (const path of ['/api/recipes', '/api/queue.json']) {
    const { cache, caches } = recordingCache();
    const { listeners } = loadWorker({ fetch: async () => live({ n: 1 }), caches });
    const before = Date.now();
    const answer = await dispatchFetch(listeners, 'GET', path).responded;
    assert.equal(answer.headers.get('x-rb-saved'), null, `${path}: the live answer is not a saved copy`);
    assert.deepEqual(await answer.json(), { n: 1 });
    const stored = cache.entries.get(path);
    assert.ok(stored, 'stored');
    const stamp = stored.headers.get('x-rb-saved');
    assert.ok(Date.parse(stamp) >= before - 1000 && Date.parse(stamp) <= Date.now() + 1000, `${path}: stamp ${stamp}`);
    assert.equal(stored.headers.get('content-type'), 'application/json', 'the other headers stay');
    assert.deepEqual(await stored.json(), { n: 1 });
  }
});

test('with no signal the answer is the stored copy, which carries the stamp', async () => {
  const { cache, caches } = recordingCache();
  let signal = true;
  const { listeners } = loadWorker({ fetch: async () => { if (!signal) throw new TypeError('offline'); return live({ n: 2 }); }, caches });
  await dispatchFetch(listeners, 'GET', '/api/recipes').responded;
  signal = false;
  const answer = await dispatchFetch(listeners, 'GET', '/api/recipes').responded;
  assert.ok(Date.parse(answer.headers.get('x-rb-saved')), 'a saved copy is labelled');
  assert.deepEqual(await answer.json(), { n: 2 });
  // Nothing stored and nothing answered by the network: the empty list is not a saved copy.
  const none = loadWorker({ fetch: async () => { throw new TypeError('offline'); }, caches: { has: async () => true, open: async () => ({ match: async () => undefined, put: async () => {} }) } });
  assert.equal((await dispatchFetch(none.listeners, 'GET', '/api/recipes').responded).headers.get('x-rb-saved'), null);
});

test('with the caches gone and no signal, the empty stand-in is marked as such and carries no stamp', async () => {
  for (const [path, body] of [['/api/recipes', { recipes: [], invalid: [] }], ['/api/queue.json', { queue: [] }]]) {
    // ui/offline.js deleted the caches (offline use switched off) while a page the worker controls was loading.
    const { listeners } = loadWorker({ fetch: async () => { throw new TypeError('offline'); }, caches: { has: async () => false } });
    const res = await dispatchFetch(listeners, 'GET', path).responded;
    assert.equal(res.headers.get('x-rb-fallback'), '1', `${path} says it is the stand-in`);
    assert.equal(res.headers.get('x-rb-saved'), null, `${path} is not a saved copy`);
    assert.deepEqual(await res.json(), body);
  }
});

test('install stores the data stamped too', async () => {
  const stores = new Map();
  const make = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return { match: async (r) => entries.get(new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname), put: async (r, res) => { entries.set(new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname, res); }, addAll: async () => {} };
  };
  const caches = { has: async () => true, open: async (n) => make(n), match: async () => undefined, keys: async () => [] };
  const { listeners } = loadWorker({ fetch: async () => live({ n: 3 }), caches });
  await lifecycle(listeners, 'install');
  const data = [...stores].find(([n]) => n.includes('-data-'))[1];
  assert.ok(Date.parse(data.get('/api/recipes').headers.get('x-rb-saved')));
});

test('the worker is v25 or later and caches the saved-copy files and the maskable icon', () => {
  const { api } = loadWorker();
  // v25 brought the maskable icon into the shell; later merges bump it further, so this asks for v25 or later.
  assert.ok(Number(api.VERSION.slice(1)) >= 25, `the worker is v25 or later, not ${api.VERSION}`);
  assert.ok(api.SHELL.includes('/lib/saved-copy.mjs') && api.SHELL.includes('/ui/saved.js'));
  assert.ok(api.SHELL.includes('/icon-maskable.svg'));
});

// The module crawls start at app.js and features/index.js. The page itself also loads what index.html links to, and
// the browser reads the manifest's icons: /icon-maskable.svg was missing from SHELL that way.
test('every same-origin file index.html links to, and every manifest icon, is precached', async () => {
  const { api } = loadWorker();
  const shell = new Set(api.SHELL);
  const html = (await readFile(fileFor('/'), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
  const linked = [...html.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  const local = linked.filter((href) => href.startsWith('/') && !href.startsWith('//'));
  assert.ok(local.includes('/styles.css') && local.includes('/manifest.json') && local.includes('/app.js'), 'the crawl found the links');
  const manifest = JSON.parse(await readFile(fileFor('/manifest.json'), 'utf8'));
  const icons = manifest.icons.map((icon) => new URL(icon.src, `${ORIGIN}/manifest.json`).pathname);
  assert.ok(icons.length > 0);
  for (const path of [...local, ...icons]) assert.ok(shell.has(path), `${path} is loaded by the page but not in SHELL`);
});

// ---------- offline audit, 14 Dec ----------

/** A server that answers /sw.js with `worker` (its copy of this file) and every other path with `<body> <path>`. */
function deployed(worker, body = 'FRESH') {
  return async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === '/sw.js') return new Response(worker, { headers: { 'content-type': 'text/javascript' } });
    return new Response(`${body} ${path}`, { headers: { 'content-type': 'text/javascript' } });
  };
}

// A release that bumps VERSION changes a module's exports. The older worker serves its copy and refreshes each file
// in the background: refreshed one by one, a weak signal would leave a new app.js beside an old module it imports, and
// that copy stays in charge when the new worker's install fails. The page would then not start at all offline.
test('an older worker does not refresh its copy from a server that ships a newer version', async () => {
  const puts = [];
  const caches = {
    has: async () => true,
    open: async () => ({ match: async () => new Response('CACHED'), put: async (req) => { puts.push(req); } }),
  };
  const newer = source.replace(/const VERSION = '[^']+'/, "const VERSION = 'v999'");
  assert.notEqual(newer, source);
  const old = loadWorker({ fetch: deployed(newer), caches });
  for (const path of ['/', '/app.js', '/lib/saved-copy.mjs']) {
    const event = dispatchFetch(old.listeners, 'GET', path);
    assert.equal(await (await event.responded).text(), 'CACHED', `${path} comes from the copy`);
    await Promise.all(event.waiting);
  }
  assert.deepEqual(puts, [], 'nothing from the newer release lands in the older copy');

  const same = loadWorker({ fetch: deployed(source), caches });
  const event = dispatchFetch(same.listeners, 'GET', '/app.js');
  await event.responded;
  await Promise.all(event.waiting);
  assert.equal(puts.length, 1, 'a release with the same version is refreshed as before');
});

/** A Cache in the order the spec keeps: put removes the entry for the same URL and appends; match takes the first fit. */
function orderedCache() {
  const entries = [];
  const urlOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN);
  const fits = (a, b, ignoreSearch) => (ignoreSearch ? a.origin + a.pathname === b.origin + b.pathname : a.href === b.href);
  const cache = {
    entries,
    match: async (req, { ignoreSearch = false } = {}) => entries.find(([u]) => fits(u, urlOf(req), ignoreSearch))?.[1].clone(),
    put: async (req, res) => {
      const u = urlOf(req);
      const i = entries.findIndex(([v]) => v.href === u.href);
      if (i >= 0) entries.splice(i, 1);
      entries.push([u, res]);
    },
  };
  return { cache, caches: { has: async () => true, open: async () => cache, keys: async () => [], match: cache.match } };
}

// Matching ignores the query string. Stored under its full URL, a shared link such as `/?fbclid=1` became a second
// entry for `/`; once `/` was refreshed it moved behind that one, and the older copy was the one served from then on.
test('a request with a query string refreshes the plain path, so an older copy cannot shadow it', async () => {
  const shell = orderedCache();
  await shell.cache.put('/', new Response('install'));
  let visits = 0;
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === '/sw.js') return new Response(source);
    visits += 1;
    return new Response(`visit ${visits}`);
  };
  const page = loadWorker({ fetch: network, caches: shell.caches });
  const open = async (path) => {
    const event = dispatchFetch(page.listeners, 'GET', path);
    const text = await (await event.responded).text();
    await Promise.all(event.waiting);
    return text;
  };
  await open('/?fbclid=1'); // served from the copy, refreshed with visit 1
  await open('/'); // refreshed with visit 2
  assert.equal(await open('/'), 'visit 2', 'the newest copy of / is served');
  assert.deepEqual(shell.cache.entries.map(([u]) => u.pathname + u.search), ['/'], 'one entry per path');

  const data = orderedCache();
  let body = 'older';
  let signal = true;
  const api = loadWorker({
    fetch: async () => { if (!signal) throw new TypeError('offline'); return live({ body }); },
    caches: data.caches,
  });
  await dispatchFetch(api.listeners, 'GET', '/api/recipes?x=1').responded;
  body = 'newer';
  await dispatchFetch(api.listeners, 'GET', '/api/recipes').responded;
  signal = false;
  const res = await dispatchFetch(api.listeners, 'GET', '/api/recipes').responded;
  assert.deepEqual(await res.json(), { body: 'newer' }, 'offline, the newest stored answer is given');
});

// networkFirst already keeps an answer its cache refuses. cacheFirst did not: with no copy of the file, a refused put
// (storage full) turned the network's answer into a failed request.
test('cache first: a file missing from the copy still reaches the page when the cache will not store it', async () => {
  const { listeners } = loadWorker({
    fetch: deployed(source),
    caches: {
      has: async () => true,
      open: async () => ({ match: async () => undefined, put: async () => { throw new DOMException('full', 'QuotaExceededError'); } }),
    },
  });
  const res = await dispatchFetch(listeners, 'GET', '/features/packs.css').responded;
  assert.equal(await res.text(), 'FRESH /features/packs.css');
});

// ---------- review, 14 Dec (R-O1, R-O3) ----------

// A verdict on the server's version may only stand for a file whose answer was there before that check began. Reused
// for a fixed time, a release that went live in between was stored in the older copy. Files one page load fetches
// together still share one check.
test('a version check is reused only for files that arrived before it began', async () => {
  let worker = source;
  let checks = 0;
  let gate = null;
  const started = [];
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === '/sw.js') { checks += 1; return new Response(worker); }
    started.push(path);
    await gate;
    return new Response(`FRESH ${path}`);
  };
  const puts = [];
  const caches = {
    has: async () => true,
    open: async () => ({ match: async () => new Response('CACHED'), put: async (req) => { puts.push(new URL(req).pathname); } }),
  };
  const { listeners } = loadWorker({ fetch: network, caches });
  const open = async (path) => {
    const event = dispatchFetch(listeners, 'GET', path);
    await event.responded;
    await Promise.all(event.waiting);
  };

  await open('/app.js');
  assert.deepEqual(puts, ['/app.js']);
  worker = source.replace(/const VERSION = '[^']+'/, "const VERSION = 'v999'"); // a release goes live
  await open('/ui/core.js');
  assert.deepEqual(puts, ['/app.js'], 'the file fetched after the release is not stored in the older copy');
  assert.equal(checks, 2, 'it was checked again');

  worker = source;
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  const batch = [dispatchFetch(listeners, 'GET', '/lib/video.mjs'), dispatchFetch(listeners, 'GET', '/lib/nav.mjs')];
  while (started.length < 4) await new Promise((resolve) => setImmediate(resolve));
  release();
  for (const event of batch) { await event.responded; await Promise.all(event.waiting); }
  assert.deepEqual(puts.slice(1).sort(), ['/lib/nav.mjs', '/lib/video.mjs']);
  assert.equal(checks, 3, 'files fetched together share one check');
});

// Two files asked for together, one of them slow: the check started by the quick one says nothing about the slow one.
test('a file that was asked for before a release and arrives after it is not stored in the older copy', async () => {
  let worker = source;
  let checks = 0;
  const gates = {};
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === '/sw.js') { checks += 1; return new Response(worker); }
    await new Promise((resolve) => { gates[path] = resolve; });
    return new Response(`FRESH ${path}`);
  };
  const puts = [];
  const caches = {
    has: async () => true,
    open: async () => ({ match: async () => new Response('CACHED'), put: async (req) => { puts.push(new URL(req).pathname); } }),
  };
  const { listeners } = loadWorker({ fetch: network, caches });
  const quick = dispatchFetch(listeners, 'GET', '/app.js');
  const slow = dispatchFetch(listeners, 'GET', '/lib/saved-copy.mjs');
  while (Object.keys(gates).length < 2) await new Promise((resolve) => setImmediate(resolve));
  gates['/app.js']();
  await Promise.all(quick.waiting);
  assert.deepEqual(puts, ['/app.js']);
  worker = source.replace(/const VERSION = '[^']+'/, "const VERSION = 'v999'"); // a release goes live
  gates['/lib/saved-copy.mjs']();
  await Promise.all(slow.waiting);
  assert.equal(checks, 2, 'the slow file is checked again');
  assert.deepEqual(puts, ['/app.js'], 'no mix of two versions');
});

// The page compares the stamp with the time it asked, and with the time a video was added: what the server says it
// says about the moment of the question, not about the moment its answer is stored.
test('a stored answer is stamped with the time it was asked for', async () => {
  const cache = orderedCache();
  let asked;
  const { listeners } = loadWorker({
    fetch: async () => { asked = Date.now(); await new Promise((resolve) => setTimeout(resolve, 40)); return live({ queue: [] }); },
    caches: cache.caches,
  });
  await dispatchFetch(listeners, 'GET', '/api/queue').responded;
  const stamp = Date.parse(cache.cache.entries[0][1].headers.get('x-rb-saved'));
  assert.ok(stamp <= asked, `stamped ${stamp - asked} ms after it was asked`);
});

// A file missing from the copy is the page's answer. It must not wait for the version check, which has no time limit.
test('a file missing from the copy reaches the page at once, even while the version check hangs', async () => {
  const network = async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
    if (path === '/sw.js') return new Promise(() => {}); // the signal holds this one forever
    return new Response(`FRESH ${path}`);
  };
  const { listeners } = loadWorker({
    fetch: network,
    caches: { has: async () => true, open: async () => ({ match: async () => undefined, put: async () => {} }) },
  });
  const event = dispatchFetch(listeners, 'GET', '/features/today.css');
  const answer = await Promise.race([event.responded, new Promise((resolve) => setTimeout(resolve, 500, 'still waiting'))]);
  assert.notEqual(answer, 'still waiting');
  assert.equal(await answer.text(), 'FRESH /features/today.css');
  assert.equal(event.waiting.length, 1, 'the check and the store go on in waitUntil');
});

// A failed install only ends `redundant` on the page, without its reason: the worker says what stopped it.
test('a worker that cannot save the app tells the open pages why, and still fails', async () => {
  for (const [error, name] of [[new DOMException('full', 'QuotaExceededError'), 'QuotaExceededError'], [new TypeError('Failed to fetch'), 'TypeError']]) {
    const network = async () => { throw error; };
    const { caches } = fakeCacheStorage(network);
    const { self, listeners } = loadWorker({ fetch: network, caches });
    const heard = [];
    const asked = [];
    self.clients.matchAll = async (options) => { asked.push(options); return [{ postMessage: (m) => heard.push(m) }]; };
    await assert.rejects(lifecycle(listeners, 'install'));
    assert.deepEqual(JSON.parse(JSON.stringify(heard)), [{ type: 'install-failed', error: name }]);
    assert.equal(asked[0].includeUncontrolled, true, 'an installing worker controls no page yet');
  }
});

test('the app files are saved as the server has them now, past an older copy in the browser\'s HTTP cache', async () => {
  const asked = [];
  const network = async (req) => {
    if (typeof req !== 'string') asked.push(req);
    return { ok: true, headers: { get: () => 'application/json' }, clone() { return this; } };
  };
  const { caches } = fakeCacheStorage(network);
  const { api, listeners } = loadWorker({ fetch: network, caches });
  await lifecycle(listeners, 'install');
  assert.deepEqual(asked.map((r) => r.url), [...api.SHELL]);
  assert.ok(asked.every((r) => r.cache === 'no-cache'), 'every file is checked with the server');
});

// The page that is open has the older version's modules and imports the features last. Pages of older versions do not
// reload while they start, so the new worker lets them finish first.
test('an update takes over only when a page that was starting is done; a first install at once', async () => {
  for (const [active, took, want] of [[{}, 1_000, 9_000], [{}, 30_000, 0], [{}, -3_600_000, 10_000], [null, 1_000, null]]) {
    let clock = 1_000_000;
    const events = [];
    const network = async () => ({ ok: true, headers: { get: () => 'application/json' }, clone() { return this; } });
    const { caches } = fakeCacheStorage(network);
    const open = caches.open;
    let opened = false;
    caches.open = async (name) => { if (!opened) { opened = true; clock += took; } return open(name); };
    const { self, listeners } = loadWorker({
      fetch: network, caches, Date: class extends Date { static now() { return clock; } },
      setTimeout: (fn, ms) => { events.push(ms); fn(); },
    });
    self.registration = { active };
    self.skipWaiting = async () => { events.push('takes over'); };
    await lifecycle(listeners, 'install');
    assert.deepEqual(events, want === null ? ['takes over'] : [want, 'takes over'], `${took} ms`);
  }
});
