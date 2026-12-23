// Shared state and small DOM helpers for the dashboard views. Everything testable without a DOM lives in /lib/.
import { esc, mmss, statsLine, durations } from '/lib/format.mjs';
import {
  TIMERS_KEY, readTimers, serializeTimers, changeTimers, claimEnd, mergeTimers, lateTimers, lateMessage,
  orderTimers, pruneTimers, nextPrune, refusalMessage,
} from '/lib/timers.mjs';
import { spokenUnits } from '/lib/units.mjs';
import { waiting, stepNames } from '/lib/catalog.mjs';
import { createHub, MOUNTS } from '/lib/hub.mjs';
import { BREAKPOINTS, parseRoute } from '/lib/nav.mjs';
import { keepAdded } from '/lib/saved-copy.mjs';
import { PLATFORMS, videoKey } from '/lib/video.mjs';
import { undoToast } from './press.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const view = $('#view');

// The Cloudflare Pages copy (scripts/build-static.mjs) has no server: it reads JSON files and can't change the queue.
export const STATIC = document.documentElement.dataset.static === '1';
export const apiPath = (name) => (STATIC ? `/api/${name}.json` : `/api/${name}`);

/** Platform id → label, from the one table in lib/video.mjs. Callers fall back to a generic label for unknown ids. */
export const PLATFORM = Object.fromEntries(PLATFORMS.map(({ id, label }) => [id, label]));

/** "YouTube, TikTok, Instagram, Facebook, Pinterest or X": every source that needs no web-page opt-in. */
export const PLATFORM_LIST = (() => {
  const labels = PLATFORMS.filter(({ id }) => id !== 'web').map(({ label }) => label);
  return `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}`;
})();

// The queue as it was last read, and the entries the reader removed. A removed entry stays hidden whatever re-reads
// the queue: its DELETE is only sent when the Undo time is over, and an offline copy can be older than that.
let queue = [];
const added = new Map(); // id → { entry, at }: queued on this page, kept until an answer asked for later is read (keepAdded)
const removed = new Map(); // id → { video, sent, send, endUndo }: `sent` is the DELETE as a promise, null while Undo is open

export const state = {
  recipes: [],
  invalid: [],
  /** The entries to show. A list that was read goes in through readQueue(); add one entry with addQueued(). */
  get queue() { return queue.filter((q) => !removed.has(q.id)); },
  set queue(list) { queue = [...(list ?? [])]; }, // a copy: addQueued() must not change the list that was read
  q: '',
  keys: new Set(),
  mode: 'all', // 'all' = recipe must contain every selected ingredient; 'any' = at least one
  showAllChips: false,
};

/** Browser storage holds conveniences only; every read and write is allowed to fail. */
export const store = {
  get(k, fallback) {
    try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ }
  },
  remove(k) {
    try { localStorage.removeItem(k); } catch { /* storage unavailable */ }
  },
};

/** Restore the saved search and ingredient filters into `state` (once, at boot). */
export function restoreFilters() {
  const saved = store.get('rb:filters', null);
  if (!saved || typeof saved !== 'object') return;
  state.q = typeof saved.q === 'string' ? saved.q : '';
  state.keys = new Set(Array.isArray(saved.keys) ? saved.keys.filter((k) => typeof k === 'string').map((k) => k.trim()).filter(Boolean) : []);
  state.mode = saved.mode === 'any' ? 'any' : 'all';
}

export const hub = createHub({ warn: (...args) => console.warn('[recipe-bank]', ...args) });

/** Dispatch `rb:<name>` on document. Feature modules listen with rb.on(name, fn). */
export function emit(name, detail = {}) {
  document.dispatchEvent(new CustomEvent(`rb:${name}`, { detail }));
}

/** The element of a named mount point in the current view, or null. */
export function mount(name, root = document) {
  const id = MOUNTS[name];
  return id ? root.querySelector(`#${id}`) : null;
}

const phoneQuery = matchMedia(`(max-width: ${BREAKPOINTS.tablet - 0.02}px)`);
export const isPhone = () => phoneQuery.matches;
export const onPhoneChange = (fn) => phoneQuery.addEventListener('change', fn);
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  next: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  print: '<path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="6"/>',
  pot: '<path d="M4 11h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM2 11h20M9 7c0-1 1-1.5 1-3M14 7c0-1 1-1.5 1-3"/>',
  external: '<path d="M14 5h5v5M19 5l-8 8M11 7H6a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-5"/>',
  alert: '<path d="M12 4 2.5 20h19zM12 10v4m0 3v.01"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M12 8h7.9M12 12h9M12 16h7.9"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  rows: '<rect x="4" y="5" width="16" height="5" rx="1.5"/><rect x="4" y="14" width="16" height="5" rx="1.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  week: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M12 13v4M10 15h4"/>',
};

