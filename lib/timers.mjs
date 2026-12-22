// Kitchen timers that survive a reload: the DOM-free half (public/ui/core.js draws the chips and keeps the clock).
// A timer is stored as the moment it ends, never as time left, so a reload, a closed tab or a sleeping phone cannot
// stretch it. Storage holds a convenience only: everything that comes back from it is checked here, and nothing here
// throws.
//
//   stored under TIMERS_KEY: [{ key, ends, label, where, title, done, late }]
//   key    "<recipe id>:<what the step says>:<n-th duration in the step>", the same on the recipe page and in cook mode
//   ends   epoch milliseconds
//   label  the duration as the step says it ("10-12 min"); where: "Step 3"; title: the recipe's title
//   done   true once the end was told (rung, or told late)
//   late   true when it was told late, after the page had been closed: it stays until tapped
//
// Two tabs share the key, so every change reads what is stored, changes ONE timer and writes the list back
// (changeTimers, claimEnd); a whole map is never written over the other tab's timers.

export const TIMERS_KEY = 'rb:timers';
/** At most this many timers; a further one is refused. */
export const MAX_TIMERS = 20;
/** A timer may end this far ahead at most (ms): "marinate 48 hours" is fine, a year is junk. */
export const MAX_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;
/** A timer that rang is forgotten this long after it ended (ms). */
export const KEEP_TOLD_MS = 60 * 60 * 1000;
/** A timer nobody has told yet, or one told late, stays this long after it ended (ms), or until it is tapped. */
export const KEEP_LATE_MS = 24 * 60 * 60 * 1000;

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*:[\s\S]+:\d{1,3}$/;
const LIMITS = { label: 40, where: 80, title: 120, key: 1000 };

