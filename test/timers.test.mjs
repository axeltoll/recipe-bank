// Kitchen timers that survive a reload: the pure half, lib/timers.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIMERS_KEY, MAX_TIMERS, isTimerKey, timerRecipe, readTimers, serializeTimers, changeTimers, claimEnd, mergeTimers,
  lateTimers, endedAgo, lateMessage, timerState, orderTimers,
} from '../lib/timers.mjs';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const timer = (ends, extra = {}) => ({ ends, label: '35 min', where: 'Step 2', title: 'Pasta Bake', done: false, ...extra });
const entry = (key, ends, extra = {}) => ({ key, ...timer(ends, extra) });
const KEY = 'pasta-bake:Bake for 35 minutes.:0';

test('the key is the recipe id, what the step says and the number of the duration', () => {
  assert.equal(TIMERS_KEY, 'rb:timers');
  for (const key of [KEY, 'a:b: c:d:1', 'a1:["x",1]:12']) assert.equal(isTimerKey(key), true, key);
  for (const key of ['', 'x', 'Pasta:x:0', 'a:b', 'a:b:c', 'a:x:0000', '__proto__:x:0', 'a b:x:0', null, 42, {}, `a:${'x'.repeat(1000)}:0`]) {
    assert.equal(isTimerKey(key), false, String(key));
  }
  assert.equal(timerRecipe(KEY), 'pasta-bake');
  assert.equal(timerRecipe('nope'), null);
});

test('a timer that ended 3 hours ago and was never told is kept, and told', () => {
  const stored = JSON.parse(JSON.stringify([entry(KEY, NOW - 3 * H)]));
  const back = readTimers(stored, NOW);
  assert.deepEqual([...back.keys()], [KEY], 'the old version dropped everything that ended over an hour ago');
  assert.deepEqual(lateTimers(back, NOW), [KEY]);
  assert.equal(readTimers([entry(KEY, NOW - 23 * H)], NOW).size, 1);
  assert.equal(readTimers([entry(KEY, NOW - 25 * H)], NOW).size, 0, 'a day after its end it is let go');
});

test('a timer that was told goes an hour after its end, one told late stays until tapped or a day', () => {
  assert.equal(readTimers([entry(KEY, NOW - 59 * MIN, { done: true })], NOW).size, 1);
  assert.equal(readTimers([entry(KEY, NOW - 61 * MIN, { done: true })], NOW).size, 0);
  const late = entry(KEY, NOW - 5 * H, { done: true, late: true });
  assert.equal(readTimers([late], NOW).size, 1);
  assert.equal(readTimers([late], NOW).get(KEY).late, true);
  assert.equal(readTimers([entry(KEY, NOW - 25 * H, { done: true, late: true })], NOW).size, 0);
  assert.equal(readTimers([entry(KEY, NOW - 5 * H, { late: true })], NOW).get(KEY).late, false, 'late only goes with told');
  assert.deepEqual(lateTimers(readTimers([late], NOW), NOW), [], 'told: not told again');
});

test('two writers keep both timers: a change is one key on top of what is stored', () => {
  const other = 'rice:Rest for 5 minutes.:0';
  let stored = changeTimers([], KEY, timer(NOW + 10 * MIN), NOW).list; // tab A
  stored = changeTimers(stored, other, timer(NOW + 5 * MIN, { title: 'Plain rice' }), NOW).list; // tab B, from what it read
  assert.deepEqual(stored.map((t) => t.key), [KEY, other]);
  stored = changeTimers(stored, KEY, null, NOW).list; // A clears its own
  assert.deepEqual(stored.map((t) => t.key), [other]);
  stored = changeTimers(stored, KEY, timer(NOW + 10 * MIN), NOW).list;
  assert.deepEqual(stored.map((t) => t.key).sort(), [KEY, other].sort());
});

test('only the first to write "told" wins', () => {
  const stored = [entry(KEY, NOW - MIN)];
  const first = claimEnd(stored, KEY, NOW);
  assert.equal(first.won, true);
  assert.equal(first.list[0].done, true);
  assert.equal(claimEnd(first.list, KEY, NOW).won, false, 'the second one read it back as told');
  assert.equal(claimEnd([], KEY, NOW).won, false, 'a timer that was cleared is not rung');
  assert.equal(claimEnd(stored, KEY, NOW, true).list[0].late, true);
});

test('48 hours ahead is accepted, 8 days are refused', () => {
  assert.equal(changeTimers([], KEY, timer(NOW + 48 * H), NOW).refused, null);
  assert.equal(changeTimers([], KEY, timer(NOW + 7 * D), NOW).refused, null);
  const far = changeTimers([entry('a:b:0', NOW + MIN)], KEY, timer(NOW + 8 * D), NOW);
  assert.equal(far.refused, 'far');
  assert.deepEqual(far.list.map((t) => t.key), ['a:b:0'], 'what was stored is unchanged');
  assert.equal(readTimers([entry(KEY, NOW + 8 * D)], NOW).size, 0, 'and stored it is junk');
});

