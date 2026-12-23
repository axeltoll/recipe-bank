// Recipe Bank dashboard: boot, data loading, the hash router and the API handed to feature modules.
// Views live in ui/, logic that needs no DOM in /lib/ (filtering: /lib/filter.mjs through /lib/catalog.mjs).
// Contracts: docs/design/DESIGN.md and MOUNT-POINTS.md. Feature modules are listed in features/index.js.
import { parseRoute, rowScroll } from '/lib/nav.mjs';
import { sortRecipes, brokenReason } from '/lib/catalog.mjs';
import { esc } from '/lib/format.mjs';
import {
  $, $$, view, state, store, STATIC, apiPath, hub, emit, mount, icon, toast, copy, renderStats, finishQueued, restoreFilters, restoreTimers, paintTimers, readQueue,
} from './ui/core.js';
import { renderHome, refresh, renderBroken, teardownHome } from './ui/home.js';
import { renderRecipe } from './ui/recipe.js';
import { renderQueued } from './ui/queue.js';
import { renderLoading, renderError, stateBlock } from './ui/states.js';
import { closeCook } from './ui/cook.js';
import { setupAdd } from './ui/add.js';
import { setupTheme } from './ui/theme.js';
import { setupOffline } from './ui/offline.js';
import { showSavedCopy, offerNewer, hideSavedCopy } from './ui/saved.js';
import { firstAnswer, lateAction, answerMarks, refuseStandIn, keepOnScreen, nextLiveAt, withAdded, createSaves, STAMP, FALLBACK } from '/lib/saved-copy.mjs';
import { copyButton, explainDisabled, undoToast } from './ui/press.js';

let booted = false;
let featuresInstalled = false;
let featuresIn = false; // all of them imported: from here on a new worker changes no module of this page
let current = { name: null };
let homeScroll = 0;
// When the recipes and the queue on screen were last read live (ms), so an older stored copy never replaces them.
let liveAt = { recipes: null, queue: null };
// The recipes the server confirmed as saved, for a stored copy from before the save.
const saves = createSaves({ store });

// ---------- data ----------
async function fetchData({ strict = false } = {}) {
  const askedAt = Date.now();
  const [r, q] = await Promise.all([fetch(apiPath('recipes')), fetch(apiPath('queue'))]);
  if (!r.ok || !q.ok) throw new Error('API unavailable');
  // `strict`, until the page has drawn its recipes once: the worker's empty stand-in (no network, no saved copy) is a
  // failed load, so the page shows its load error rather than an empty bank.
  if (strict) refuseStandIn(r.headers);
  const rj = await r.json();
  // An answer with the stamp is the worker's stored copy, given because the network failed: it is a saved copy too.
  // One with the fallback mark is the worker's empty stand-in: never newer than what is on screen (lateAction).
  return {
    recipes: rj.recipes,
    invalid: rj.invalid ?? [],
    queue: (await q.json()).queue,
    ...answerMarks(r.headers, q.headers),
    standIn: { recipes: r.headers.has(FALLBACK), queue: q.headers.has(FALLBACK) },
    stamps: { recipes: r.headers.get(STAMP), queue: q.headers.get(STAMP) },
    askedAt,
  };
}

function apply(data) {
  state.recipes = sortRecipes(data.recipes);
  state.invalid = data.invalid;
  liveAt = nextLiveAt(data, liveAt);
  saves.applied(liveAt.recipes);
  // No `queue` key: a reload whose queue answer was the worker's stand-in keeps the page's own (keepOnScreen).
  if ('queue' in data) readQueue(data.queue, liveAt.queue);
  if (state.invalid.length) console.warn('Invalid recipe files:', state.invalid);
}

