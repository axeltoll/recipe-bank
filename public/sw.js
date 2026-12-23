// Recipe Bank service worker: keeps the app shell and the recipe data available without a connection.
// It is only registered while the reader has switched "Keep recipes for offline use" on (ui/offline.js).
//
// Strategy:
//   shell (HTML, CSS, JS under / and /lib/)  cache first, refreshed in the background for the next visit while the
//                                            server's sw.js still has this VERSION (sameVersionOnServer)
//   /api/recipes(.json)                      network first, the cached copy or an empty list when offline (the editor
//                                            and pack import change it, so a cached copy must never hide a save)
//   /api/queue(.json)                        network first, the cached copy or an empty queue when offline
//                                            Stored answers carry `x-rb-saved: <ISO time>`: a saved copy (lib/saved-copy.mjs)
//                                            The empty list or queue carries `x-rb-fallback: 1`
//   everything else (writes, other origins: video embeds, thumbnails, fonts)  left to the network
//
// Bump VERSION when the list of shell files changes.

// Also bump it when a shell module's exports change. The shell is refreshed one file at a time, so without a bump an
// old cache can pair a new module with an old import it needs. A bump makes install fetch the whole shell into a new
// cache, and activate deletes the old one. v5: lib/scale.mjs exports servingCount.
// v6: ui/offline.js exports reloadOnNewWorker. v7: ui/press.js and lib/press.mjs are new.
// v8: ui/core.js exports addQueued, finishRemoval and timersRunning; lib/plan.mjs and lib/budget.mjs export undo helpers.
// v9: lib/catalog.mjs exports saveTicks, readTicks, saveStep, resumeStep and stepNames.
// v13: lib/saved-copy.mjs and ui/saved.js are new; stored answers carry x-rb-saved.
// v16: lib/saved-copy.mjs exports FALLBACK and answerMarks; the empty stand-in carries x-rb-fallback.
// v17: lib/words.mjs is new (search compares singular word forms) and lib/filter.mjs imports it.
// v18: lib/plan.mjs exports productName and sameProduct, which lib/purchase.mjs imports.
// v19: lib/timers.mjs is new and ui/core.js exports restoreTimers and TIMER_NOTE (kitchen timers survive a reload).
// v20: lib/timers.mjs exports nextPrune; lib/words.mjs exports unitStem and IRREGULAR, which lib/purchase.mjs imports.
// v21: the editor's Partial hint and the recipe page's badge are reworded.
// v22: lib/plan.mjs exports the meal-id and tick helpers (mealId, tickedKeys, setTick ...) that shopping-list.mjs imports.
// v23: lib/purchase.mjs exports the estimate helpers (parseEstimate, setEstimate, pruneEstimates ...); features/shared.mjs
//      exports keepFocusedField; features/shopping-list.mjs exports the estimate store and its messages.
// v24: features/shared.mjs exports readStoredState, DAMAGED_NOTICE, sayStatus and the damaged-record helpers (openRecord ...); lib/draft.mjs exports serverProblemsLine;
//      lib/today.mjs exports msUntilMidnight; lib/scale.mjs exports NUM and isSpoken, which lib/purchase.mjs imports.
// v25: /icon-maskable.svg is in the shell; lib/saved-copy.mjs exports refuseStandIn, keepOnScreen, nextLiveAt, withAdded, keepAdded;
//      lib/household.mjs exports sayProfileProblem and formatServings; lib/budget.mjs exports sayBudgetProblem;
//      ui/core.js exports readQueue.
// v26: lib/units.mjs is new; lib/scale.mjs exports quarters, isSizeUnit and LENGTH; lib/format.mjs exports BASIS_SHORT.
// v27: /apple-touch-icon.png is in the shell; lib/saved-copy.mjs exports createSaves; lib/video.mjs exports addingText and RESOLVE_MS;
//      lib/catalog.mjs exports brokenReason and brokenFilesLine; ui/home.js, ui/states.js and ui/saved.js export the lines they draw
//      (renderBroken, renderBrokenFile, showUpdateNote); ui/core.js exports finishQueued.
// v28: index.html links the feature stylesheets (app.js waits for them); rb.confirmSaved and createSaves().confirm also
//      take a list, which features/packs-feature.js hands over after an import; lib/nav.mjs exports rowScroll.
// v29: lib/saved-copy.mjs exports isLive and drawAction, no longer keepOnScreen, nextLiveAt and createSaves.
// v30: lib/saved-copy.mjs exports readAt.
const VERSION = 'v30';
const SHELL_CACHE = `recipe-bank-shell-${VERSION}`;
const DATA_CACHE = `recipe-bank-data-${VERSION}`;