test('the 21st timer is refused, a change to one of the 20 is not', () => {
  let list = [];
  for (let n = 0; n < MAX_TIMERS; n++) list = changeTimers(list, `pasta-bake:step ${n}:0`, timer(NOW + MIN), NOW).list;
  assert.equal(list.length, 20);
  const more = changeTimers(list, KEY, timer(NOW + MIN), NOW);
  assert.equal(more.refused, 'many');
  assert.equal(more.list.length, 20);
  assert.equal(changeTimers(list, 'pasta-bake:step 3:0', timer(NOW + 9 * MIN), NOW).refused, null);
  assert.equal(changeTimers(list, 'pasta-bake:step 3:0', null, NOW).list.length, 19);
  assert.equal(readTimers(Array.from({ length: 30 }, (_, n) => entry(`a:s${n}:0`, NOW + MIN)), NOW).size, 20);
});

test('junk and wrong types in storage are dropped, and never throw', () => {
  for (const raw of [null, undefined, 'x', 7, {}, true, [[]], [null], ['x'], [[1, 2]]]) {
    assert.equal(readTimers(raw, NOW).size, 0, JSON.stringify(raw));
  }
  const junk = [
    entry(KEY, NOW + MIN), // the one good timer
    entry('Bad Key', NOW + MIN),
    entry('__proto__:x:0', NOW + MIN),
    { key: 'a:x:0', ends: '99999999999999' },
    { key: 'a:x:1', ends: NaN },
    { key: 'a:x:2', ends: null },
    { key: 'a:x:3', ends: -5 },
    { key: 'a:x:4', ends: [NOW + MIN] },
    { key: ['a:x:5'], ends: NOW + MIN },
    { key: 'a:x:6', ends: NOW + MIN, label: { toString: 1 }, where: 5, title: ['x'], done: 'yes' },
  ];
  const back = readTimers(JSON.parse(JSON.stringify(junk)), NOW);
  assert.deepEqual([...back.keys()], [KEY, 'a:x:6']);
  assert.deepEqual(back.get('a:x:6'), { ends: NOW + MIN, label: '', where: '', title: '', done: false, late: false }, 'wrong types become empty text, "yes" is not done');
  assert.equal(readTimers([entry(KEY, NOW + MIN, { label: 'x'.repeat(500), title: 'a\nb\u0000c' })], NOW).get(KEY).label.length, 40);
  assert.equal(readTimers([entry(KEY, NOW + MIN, { title: 'a\nb\u0000c' })], NOW).get(KEY).title, 'a b c');
  assert.equal(changeTimers([], KEY, { ends: 'soon' }, NOW).refused, 'bad');
  assert.equal(changeTimers([], 'nope', timer(NOW + MIN), NOW).refused, 'bad');
  assert.deepEqual(serializeTimers(new Map([['nope', timer(NOW)], [KEY, timer(NOW + MIN)]])).map((t) => t.key), [KEY]);
});

test('pruneTimers drops what is past its keep time and nothing else', async () => {
  const { pruneTimers } = await import('../lib/timers.mjs');
  const m = new Map([
    ['a:told-fresh:0', timer(NOW - 30 * MIN, { done: true })],
    ['a:told-old:0', timer(NOW - 61 * MIN, { done: true })],
    ['a:late-kept:0', timer(NOW - 23 * H, { done: true, late: true })],
    ['a:late-old:0', timer(NOW - 25 * H, { done: true, late: true })],
    ['a:running:0', timer(NOW + 5 * MIN)],
    ['a:far:0', timer(NOW + 8 * D)],
  ]);
  assert.deepEqual([...pruneTimers(m, NOW).keys()], ['a:told-fresh:0', 'a:late-kept:0', 'a:running:0']);
  assert.equal(m.size, 6, 'a new map, the old one is not changed');
});

test('nextPrune is the first moment a timer is past its keep time: 1 h after a ring, 24 h after a late one', async () => {
  const { nextPrune, pruneTimers } = await import('../lib/timers.mjs');
  assert.equal(nextPrune(new Map()), null, 'nothing kept, nothing to wait for');
  const told = timer(NOW - 30 * MIN, { done: true });
  const late = timer(NOW - 10 * MIN, { done: true, late: true });
  assert.equal(nextPrune(new Map([['a:told:0', told]])), told.ends + H + 1);
  assert.equal(nextPrune(new Map([['a:late:0', late]])), late.ends + D + 1);
  assert.equal(nextPrune(new Map([['a:late:0', late], ['a:told:0', told]])), told.ends + H + 1, 'the earliest one');
  const m = new Map([['a:told:0', told]]);
  const at = nextPrune(m);
  assert.equal(pruneTimers(m, at - 1).size, 1, 'still kept a moment before');
  assert.equal(pruneTimers(m, at).size, 0, 'gone at that moment');
});