/** The copy the worker stored, with its time, or null. Any cache will do: only the worker stores these two paths. */
async function readSaved() {
  if (!globalThis.caches) return null;
  const [r, q] = await Promise.all([apiPath('recipes'), apiPath('queue')].map((p) => caches.match(p, { ignoreSearch: true })));
  if (!r || !q) return null;
  const rj = await r.json();
  return {
    // A copy without a stamp speaks for an unknown time (nextLiveAt): older than every save.
    value: {
      recipes: rj.recipes,
      invalid: rj.invalid ?? [],
      queue: (await q.json()).queue,
      stamps: { recipes: r.headers.get(STAMP), queue: q.headers.get(STAMP) },
    },
    at: r.headers.get(STAMP) ?? r.headers.get('date'),
  };
}

/** The line follows the answer: stamped means a saved copy, unstamped means the network's own. */
const showLine = (savedAt) => (savedAt ? showSavedCopy(savedAt, savedSince()) : hideSavedCopy());
/** How many recipes on screen were saved after the answer they are drawn from. */
const savedSince = () => saves.since(liveAt.recipes, state.recipes);

let loads = 0; // a reload() makes a first answer that is still under way too old to offer
let drawnLoad = 0; // the latest load whose answer is on screen: an earlier one that answers after it is overtaken
let withdrawOffer = () => {}; // while newer recipes are on offer: puts the saved-copy line back

/**
 * Draw the answer to load number `mine`. Once something is on screen, a part that is the worker's empty stand-in, or a
 * stored copy older than the screen, keeps what is on screen, under the saved-copy line (never an empty bank, never
 * rolled back). So does an overtaken answer that is older than the screen, and then the list and the line that counts
 * its saves stay as the later load has set them. Before that, a recipes stand-in has already failed the load (strict).
 * Saves go onto what is drawn, also those of another tab.
 */
function draw(mine, answer) {
  const overtaken = mine < drawnLoad;
  const data = drawnLoad ? keepOnScreen(answer, state, liveAt, overtaken) : answer;
  drawnLoad = Math.max(drawnLoad, mine);
  if (overtaken && data.kept?.recipes) {
    apply(data); // its queue can be newer
    return;
  }
  apply(saves.onto(data, liveAt));
  showLine(data.savedAt);
}

/**
 * Read recipes and queue. Only `first` (the first load of the page, boot) races the saved copy: after 3 s without an
 * answer it draws the copy the worker stored, under a "Saved copy" line (lib/saved-copy.mjs). reload() and the
 * editor never do: they wait for the network, so a save is never hidden behind an old copy.
 */
async function load({ first = false } = {}) {
  const mine = ++loads;
  // A reload follows a save or an import, which the answer on offer does not have: it is taken back, also when the
  // reload then fails.
  withdrawOffer();
  withdrawOffer = () => {};
  const ask = () => fetchData({ strict: !booted });
  let value;
  let copy = null;
  let later;
  try {
    if (first) ({ value, copy, later } = await firstAnswer({ ask, saved: readSaved }));
    else value = await ask();
  } catch (error) {
    if (mine < drawnLoad) return; // a later load is on screen: nothing is missing
    throw error;
  }
  if (!copy) {
    draw(mine, value);
    return;
  }
  if (mine < drawnLoad) return; // a reload was faster than this saved copy
  drawnLoad = mine;
  const drawn = saves.onto(value);
  apply(drawn);
  showSavedCopy(copy.at, savedSince());
  later.then((fresh) => {
    if (mine !== loads) return;
    const action = lateAction(saves.onto(fresh), drawn, state.queue);
    if (action === 'hide') {
      liveAt = nextLiveAt(fresh, liveAt); // the same content, now known to be live
      saves.applied(liveAt.recipes);
      hideSavedCopy();
    }
    if (action !== 'offer') return;
    withdrawOffer = () => showSavedCopy(copy.at, savedSince());
    offerNewer(() => {
      apply(saves.onto(withAdded(fresh, drawn.queue, state.queue)));
      withdrawOffer = () => {};
      renderStats();
      route();
    });
  }, () => { /* still no signal: the line stays */ });
}

/**
 * After the server confirmed a save (one recipe) or an import (a list): the recipes are in the list at once, and stay
 * there until a newer live answer.
 */