// Every file the dashboard loads: what index.html links to, the manifest's icons, app.js and its static imports, every
// feature installed from features/index.js with its imports, and the stylesheets the features add.
// test/sw.test.mjs checks this.
const SHELL = [
  '/',
  '/styles.css',
  '/app.js',
  '/icon.svg',
  '/icon-maskable.svg',
  '/apple-touch-icon.png',
  '/manifest.json',
  '/ui/core.js',
  '/ui/press.js',
  '/ui/states.js',
  '/ui/home.js',
  '/ui/recipe.js',
  '/ui/queue.js',
  '/ui/cook.js',
  '/ui/add.js',
  '/ui/theme.js',
  '/ui/offline.js',
  '/ui/saved.js',
  '/features/index.js',
  '/features/filters-feature.js',
  '/features/scale-feature.js',
  '/features/plan-feature.js',
  '/features/household-feature.js',
  '/features/packs-feature.js',
  '/features/editor-feature.js',
  '/features/today-feature.js',
  '/features/household-target.js',
  '/features/shared.mjs',
  '/features/filters.mjs',
  '/features/scale.mjs',
  '/features/week-plan.mjs',
  '/features/shopping-list.mjs',
  '/features/household.mjs',
  '/features/budget.mjs',
  '/features/packs.mjs',
  '/features/recipe-editor.mjs',
  '/features/today.mjs',
  '/features/filters.css',
  '/features/scale.css',
  '/features/week-plan.css',
  '/features/shopping-list.css',
  '/features/household.css',
  '/features/budget.css',
  '/features/packs.css',
  '/features/recipe-editor.css',
  '/features/today.css',
  '/lib/video.mjs',
  '/lib/recipe.mjs',
  '/lib/format.mjs',
  '/lib/catalog.mjs',
  '/lib/filter.mjs',
  '/lib/words.mjs',
  '/lib/units.mjs',
  '/lib/nav.mjs',
  '/lib/press.mjs',
  '/lib/timers.mjs',
  '/lib/hub.mjs',
  '/lib/plan.mjs',
  '/lib/today.mjs',
  '/lib/scale.mjs',
  '/lib/household.mjs',
  '/lib/budget.mjs',
  '/lib/pack.mjs',
  '/lib/migrate.mjs',
  '/lib/draft.mjs',
  '/lib/purchase.mjs',
  '/lib/saved-copy.mjs',
];

// The local server serves /api/recipes; the static build serves /api/recipes.json.
const RECIPES = ['/api/recipes', '/api/recipes.json'];
const QUEUE = ['/api/queue', '/api/queue.json'];

/**
 * Which strategy a request gets: 'shell', 'recipes', 'queue' or 'network'. Only the files in SHELL are cache first;
 * any other same-origin path (a new or dynamic URL) goes to the network, so a stale copy can never stand in for it.
 */
function policy(method, url, origin) {
  if (method !== 'GET') return 'network';
  let u;
  try {
    u = new URL(url);
  } catch {
    return 'network';
  }
  if (u.origin !== origin) return 'network';
  if (RECIPES.includes(u.pathname)) return 'recipes';
  if (QUEUE.includes(u.pathname)) return 'queue';
  return SHELL.includes(u.pathname) ? 'shell' : 'network';
}

// A stored answer carries the time it was asked for (lib/saved-copy.mjs reads it on the page). A live answer never does.
const STAMP = 'x-rb-saved';
// The empty stand-in, given with no network and no stored copy, says so: the page never offers it as newer recipes.
const FALLBACK = 'x-rb-fallback';

/**
 * A copy of an answer for the data cache, stamped with `at`, the time it was asked for: the answer speaks for that
 * moment, however long it took. The caller keeps the answer it hands to the page.
 */
function stamped(res, at) {
  const headers = new Headers(res.headers);
  headers.set(STAMP, at);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * A stored copy, stamped. A worker older than the stamp stored its copies without one: such a copy gets the time of its
 * own `date` header, or 'unknown' (the page then says "Saved copy." with no date). Without a stamp the page would take
 * it for a live answer.
 */
function restamped(res) {
  if (res.headers.get(STAMP)) return res;
  const at = Date.parse(res.headers.get('date') ?? '');
  return stamped(res, Number.isNaN(at) ? 'unknown' : new Date(at).toISOString());
}

/**
 * The key an answer is stored under: its URL without the query string. Matching ignores the query (ignoreSearch), so
 * with two keys for one path it is left to the order of the entries which copy is found: a shared link such as
 * `/?fbclid=…` would shadow every later refresh of `/`.
 */
function keyOf(request) {
  const url = new URL(request.url);
  url.search = '';
  return url.href;
}

const isJson = (res) => (res.headers.get('content-type') ?? '').includes('json');

/**
 * Save the shell, and the data as far as it can be had. Rejects when the shell is not complete, and then leaves no cache
 * it has made: one that is there counts as "offline use is on" (see saved), so the pages would go on filling it.
 */
async function fill() {
  const had = await caches.has(SHELL_CACHE); // an update that failed must not take the copy that works
  const shell = await caches.open(SHELL_CACHE);
  try {
    // Checked with the server: an older file from the browser's HTTP cache would be a module of another version.
    await shell.addAll(SHELL.map((path) => new Request(path, { cache: 'no-cache' })));
  } catch (e) {
    if (!had) await caches.delete(SHELL_CACHE);
    throw e;
  }
  // ui/offline.js waited too long, went back to off and removed the copies: nothing more is saved.
  if (!(await caches.has(SHELL_CACHE))) throw new Error('switched off during the save');
  // Best effort: have the data ready for the first offline visit. Only one of each pair exists.
  const data = await caches.open(DATA_CACHE);
  await Promise.allSettled([...RECIPES, ...QUEUE].map(async (path) => {
    const asked = new Date().toISOString();
    const res = await fetch(path).catch(() => null);
    if (res?.ok && isJson(res)) return data.put(path, stamped(res, asked));
    // No answer (the signal went after the shell): activate deletes the older worker's caches, so keep its copy.
    const older = await caches.match(path);
    return older && data.put(path, restamped(older));
  }));
}

/** Tell every open page why the install failed (ui/offline.js): on its own, a failed one only ends `redundant` there. */
async function tellPages(error) {
  try {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const page of pages) page.postMessage({ type: 'install-failed', error: error?.name ?? '' });
  } catch { /* no page to tell */ }
}