/** Plain, single-line, bounded text (stored values are untrusted; the UI escapes them as well). */
function text(value, max) {
  if (typeof value !== 'string') return '';
  return [...value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

/** Is this a timer key the dashboard makes? */
export const isTimerKey = (key) => typeof key === 'string' && key.length <= LIMITS.key && KEY.test(key);

/** The recipe id a timer key belongs to, or null. */
export const timerRecipe = (key) => (isTimerKey(key) ? key.slice(0, key.indexOf(':')) : null);

/** One timer as it is kept in memory, or null when the input is not a usable timer. */
function cleanTimer(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const ends = typeof t.ends === 'number' ? t.ends : NaN;
  if (!Number.isFinite(ends) || ends <= 0) return null;
  const done = t.done === true;
  return {
    ends: Math.round(ends),
    label: text(t.label, LIMITS.label),
    where: text(t.where, LIMITS.where),
    title: text(t.title, LIMITS.title),
    done,
    late: done && t.late === true,
  };
}

/** How long after its end a timer is kept (ms). */
const keepFor = (t) => (t.late || !t.done ? KEEP_LATE_MS : KEEP_TOLD_MS);

/** Is this timer still worth keeping at `now`? */
export const timerKept = (t, now = Date.now()) => t.ends - now <= MAX_AHEAD_MS && now - t.ends <= keepFor(t);

/** The in-memory timers (a Map key -> timer) as the list to store. */
export function serializeTimers(timers) {
  const out = [];
  for (const [key, t] of timers ?? []) {
    const clean = isTimerKey(key) ? cleanTimer(t) : null;
    if (clean) out.push({ key, ...clean });
  }
  return out.slice(-MAX_TIMERS);
}

/**
 * Stored timers (whatever was parsed from storage) as a Map, at `now` (ms). Drops junk, keys the dashboard does not
 * make, duplicates (the last one wins), timers that end more than 7 days ahead and timers past their keep time. A
 * timer that ran out while the page was closed and was never told is KEPT, up to 24 h, with `done: false` and an end
 * in the past, so the caller can tell it (lateTimers).
 */
export function readTimers(raw, now = Date.now()) {
  const map = new Map();
  if (!Array.isArray(raw)) return map;
  for (const entry of raw.slice(-MAX_TIMERS * 3)) {
    if (!entry || typeof entry !== 'object' || !isTimerKey(entry.key)) continue;
    const t = cleanTimer(entry);
    if (!t || !timerKept(t, now)) continue;
    map.delete(entry.key); // a later duplicate moves to the end
    map.set(entry.key, t);
  }
  while (map.size > MAX_TIMERS) map.delete(map.keys().next().value);
  return map;
}

/** Drop what is past its keep time from a Map of timers (a new Map). */
export function pruneTimers(timers, now = Date.now()) {
  return new Map([...timers].filter(([, t]) => timerKept(t, now)));
}

/** The first moment (ms) a timer in the Map is past its keep time, or null when there is none: when to prune next. */
export function nextPrune(timers) {
  let at = null;
  for (const [, t] of timers ?? []) {
    const gone = t.ends + keepFor(t) + 1;
    if (at == null || gone < at) at = gone;
  }
  return at;
}

/** What to tell the reader when changeTimers() refused: one plain sentence for each reason. */
export function refusalMessage(refused) {
  if (refused === 'many') return `Only ${MAX_TIMERS} timers at once. Clear one first.`;
  if (refused === 'far') return 'That is too far ahead for a timer.';
  return 'This timer could not be started.';
}

/**
 * Start (`timer` given) or clear (`timer` null) ONE timer on top of what is stored: read, change that key, return the
 * list to write. `{ list, refused }`: `refused` is 'many' (a 21st timer), 'far' (more than 7 days ahead) or 'bad'
 * (not a usable timer), and then `list` is the stored list unchanged.
 */
export function changeTimers(raw, key, timer, now = Date.now()) {
  const map = readTimers(raw, now);
  const same = () => ({ list: serializeTimers(map), refused: null });
  if (timer == null) {
    map.delete(key);
    return same();
  }
  const clean = isTimerKey(key) ? cleanTimer(timer) : null;
  if (!clean) return { ...same(), refused: 'bad' };
  if (clean.ends - now > MAX_AHEAD_MS) return { ...same(), refused: 'far' };
  if (!map.has(key) && map.size >= MAX_TIMERS) return { ...same(), refused: 'many' };
  map.delete(key);
  map.set(key, clean);
  return { list: serializeTimers(map), refused: null };
}

/**
 * Say that a timer's end has been told. `{ list, won }`: `won` is true for the caller that writes "told" first, and
 * only that one rings; a timer that is gone or already told is not won. `late` marks one told after the page was
 * closed, which then stays until it is tapped.
 */
export function claimEnd(raw, key, now = Date.now(), late = false) {
  const map = readTimers(raw, now);
  const t = map.get(key);
  if (!t || t.done) return { list: serializeTimers(map), won: false };
  t.done = true;
  t.late = late;
  return { list: serializeTimers(map), won: true };
}

/**
 * Bring memory in line with what is stored (another tab changed it): the stored timers win, and a timer that
 * could not be saved (`unsaved`) is kept besides.
 */
export function mergeTimers(memory, stored) {
  const out = new Map(stored);
  for (const [key, t] of memory ?? []) if (t.unsaved && !out.has(key)) out.set(key, t);
  return out;
}

/** The keys of timers that have ended and were never told, oldest end first. */
export const lateTimers = (timers, now = Date.now()) =>
  [...timers].filter(([, t]) => !t.done && now >= t.ends).sort((a, b) => a[1].ends - b[1].ends).map(([key]) => key);

/** "just now", "10 min ago", "2 h 5 min ago": how long ago `ends` was, at `now`. */
export function endedAgo(ends, now = Date.now()) {
  const min = Math.floor(Math.max(0, now - ends) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return `${h} h${rest ? ` ${rest} min` : ''} ago`;
}

/** "Pasta Bake, step 2: 35 min ended 10 min ago". `place` is the recipe and step; `label` the duration. */
export const lateMessage = (place, label, ends, now = Date.now()) =>
  `${place ? `${place}: ` : ''}${label || 'Timer'} ended ${endedAgo(ends, now)}`;

/** What a timer shows at `now`: 'running' (time left in whole seconds, rounded up) or 'done'. */
export function timerState(t, now = Date.now()) {
  if (!t) return { state: 'idle', left: 0 };
  if (t.done || now >= t.ends) return { state: 'done', left: 0 };
  return { state: 'running', left: Math.max(0, Math.ceil((t.ends - now) / 1000)) };
}

/** The order the header lists timers in: running first, soonest end first, then finished ones, newest first. Keys. */
export function orderTimers(timers, now = Date.now()) {
  const list = [...(timers ?? [])].map(([key, t]) => ({ key, t, running: timerState(t, now).state === 'running' }));
  list.sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1;
    return a.running ? a.t.ends - b.t.ends : b.t.ends - a.t.ends;
  });
  return list.map((x) => x.key);
}