function confirmSaved(recipes) {
  const saved = saves.confirm(recipes);
  if (!saved.length) return;
  const ids = new Set(saved.map((r) => r.id));
  const files = new Set(saved.map((r) => `${r.id}.json`));
  state.recipes = sortRecipes([...state.recipes.filter((r) => !ids.has(r.id)), ...saved]);
  state.invalid = state.invalid.filter((x) => !files.has(x.file));
  finishQueued(saved.map((r) => r.video));
  renderStats();
  renderBroken();
}

// ---------- router ----------
function renderNav(activeName) {
  const nav = $('#nav');
  const items = hub.navItems();
  nav.hidden = items.length === 0;
  const active = hub.route(activeName) ? activeName : 'home';
  nav.innerHTML = items.length
    ? [{ name: 'home', label: 'Recipes', href: '#/' }, ...items]
      .map((i) => `<a href="${esc(i.href)}"${i.name === active ? ' aria-current="page"' : ''}>${esc(i.label)}</a>`)
      .join('')
    : '';
  showCurrentSection();
}

/** On a phone the sections are a row that scrolls sideways: bring one of them into view. */
function showInRow(link) {
  const nav = $('#nav');
  const row = nav.getBoundingClientRect();
  const { left, right } = link.getBoundingClientRect();
  nav.scrollLeft = rowScroll({ left: left - row.left, right: right - row.left }, nav.clientWidth, nav.scrollLeft);
}
function showCurrentSection() {
  const link = $('#nav [aria-current]');
  if (link) showInRow(link);
}
// The names change width with the web font. Once the reader has touched the row, only a change of section moves it.
let rowMoved = false;
for (const type of ['pointerdown', 'wheel', 'focusin']) $('#nav').addEventListener(type, () => { rowMoved = true; }, { passive: true });
document.fonts?.addEventListener?.('loadingdone', () => { if (!rowMoved) showCurrentSection(); });
// By keyboard only: a row that moves between press and release would lose the tap.
$('#nav').addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) showInRow(e.target); });

/** What a view that threw shows instead, so the route never stays on the previous view. */
function renderFailed(next, e) {
  console.error(e);
  view.innerHTML = stateBlock({
    page: true,
    glyph: 'alert',
    title: 'This page could not be shown',
    actions: '<a class="btn btn-primary" href="#/">All recipes</a>',
  });
  return { name: next.name, layout: 'message', param: next.param };
}

function renderCustom(next) {
  const def = hub.route(next.name);
  document.title = `${def.title ?? def.label ?? next.name} · Recipe Bank`;
  view.innerHTML = '';
  try {
    def.render(view, next.param, rb);
  } catch (e) {
    return renderFailed(next, e);
  }
  return { name: next.name, layout: def.layout, param: next.param };
}

/** The recipe and queue views, with the same fallback as a feature route. */
function renderDetail(next, render) {
  try {
    return render(next.id);
  } catch (e) {
    return renderFailed(next, e);
  }
}

function route() {
  const next = parseRoute(location.hash, hub.routeNames());
  if (current.name === 'home') homeScroll = window.scrollY;
  closeCook();
  teardownHome();

  let detail;
  if (next.name === 'recipe') detail = renderDetail(next, renderRecipe);
  else if (next.name === 'queue') detail = renderDetail(next, renderQueued);
  else if (next.custom) detail = renderCustom(next);
  else detail = renderHome();

  view.dataset.layout = detail.layout;
  view.dataset.view = detail.name;
  renderNav(next.name);

  // Coming back to the list returns to where you were; every other view starts at the top.
  window.scrollTo(0, next.name === 'home' ? homeScroll : 0);
  if (current.name !== null) {
    view.focus({ preventScroll: true });
    view.classList.remove('view-enter');
    void view.offsetWidth; // restart the enter animation
    view.classList.add('view-enter');
  }
  current = next;
  emit('view', { ...detail, root: view });
  paintTimers(); // the header chips name their recipe unless its own page is on screen
}