test('a timer that could not be saved survives a merge with what is stored', () => {
  const memory = new Map([[KEY, { ...timer(NOW + MIN), unsaved: true }], ['a:gone:0', timer(NOW + MIN)]]);
  const stored = readTimers([entry('b:x:0', NOW + MIN)], NOW);
  assert.deepEqual([...mergeTimers(memory, stored).keys()], ['b:x:0', KEY], 'cleared elsewhere: gone; unsaved: kept');
});

test('"ended 10 min ago" in words', () => {
  assert.equal(endedAgo(NOW, NOW), 'just now');
  assert.equal(endedAgo(NOW - 59_000, NOW), 'just now');
  assert.equal(endedAgo(NOW - 10 * MIN, NOW), '10 min ago');
  assert.equal(endedAgo(NOW - 60 * MIN, NOW), '1 h ago');
  assert.equal(endedAgo(NOW - 3 * H - 5 * MIN, NOW), '3 h 5 min ago');
  assert.equal(lateMessage('Pasta Bake, step 2', '35 min', NOW - 10 * MIN, NOW), 'Pasta Bake, step 2: 35 min ended 10 min ago');
  assert.equal(lateMessage('', '35 min', NOW, NOW), '35 min ended just now');
});

test('state and order: running first, soonest end first, then finished ones, newest first', () => {
  const m = new Map([['a:1:0', timer(NOW - 5 * MIN, { done: true })], ['a:2:0', timer(NOW + 9 * MIN)], ['a:3:0', timer(NOW + 2 * MIN)], ['a:4:0', timer(NOW - MIN, { done: true })]]);
  assert.deepEqual(orderTimers(m, NOW), ['a:3:0', 'a:2:0', 'a:4:0', 'a:1:0']);
  assert.deepEqual(timerState(m.get('a:3:0'), NOW), { state: 'running', left: 120 });
  assert.deepEqual(timerState(m.get('a:3:0'), NOW + 2 * MIN), { state: 'done', left: 0 });
  assert.deepEqual(timerState(undefined, NOW), { state: 'idle', left: 0 });
});

// ---------- the wiring, read from the files ----------
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '..');
const read = (...p) => readFile(join(ROOT, ...p), 'utf8');

test('boot restores the timers after the recipes are loaded, and only there', async () => {
  const app = await read('public', 'app.js');
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('setupTheme();'));
  const loaded = boot.indexOf('await load(');
  assert.ok(loaded >= 0 && loaded < boot.indexOf('restoreTimers()'), 'after load');
  assert.equal([...app.matchAll(/restoreTimers\(\)/g)].length, 1);
  const core = await read('public', 'ui', 'core.js');
  assert.doesNotMatch(core, /^restoreTimers\(\)/m, 'not when the module loads');
});

test('the header tray, the shell, the offline wait and the rule-8 text are wired', async () => {
  const html = await read('public', 'index.html');
  assert.match(html, /<div class="timer-tray head-timers" id="head-timers"[^>]*data-timer-tray[^>]*data-head-timers><\/div>/);
  const css = await read('public', 'styles.css');
  assert.match(css, /\.head-timers \.timer:focus-visible \{[^}]*outline-offset: -2px;[^}]*box-shadow: none/, 'the scrolling row does not clip the focus ring');
  assert.match(css.slice(css.indexOf('@media print')), /\.timer-note[^{]*\{ display: none !important/, 'print leaves the note out');
  assert.match(css, /:root:has\(\.head-timers:not\(:empty\)\) \{ --head-h: calc\(var\(--nav-h\) \+ var\(--tap\)/, 'the sticky header grows by the tray row');
  assert.match(css, /:root:has\(\.head-timers:not\(:empty\)\) \{ --head-h: calc\(64px/, 'and not at desktop, where it shares the row');
  assert.match(await read('public', 'sw.js'), /'\/lib\/timers\.mjs'/);
  // v19 brought lib/timers.mjs; later merges bump it further, so this asks for v19 or later, not an exact number.
  const version = Number(/const VERSION = 'v(\d+)'/.exec(await read('public', 'sw.js'))?.[1]);
  assert.ok(version >= 19, `the worker is v19 or later, not v${version}`);
  assert.match(await read('public', 'ui', 'offline.js'), /reloadOnNewWorker\(navigator\.serviceWorker, \{ busy: timersRunning, starting \}\)/);
  const core = await read('public', 'ui', 'core.js');
  assert.match(core, /TIMER_NOTE = 'A timer rings only while this page is open on the screen\.'/);
  assert.match(await read('public', 'ui', 'recipe.js'), /class="timer-note">\$\{TIMER_NOTE\}/);
  assert.match(await read('public', 'ui', 'cook.js'), /id="cook-timer-note" hidden>\$\{TIMER_NOTE\}/);
});