/** Inline SVG icon markup (decorative: always aria-hidden). */
export function icon(name) {
  const fill = name === 'play' ? ' icon-fill' : '';
  return `<svg class="icon${fill}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
}

export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}

/** Copy text to the clipboard and confirm with a toast. Falls back to a prompt the reader can copy from. */
export async function copy(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    prompt('Copy this:', text);
  }
}

export function renderStats() {
  const n = waiting(state.queue, { failed: false }).length; // a failed video stays in the list, but is not waiting
  $('#stats').textContent = statsLine(state.recipes.length, n);
}

/** Add the entry the server just queued. */
export function addQueued(entry, at = Date.now()) {
  if (!queue.some((q) => q.id === entry.id)) queue.push(entry);
  added.set(entry.id, { entry, at });
}

/** Show a queue that was read, live or from the saved copy. `at`: the time it speaks for (ms), null when unknown. */
export function readQueue(list, at) {
  state.queue = keepAdded(list ?? [], added, at);
}

/** Recipes for these videos were saved: the server took their entries out of the queue, so no older copy shows them. */
export function finishQueued(videos) {
  const keys = new Set(videos.map((v) => videoKey(v)).filter(Boolean));
  const done = (entry) => keys.has(videoKey(entry.video));
  for (const [id, { entry }] of added) if (done(entry)) added.delete(id);
  queue = queue.filter((q) => !done(q));
}

/**
 * Remove a queued video: it leaves the screen at once, and the server hears of it when the Undo time is over (or
 * the page closes). `redraw` shows the queue again on the page the reader is on by then: after an Undo it gets the
 * id to point at, after a failed DELETE nothing. Returns false when the entry is not there.
 */
export function removeQueued(id, redraw = () => {}) {
  const entry = state.queue.find((q) => q.id === id);
  if (!entry) return false;
  const removal = { video: entry.video, sent: null };
  const putBack = (focusId) => {
    removed.delete(id);
    renderStats();
    // Back on one of the entry's own pages meanwhile, which says it is gone: let the router draw it again. Compared as a
    // route, not as text, so a hand-typed "#/q/<id>/" or "#/q/<id>?…" counts too.
    const at = parseRoute(location.hash, ['new']);
    if ((at.name === 'queue' && at.id === id) || (at.name === 'new' && at.param === id)) window.dispatchEvent(new Event('hashchange'));
    else redraw(focusId);
  };
  removal.send = () => (removal.sent ??= deleteQueued(id).then((ok) => {
    if (ok) return;
    putBack();
    toast('Could not remove it');
  }));
  removed.set(id, removal);
  renderStats();
  removal.endUndo = undoToast(`Removed from the queue: ${entry.title ?? entry.video.url}`, {
    undo: () => putBack(id),
    commit: removal.send,
  });
  return true;
}

/** DELETE the entry on the server. Resolves to true when it is gone. */
async function deleteQueued(id) {
  try {
    // The server refuses writes that are not JSON (server.mjs writeRefusal), DELETE included.
    const res = await fetch(`/api/queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      keepalive: true, // it is also sent when the page closes
    });
    return res.ok || res.status === 404; // 404: something else removed it already
  } catch {
    return false;
  }
}

/**
 * Before `video` is queued (again): finish its removal, or the server still has it and answers 409. Resolves when
 * the DELETE is answered; null when there is nothing to wait for. A short link can be any video, so it waits for all.
 */
export function finishRemoval(video) {
  if (!video) return null;
  const shortLink = !video.id && video.platform !== 'web';
  const same = [...removed.values()].filter((r) => shortLink || videoKey(r.video) === videoKey(video));
  if (!same.length) return null;
  return Promise.all(same.map((r) => {
    r.endUndo(); // sends it, if Undo is still open
    return r.send();
  }));
}

// ---------- kitchen timers ----------
// A step that states a duration in figures gets a chip (timerChips; the parsing is durations() in /lib/format.mjs).
// A timer is kept in memory and saved under rb:timers as the moment it ends (lib/timers.mjs), so a reload, a closed tab
// or a sleeping phone does not stop it; restoreTimers() brings it back at boot, once the recipes are loaded.
// Every chip with the same key shows the same timer, so the recipe page and cook mode stay in step.
const timers = new Map(); // key → { ends, label, where, title, done, late, unsaved? }
let timerTick = null;
let pruneLater = null; // the one timeout for the next finished timer to leave, while the half-second clock is off
let audio = null;
let restored = false;