/** Re-read recipes and queue (after a feature wrote a recipe file) and update the header count. */
async function reload() {
  await load();
  renderStats();
  renderBroken();
}

// ---------- the API feature modules receive (docs/design/MOUNT-POINTS.md) ----------
const rb = {
  version: 1,
  isStatic: STATIC,
  recipes: () => state.recipes,
  recipe: (id) => state.recipes.find((r) => r.id === id),
  unreadable(id) {
    const broken = state.invalid.find((x) => x.file === `${id}.json`);
    return broken ? `${broken.file}: ${brokenReason(broken)}.` : undefined;
  },
  queue: () => state.queue,
  filters: () => ({ q: state.q, keys: [...state.keys], mode: state.mode }),
  current: () => ({ ...current }),
  mount: (name, root = document) => mount(name, root),
  mounts: (name, root = document) => $$(`[data-mount="${name}"]`, root),
  on(name, fn) {
    const handler = (e) => fn(e.detail, e);
    document.addEventListener(`rb:${name}`, handler);
    return () => document.removeEventListener(`rb:${name}`, handler);
  },
  addFilter(id, filter) {
    const off = hub.addFilter(id, filter);
    refresh();
    return () => { off(); refresh(); };
  },
  refresh,
  addRoute(name, def) {
    const off = hub.addRoute(name, def);
    if (booted) {
      if (parseRoute(location.hash, [name]).name === name) route();
      else renderNav(current.name);
    }
    return off;
  },
  navigate(hash) { location.hash = hash; },
  reload,
  confirmSaved,
  store,
  toast,
  copy,
  copyButton,
  explainDisabled,
  undoToast,
  esc,
  icon,
};
window.recipeBank = rb;

// Feature modules are listed in /features/index.js; one that fails to load never takes the dashboard down.
async function installFeatures() {
  let features = [];
  try {
    ({ features = [] } = await import('/features/index.js'));
  } catch (e) {
    console.warn('[recipe-bank] features/index.js did not load', e);
    return;
  }
  for (const loadFeature of features) {
    try {
      const mod = await loadFeature();
      await mod.install?.(rb);
    } catch (e) {
      console.warn('[recipe-bank] a feature failed to install', e);
    }
  }
}

// ---------- boot ----------
/** Resolves when the features' stylesheets that index.html links are in, or after `ms`. */
function stylesIn(ms) {
  const waiting = $$('link[href^="/features/"]').filter((link) => !link.sheet);
  const settled = waiting.map((link) => new Promise((resolve) => {
    for (const type of ['load', 'error']) link.addEventListener(type, resolve, { once: true });
  }));
  return Promise.race([Promise.all(settled), new Promise((resolve) => { setTimeout(resolve, ms); })]);
}

/** A stylesheet that failed to load is not asked for again by itself, and its link stays: a fresh link asks. */
function askStylesAgain() {
  for (const link of $$('link[href^="/features/"]')) if (!link.sheet) link.replaceWith(link.cloneNode());
}

async function boot() {
  try {
    await load({ first: !booted && !featuresInstalled && loads === 0 });
  } catch {
    renderError(() => { renderLoading(); askStylesAgain(); boot(); });
    return;
  }
  renderStats();
  if (!featuresInstalled) {
    featuresInstalled = true;
    restoreFilters();
    await installFeatures();
    featuresIn = true;
  }
  restoreTimers(); // the saved kitchen timers, now that the recipes are known
  // A feature's page opened first: not a moment without its styles, and never long without the page.
  if (hub.route(parseRoute(location.hash, hub.routeNames()).name)) await stylesIn(1000);
  booted = true;
  emit('ready', { rb });
  route();
}

setupTheme();
setupAdd({ rerender: () => booted && route(), reload });
// With Add video open the reload waits, so that nothing typed is lost.
setupOffline({ starting: () => !featuresIn && !$('#add-dialog').open });
$('#skip').addEventListener('click', (e) => {
  e.preventDefault();
  view.focus();
});
window.addEventListener('hashchange', () => booted && route());
boot();