// A page that starts has the older version's modules, and imports the features last: from this worker, once it is in
// charge. The first load waits 3 s for the network at most before it draws the saved copy, so an update gives an open page
// this long, counted from the start of the install. A page of v28 or later also reloads by itself (ui/offline.js).
const START_MS = 10_000;

async function install() {
  const began = Date.now();
  try {
    await fill();
  } catch (e) {
    await tellPages(e);
    throw e;
  }
  if (self.registration?.active) await new Promise((resolve) => { setTimeout(resolve, Math.min(START_MS, Math.max(0, began + START_MS - Date.now()))); });
  await self.skipWaiting();
}

self.addEventListener('install', (event) => event.waitUntil(install()));

// From ui/offline.js, when offline use is on but nothing is saved: a browser may bring this worker back, without an
// install, when the switch goes off and on again while a page is open.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'fill') return;
  event.waitUntil(fill().then(() => true, () => false).then((ok) => event.ports[0]?.postMessage(ok)));
});

/**
 * One of this worker's caches, or null. Only fill() makes them. Switching offline use off deletes them while this
 * worker still serves the pages that are open, so opening one here would save files again behind a switch that is off.
 */
const saved = async (name) => ((await caches.has(name)) ? caches.open(name) : null);

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, DATA_CACHE];
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('recipe-bank-') && !keep.includes(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// The server's copy of this file names the version its shell files belong to. This worker refreshes its shell copy
// only while that is still its own VERSION. After a release that bumps it, the files the server sends need the new
// worker's set: refreshed here one at a time, a weak signal would leave a new module beside an old one it imports, and
// this copy stays in charge when the new worker's install fails. No answer counts as another version, so nothing is
// refreshed then.
// Call it when a file has arrived. A verdict stands only for files that were there before the check began: a release may
// have gone live while a slow one was on its way. One check runs at a time; files that arrive meanwhile share the next.
let lastCheck = Promise.resolve();
let nextCheck = null; // the check that has not begun yet: Promise<boolean>
function sameVersionOnServer() {
  nextCheck ??= lastCheck = lastCheck.then(async () => {
    nextCheck = null;
    try {
      const res = await fetch('/sw.js', { cache: 'no-store' });
      return res.ok && /\bconst VERSION = '([^']+)'/.exec(await res.text())?.[1] === VERSION;
    } catch {
      return false;
    }
  });
  return nextCheck;
}

/** The copy's file at once, else the network's. Either way the network's answer refreshes the copy in waitUntil. */
async function cacheFirst(event, cacheName) {
  const cache = await saved(cacheName);
  const cached = await cache?.match(event.request, { ignoreSearch: true });
  const network = fetch(event.request);
  event.waitUntil(network.then(async (res) => {
    if (!res.ok || !cache) return;
    const copy = res.clone(); // before the page reads the body
    if (!(await sameVersionOnServer())) return;
    try {
      await cache.put(keyOf(event.request), copy);
    } catch { /* storage full: the page still gets the file, and a later visit tries to store it again */ }
  }).catch(() => {}));
  return cached ?? network;
}

const EMPTY = { recipes: '{"recipes":[],"invalid":[]}', queue: '{"queue":[]}' };

async function networkFirst(event, kind) {
  const cache = await saved(DATA_CACHE);
  const asked = new Date().toISOString();
  let res;
  try {
    res = await fetch(event.request);
  } catch {
    const cached = await cache?.match(event.request, { ignoreSearch: true });
    return cached ?? new Response(EMPTY[kind], { headers: { 'content-type': 'application/json; charset=utf-8', [FALLBACK]: '1' } });
  }
  // A network answer always wins: a cache that will not store it (quota, Vary: *) must not hide a save.
  if (res.ok && cache) {
    try {
      await cache.put(keyOf(event.request), stamped(res.clone(), asked));
    } catch { /* keep the answer; the next visit tries to cache it again */ }
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const kind = policy(event.request.method, event.request.url, self.location.origin);
  if (kind === 'network') return;
  if (kind === 'queue' || kind === 'recipes') event.respondWith(networkFirst(event, kind));
  else event.respondWith(cacheFirst(event, SHELL_CACHE));
});

// For test/sw.test.mjs, which loads this file in a sandbox.
self.RB_SW = { VERSION, SHELL, policy };