/**
 * Timer chips for the durations a step states. `scope` makes the keys unique ("<recipe id>:<name of the step>",
 * stepNames() in /lib/catalog.mjs), so after an edit a timer is on its own step or on none, never on another;
 * `where` ("Step 3") is shown when the timer is listed away from its step.
 */
export function timerChips(scope, text, where = '') {
  return durations(text).map((d, i) =>
    `<button type="button" class="timer" data-timer="${esc(`${scope}:${i}`)}" data-seconds="${d.seconds}" data-label="${esc(d.label)}" data-where="${esc(where)}" data-state="idle">${icon('timer')}<span class="sr-only" data-timer-say>Start a timer: ${esc(spokenUnits(d.label))}</span><span data-timer-text aria-hidden="true">${esc(d.label)}</span></button>`).join('');
}

/** Said once under the steps that have a timer, and in cook mode: the browser rings nothing for a page that is not open. */
export const TIMER_NOTE = 'A timer rings only while this page is open on the screen.';

/** What a screen reader hears before the time. The drawn text is hidden from it, so "10 min" is said once, as "10 minutes". */
const TIMER_SAY = { idle: 'Start a timer: ', running: 'Stop the timer. Time left: ', done: 'Timer finished. Clear it: ' };

/** True while a timer counts down. */
export const timersRunning = () => [...timers.values()].some((t) => !t.done);

/** A timer's recipe title (a recipe that is gone keeps the title it was started with) and its step, as the step is numbered now. */
function timerSite(key, where) {
  const id = key.slice(0, key.indexOf(':'));
  const r = state.recipes.find((x) => x.id === id);
  // The step's number in the recipe as it is now; a step that is no longer there keeps the one it had.
  const n = r ? stepNames(r).indexOf(key.slice(id.length + 1, key.lastIndexOf(':'))) : -1;
  return { id, title: r?.title ?? timers.get(key)?.title ?? '', step: n < 0 ? where : where.replace(/\d+$/, n + 1) };
}

/** The step a timer is for, and its recipe too unless that one is on screen: two can be on the stove at once. */
function timerPlace(key, where) {
  const { id, title, step } = timerSite(key, where);
  const route = parseRoute(location.hash);
  return [route.name === 'recipe' && route.id === id ? '' : title, step].filter(Boolean).join(' · ');
}

// ---------- saving ----------
// Storage may be blocked or damaged, and another tab may write to it: it is read afresh before every change, and a
// failed save never stops a timer.

/** The stored list, [] when nothing or something damaged is there, or null when storage cannot be read at all. */
function savedTimers() {
  try {
    const raw = localStorage.getItem(TIMERS_KEY);
    if (raw == null) return [];
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list : []; // "null" is damaged text, not blocked storage
    } catch {
      return [];
    }
  } catch {
    return null;
  }
}

