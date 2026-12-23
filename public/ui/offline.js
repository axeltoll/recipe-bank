// The offline switch in the footer. Off by default: the service worker (public/sw.js) is registered only while
// the reader has switched it on, and switching it off unregisters the worker and deletes its caches.
import { $, store, timersRunning } from './core.js';
import { showUpdateNote } from './saved.js';

const KEY = 'rb:offline';
const CACHE_PREFIX = 'recipe-bank-';
const SHELL_PREFIX = `${CACHE_PREFIX}shell-`;
const SCRIPT = '/sw.js';
// The worker asks the network for recipes first and keeps a copy for offline use (public/sw.js).
const ON = 'On. Recipes open without a connection once they have loaded. Videos still need one.';
const FAILED = 'Could not change the offline setting.';
const FULL = 'There is not enough storage on this device for the offline copy. Free some space, then try again.';
// The worker's own error does not reach the page (a failed install only ends `redundant`), so a failed save asks the
// browser how much room is left. The app files and the data take well under this; less free room is the likely cause.
const ROOM_NEEDED = 10 * 1024 * 1024;

/** True when the browser says less than ROOM_NEEDED is free for this site. No estimate counts as room enough. */
async function outOfRoom() {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return Number.isFinite(usage) && Number.isFinite(quota) && quota - usage < ROOM_NEEDED;
  } catch {
    return false;
  }
}

/**
 * True when a failed switch-on was most likely for lack of storage: a storage error the page saw itself, or little room
 * left while the browser is online. Offline, the network is the likelier cause, whatever the room.
 */
async function storageFailure(error) {
  if (error?.name === 'QuotaExceededError') return true;
  return navigator.onLine !== false && (await outOfRoom());
}

const newest = (reg) => reg.installing ?? reg.waiting ?? reg.active;

/** True for a registration of this dashboard's worker; another app on the same origin keeps its own. */
function isOurs(reg) {
  try {
    return new URL(newest(reg)?.scriptURL).pathname === SCRIPT;
  } catch {
    return false;
  }
}

/**
 * register() resolves once the script has been fetched, before `install` has run. This resolves when the newest
 * worker has installed (or an older active one keeps serving) and rejects when it ends `redundant`.
 */
function whenInstalled(reg) {
  const worker = newest(reg);
  if (!worker) return Promise.reject(new Error('no service worker'));
  return new Promise((resolve, reject) => {
    const check = () => {
      if (worker.state === 'installing' || worker.state === 'parsed') return;
      worker.removeEventListener('statechange', check);
      if (worker.state !== 'redundant' || (reg.active && reg.active !== worker)) resolve();
      else reject(new Error('the service worker did not install'));
    };
    worker.addEventListener('statechange', check);
    check();
  });
}

/** True when the app files are saved. The worker saves all of them or none, so `/` stands for the rest. */
async function shellSaved() {
  const names = (await caches.keys()).filter((name) => name.startsWith(SHELL_PREFIX));
  const found = await Promise.all(names.map((cacheName) => caches.match('/', { cacheName })));
  return found.some(Boolean);
}

/**
 * A worker the browser brought back after a switch-off has nothing saved: its caches are gone, and no install runs.
 * Have it save everything again. Rejects when it could not; that leaves an empty cache, which counts as nothing saved.
 */
async function whenSaved(reg, ms = 60_000) {
  if (!globalThis.caches || !reg.active) return;
  if (await shellSaved()) return;
  await new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const end = (ok) => {
      clearTimeout(timer);
      port1.close();
      if (ok) resolve();
      else reject(new Error('the service worker could not save the app'));
    };
    const timer = setTimeout(end, ms, false);
    port1.onmessage = (e) => end(e.data === true);
    reg.active.postMessage({ type: 'fill' }, [port2]);
  });
}

async function removeCopies() {
  if (!globalThis.caches) return;
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX)).map((n) => caches.delete(n)));
}

const RELOADED = 'rb:sw-reloaded';

/**
 * Reloads the page once, at the next route change, after a new worker has taken control of a page that an older
 * worker already controlled. That page still holds the old modules in memory, and a later feature import served by
 * the new worker could pair a new module with an old one. Waiting for the reader to move on keeps whatever they are
 * doing (an editor draft still asks through `beforeunload`). A page that had no worker (offline just switched on)
 * keeps running. `session` records the reload time, so a worker that keeps changing cannot reload the page in a loop:
 * a reload within `guardMs` of the last one is put off to a later route change. So is one while `busy()`: kitchen
 * timers survive a reload, but a reload would silence the ring until the next tap.
 *
 * While the page is `starting()` there is no such wait: its features are still to be imported, and would come from the new
 * version. The guard holds there too.
 */
export function reloadOnNewWorker(container, {
  reload = () => location.reload(), session, now = Date.now, guardMs = 10_000, routes = globalThis,
  busy = () => false, starting = () => false,
} = {}) {
  // Reading globalThis.sessionStorage can itself throw (storage blocked), so it is read only inside the try blocks.
  const storage = () => session ?? globalThis.sessionStorage;
  let controlled = Boolean(container.controller);
  let stale = false;
  let reloading = false;
  container.addEventListener('controllerchange', () => {
    if (controlled) stale = true;
    controlled = Boolean(container.controller);
    if (starting()) refresh();
  });
  routes.addEventListener?.('hashchange', () => { if (!busy()) refresh(); });
  function refresh() {
    if (!stale || reloading) return;
    let last = 0;
    try { last = Number(storage().getItem(RELOADED)) || 0; } catch { /* no session storage: reload anyway */ }
    if (now() - last < guardMs) return;
    try { storage().setItem(RELOADED, String(now())); } catch { /* blocked storage: no guard across loads; the flag below only covers this reload call */ }
    reloading = true;
    reload();
    // A reader who cancels the editor's beforeunload prompt stays on this page: a later route change may try again.
    setTimeout(() => { reloading = false; }, 0);
  }
}