/** The stored list for a claim: [] when nothing is stored, null when storage is blocked or its text is damaged. */
function claimableTimers() {
  try {
    const text = localStorage.getItem(TIMERS_KEY);
    if (text == null) return [];
    const raw = JSON.parse(text);
    return Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

function saveTimers(list) {
  try {
    localStorage.setItem(TIMERS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Memory follows the stored list (a timer that could not be saved stays besides). */
function adoptTimers(list, now = Date.now()) {
  const next = mergeTimers(timers, readTimers(list, now));
  timers.clear();
  for (const [k, t] of next) timers.set(k, t);
}

/** Start (`t` given) or clear (null) one timer, in storage and in memory. Returns why it was refused, or null. */
function commitTimer(key, t) {
  const now = Date.now();
  const raw = savedTimers();
  const base = raw == null ? serializeTimers(timers) : serializeTimers(mergeTimers(timers, readTimers(raw, now)));
  const { list, refused } = changeTimers(base, key, t, now);
  if (refused) return refused;
  if (raw != null && saveTimers(list)) {
    // A cleared timer leaves memory first: one that could not be saved before would otherwise be merged back.
    if (t == null) timers.delete(key);
    adoptTimers(list, now);
  } else {
    const kept = readTimers(list, now).get(key);
    if (kept) timers.set(key, { ...kept, unsaved: true });
    else timers.delete(key);
  }
  return null;
}

/**
 * Write "told" for a timer's end. True for the one page that wrote it first: only that one rings. A timer that is no
 * longer in readable storage was cancelled or pruned by another tab: it does not ring, and leaves this page too.
 */
function claimEnding(key, late) {
  if (timers.get(key)?.unsaved) return true; // it could not be saved: only this page knows it
  const raw = claimableTimers();
  if (raw == null) return true; // storage is blocked or damaged: nobody else can tell
  const { list, won } = claimEnd(raw, key, Date.now(), late);
  if (won) saveTimers(list);
  else if (!readTimers(raw).has(key)) timers.delete(key); // gone elsewhere, not just told elsewhere
  return won;
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

/** Forget the timers past their keep time (1 h after a ring, 24 h after a late one). */
function dropExpired(now) {
  const kept = pruneTimers(timers, now);
  for (const k of [...timers.keys()]) if (!kept.has(k)) timers.delete(k);
}

/** Bring every timer chip on the page in line with the running timers. Views call it after they render chips. */
export function paintTimers(now = Date.now()) {
  dropExpired(now); // a tab left open, or a phone that slept through the timeout, shows no expired chip
  // A tray lists the timers whose own chip is not on screen with it (another step in cook mode; the page
  // under the cook dialog does not count).
  for (const tray of $$('[data-timer-tray]')) {
    let keys;
    if (tray.dataset.headTimers !== undefined) {
      keys = orderTimers(timers, now); // the header lists every timer, wherever its chip is
    } else {
      const around = tray.closest('dialog') ?? document;
      const shown = new Set($$('[data-timer]', around).filter((el) => !el.closest('[data-timer-tray]')).map((el) => el.dataset.timer));
      keys = [...timers.keys()].filter((k) => !shown.has(k));
    }
    if (tray.dataset.keys === keys.join('|')) continue;
    tray.dataset.keys = keys.join('|');
    const focused = tray.contains(document.activeElement) ? document.activeElement.dataset.timer : null;
    tray.innerHTML = keys.map((k) => {
      const t = timers.get(k);
      // The header chip puts the time first and lets the place shorten (CSS), so the time is never the part that is cut.
      const place = tray.dataset.headTimers !== undefined ? '<span class="timer-place" data-timer-place></span>' : '';
      return `<button type="button" class="timer" data-timer="${esc(k)}" data-seconds="0" data-label="${esc(t.label)}" data-where="${esc(t.where)}">${icon('timer')}<span class="sr-only" data-timer-say></span><span data-timer-text aria-hidden="true"></span>${place}</button>`;
    }).join('');
    // The focused timer was redrawn, or has just left the tray: back to it, or on to Next.
    if (focused != null) {
      const kept = $$('[data-timer]', tray).find((el) => el.dataset.timer === focused);
      if (kept) kept.focus();
      else if (tray.closest('dialog')) $('#cook-next')?.focus();
      else view.focus({ preventScroll: true }); // a plain focus() would scroll the page to the top
    }
  }
  for (const el of $$('[data-timer]')) {
    const t = timers.get(el.dataset.timer);
    const state = !t ? 'idle' : t.done ? 'done' : 'running';
    const left = t ? Math.max(0, Math.ceil((t.ends - now) / 1000)) : 0;
    const tray = el.closest('[data-timer-tray]');
    const place = tray ? timerPlace(el.dataset.timer, el.dataset.where) : '';
    const time = state === 'idle' ? el.dataset.label : state === 'running' ? mmss(left) : `${el.dataset.label} done`;
    el.dataset.state = state;
    if (tray?.dataset.headTimers !== undefined) {
      // Header: "34:56 · Pasta Bake · step 2", the place last and shortened by CSS; the text stays whole for a screen reader.
      setText(el.querySelector('[data-timer-say]'), TIMER_SAY[state] + spokenUnits(time));
      setText(el.querySelector('[data-timer-text]'), time);
      // The leading space keeps time and place apart for a screen reader; CSS drops it at the start of the span.
      setText(el.querySelector('[data-timer-place]'), place ? ` · ${place.replace(/(^|· )Step /, '$1step ')}` : '');
    } else {
      const at = place ? `${place} · ` : '';
      setText(el.querySelector('[data-timer-say]'), TIMER_SAY[state] + at + spokenUnits(time));
      setText(el.querySelector('[data-timer-text]'), at + time);
    }
  }
}

// The sound needs an AudioContext made during a tap, so it is prepared when a timer starts.
function primeAudio() {
  try {
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!audio && Ctx) audio = new Ctx();
    audio?.resume?.()?.catch?.(() => {});
  } catch {
    audio = null;
  }
}

function beep() {
  try {
    if (!audio) return;
    const start = audio.currentTime;
    for (const at of [0, 0.35, 0.7]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.2, start + at);
      gain.gain.exponentialRampToValueAtTime(0.001, start + at + 0.25);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(start + at);
      osc.stop(start + at + 0.26);
    }
  } catch { /* no sound: the chip, the toast and the vibration still say it */ }
}

/** Say which timers have ended, as [key, timer] pairs: several at once when the phone slept through them. */
function timersDone(ended) {
  const message = `Timer done: ${ended.map(([key, t]) => {
    const place = timerPlace(key, t.where);
    return `${t.label}${place ? ` (${place})` : ''}`;
  }).join(', ')}`;
  toast(message);
  // Cook mode is a modal dialog, which covers the toast: it has its own live line.
  for (const live of $$('[data-timer-live]')) live.textContent = spokenUnits(message);
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ }
  beep();
}

function tickTimers() {
  const now = Date.now();
  dropExpired(now);
  // Read again before ringing: of two tabs, the one that writes "told" first rings.
  const ended = lateTimers(timers, now).map((k) => [k, timers.get(k)]);
  for (const [, t] of ended) t.done = true;
  const rings = ended.filter(([k]) => claimEnding(k, false));
  if (rings.length) timersDone(rings);
  paintTimers(now);
  const running = timersRunning();
  if (running && timerTick == null) timerTick = setInterval(tickTimers, 500);
  else if (!running && timerTick != null) {
    clearInterval(timerTick);
    timerTick = null;
  }
  // With nothing running there is no clock: one timeout takes the next finished timer away on time. Every change
  // comes through here, so it is cleared and set again each time.
  if (pruneLater != null) clearTimeout(pruneLater);
  pruneLater = null;
  const at = running ? null : nextPrune(timers);
  if (at != null) pruneLater = setTimeout(() => { pruneLater = null; tickTimers(); }, Math.max(0, at - now));
}

/** "Step 3" reads "step 3" after a recipe title; a part's name ("Sauce, step 3") stays as it is. */
const lowerFirst = (s) => s.replace(/^Step /, 'step ');

/**
 * Bring the saved timers back, once, in boot after the recipes are loaded (so a title and a step number can be named).
 * A timer that ended while the page was closed is told here, once, without sound: "Pasta Bake, step 2: 35 min ended 10
 * min ago". It stays in the header until it is tapped, or a day after its end.
 */
export function restoreTimers() {
  if (restored) return;
  restored = true;
  const now = Date.now();
  const raw = savedTimers();
  if (raw == null) return;
  adoptTimers(raw, now);
  const told = lateTimers(timers, now).filter((k) => {
    const t = timers.get(k);
    t.done = true;
    t.late = true;
    return claimEnding(k, true);
  });
  if (told.length) {
    const message = told.map((k) => {
      const t = timers.get(k);
      const { title, step } = timerSite(k, t.where);
      const place = title ? `${title}${step ? `, ${lowerFirst(step)}` : ''}` : step;
      return lateMessage(place, t.label, t.ends, now);
    }).join('. ');
    toast(message);
    for (const live of $$('[data-timer-live]')) live.textContent = spokenUnits(message);
  }
  tickTimers();
}

// Another tab changed the saved timers: follow it.
globalThis.addEventListener?.('storage', (e) => {
  if (e.key != null && e.key !== TIMERS_KEY) return;
  const raw = savedTimers();
  if (raw == null) return;
  adoptTimers(raw);
  tickTimers();
});

// After a reload the browser lets a page make sound only after a tap: any tap or click arms it, not only the one that
// starts a timer.
const armAudio = () => { if (timersRunning()) primeAudio(); };
document.addEventListener('pointerdown', armAudio);
document.addEventListener('click', armAudio);

// One listener for every chip: a tap starts an idle timer, stops a running one, clears a finished one.
document.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-timer]') : null;
  if (!el) return;
  const key = el.dataset.timer;
  if (timers.has(key)) {
    commitTimer(key, null);
  } else {
    const seconds = Number(el.dataset.seconds);
    if (!(seconds > 0)) return;
    const title = state.recipes.find((r) => r.id === key.slice(0, key.indexOf(':')))?.title ?? '';
    const refused = commitTimer(key, { ends: Date.now() + seconds * 1000, label: el.dataset.label ?? '', where: el.dataset.where ?? '', title, done: false });
    if (refused) {
      const message = refusalMessage(refused);
      toast(message);
      for (const live of $$('[data-timer-live]')) live.textContent = message; // cook mode covers the toast
      return;
    }
    primeAudio();
  }
  tickTimers();
});

/** A thumbnail that fails to load (offline, removed video) gives way to the drawn placeholder under it. */
document.addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement && e.target.closest('.card-media, .q-thumb')) e.target.hidden = true;
}, true);