const UPDATE_FULL = 'An update of this app could not be saved: there is not enough storage on this device. Free some space, then reload the page.';
const UPDATE_TOLD = 'rb:update-told';

/**
 * An update that cannot be saved leaves the older version in charge, in silence. The new worker says what stopped it
 * (public/sw.js): for lack of storage the reader is told, once per session. A failed fetch (a TypeError) says nothing,
 * whatever the room: the browser tries again; and offline the room is not taken for the reason. `isOn()` and olderInCharge()
 * keep a failed switch-on, or a failed save on load with no worker left, to its own note in the footer.
 */
function tellOfFailedUpdate(container, isOn) {
  const olderInCharge = async () => {
    try {
      return (await container.getRegistrations()).some((reg) => reg.active && isOurs(reg));
    } catch {
      return Boolean(container.controller);
    }
  };
  let told = false;
  const toldBefore = () => {
    try { return told || sessionStorage.getItem(UPDATE_TOLD) === '1'; } catch { return told; }
  };
  container.addEventListener('message', async ({ data }) => {
    if (data?.type !== 'install-failed' || !isOn() || toldBefore()) return;
    const full = data.error === 'QuotaExceededError'
      || (data.error !== 'TypeError' && navigator.onLine !== false && (await outOfRoom()));
    if (!full || !(await olderInCharge()) || !isOn() || toldBefore()) return;
    told = true;
    try { sessionStorage.setItem(UPDATE_TOLD, '1'); } catch { /* blocked storage: once per page load */ }
    showUpdateNote(UPDATE_FULL);
  });
  container.addEventListener('controllerchange', () => showUpdateNote(''));
}

/** `starting()`: true until the page has imported its features (reloadOnNewWorker). */
export function setupOffline({ starting } = {}) {
  const box = $('#offline-switch');
  const note = $('#offline-note');
  if (!box) return;
  if (!('serviceWorker' in navigator)) {
    box.disabled = true;
    note.textContent = 'Offline use does not work here: it needs a recent browser and an https address, or localhost on this computer.';
    return;
  }

  // Changes run one at a time, so a slow register() can never finish after a later switch-off. A change that
  // a newer one has overtaken skips its work, and a run that is overtaken while it works leaves the switch and
  // the note to the newer one, while the stored flag always records what was actually done.
  let latest = 0;
  let queue = Promise.resolve();
  let done = store.get(KEY, false) === true; // the setting as last applied, which a failed change rolls back to
  const run = async (call, announce) => {
    if (call !== latest) return;
    const on = box.checked;
    const current = () => call === latest;
    try {
      if (on) {
        const reg = await navigator.serviceWorker.register(SCRIPT);
        try {
          await whenInstalled(reg);
          await whenSaved(reg);
        } catch (e) {
          await reg.unregister().catch(() => {});
          if (!done) await removeCopies().catch(() => {}); // back to off: a save stopped half way leaves nothing either
          throw e;
        }
        if (current()) note.textContent = ON;
      } else {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.filter(isOurs).map((r) => r.unregister()));
        await removeCopies();
        if (current()) note.textContent = announce ? 'Off. The offline copy was removed.' : '';
        showUpdateNote(''); // there is no older version left to update
      }
      done = on;
      store.set(KEY, on);
    } catch (e) {
      // Back to how it was before this attempt, not to the opposite of it: a failed sync on load changes nothing.
      store.set(KEY, done);
      const full = on && (await storageFailure(e));
      if (!current()) return;
      box.checked = done;
      // A silent sync on load while offline mode is off changed nothing the reader asked for: no note.
      if (announce || done) note.textContent = full ? FULL : FAILED;
    }
  };
  let pending = 0;
  // index.html has the note's live region off, so the note of a setting that was already on is not read out on every
  // page load. A change, here or in another tab, switches it on before the note is written.
  const live = () => note.setAttribute('aria-live', 'polite');
  const apply = (announce) => {
    if (announce) live();
    const call = ++latest;
    pending += 1;
    queue = queue.then(() => run(call, announce)).finally(() => { pending -= 1; });
    return queue;
  };

  // Every tab shares the worker and its caches, so show what another tab changed. A change this tab is still working
  // on has the last word.
  globalThis.addEventListener?.('storage', (e) => {
    if (e.key !== KEY || pending) return;
    done = store.get(KEY, false) === true;
    box.checked = done;
    live();
    note.textContent = done ? ON : '';
    if (!done) showUpdateNote('');
  });

  reloadOnNewWorker(navigator.serviceWorker, { busy: timersRunning, starting });
  tellOfFailedUpdate(navigator.serviceWorker, () => done && box.checked);
  box.checked = done;
  box.addEventListener('change', () => apply(true));
  apply(false);
}
