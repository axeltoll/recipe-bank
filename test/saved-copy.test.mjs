import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { firstAnswer, lateAction, savedLine, sameData, STAMP, WAIT_MS } from '../lib/saved-copy.mjs';
// Exports added after the first release of the saved copy are read from here, so a missing one fails only its own test.
import * as savedCopy from '../lib/saved-copy.mjs';

const ROOT = resolve(import.meta.dirname, '..');

/** A clock by hand: the timer fires when the test says so. */
function clock() {
  const timers = [];
  return {
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1; },
    clearTimer: (i) => { if (timers[i]) timers[i].cleared = true; },
    fire: async () => { for (const t of timers) if (!t.cleared) await t.fn(); },
    timers,
  };
}
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise((r) => setImmediate(r));
const COPY = { value: { recipes: ['old'] }, at: '2026-12-09T10:00:00.000Z' };

test('the wait is three seconds', async () => {
  const c = clock();
  firstAnswer({ ask: () => new Promise(() => {}), saved: async () => COPY, setTimer: c.setTimer, clearTimer: c.clearTimer });
  assert.equal(WAIT_MS, 3000);
  assert.equal(c.timers[0].ms, 3000);
});

test('a fast network answer is used, and the copy is never read', async () => {
  const c = clock();
  let read = 0;
  const got = await firstAnswer({ ask: async () => 'NET', saved: async () => { read += 1; return COPY; }, ...c });
  assert.deepEqual(got, { value: 'NET', copy: null, later: null });
  await c.fire();
  assert.equal(read, 0);
});

test('a slow network with a copy: after the wait the copy is drawn and the network goes on', async () => {
  const c = clock();
  const net = defer();
  const p = firstAnswer({ ask: () => net.promise, saved: async () => COPY, ...c });
  await c.fire();
  const got = await p;
  assert.deepEqual(got.value, COPY.value);
  assert.deepEqual(got.copy, { at: COPY.at });
  net.resolve('NET');
  assert.equal(await got.later, 'NET');
});

test('a slow network without a copy waits for the network, as today', async () => {
  const c = clock();
  const net = defer();
  let done = false;
  const p = firstAnswer({ ask: () => net.promise, saved: async () => null, ...c }).then((g) => { done = true; return g; });
  await c.fire();
  await tick();
  assert.equal(done, false, 'still waiting after the wait');
  net.resolve('NET');
  assert.deepEqual(await p, { value: 'NET', copy: null, later: null });
});

test('a network that fails with no copy fails the load; a copy that cannot be read counts as no copy', async () => {
  const c = clock();
  const net = defer();
  const p = firstAnswer({ ask: () => net.promise, saved: async () => { throw new Error('broken cache'); }, ...c });
  await c.fire();
  net.reject(new Error('API unavailable'));
  await assert.rejects(p, /API unavailable/);
  await assert.rejects(firstAnswer({ ask: async () => { throw new Error('x'); }, saved: async () => COPY, ...clock() }), /x/);
});

test('the network fails after the copy was shown: the copy stands and `later` rejects', async () => {
  const c = clock();
  const net = defer();
  const p = firstAnswer({ ask: () => net.promise, saved: async () => COPY, ...c });
  await c.fire();
  const got = await p;
  net.reject(new Error('offline'));
  await assert.rejects(got.later, /offline/);
});

test('an answer that arrives while the copy is being read wins', async () => {
  const c = clock();
  const net = defer();
  const read = defer();
  const p = firstAnswer({ ask: () => net.promise, saved: () => read.promise, ...c });
  const firing = c.fire();
  net.resolve('NET');
  await tick();
  read.resolve(COPY);
  await firing;
  assert.deepEqual(await p, { value: 'NET', copy: null, later: null });
});

test('late answers: equal and different are told apart', () => {
  const a = { recipes: [{ id: 'x' }], invalid: [], queue: [] };
  assert.ok(sameData(a, { recipes: [{ id: 'x' }], queue: [] }), 'a missing invalid list is an empty one');
  assert.ok(!sameData(a, { recipes: [{ id: 'y' }], invalid: [], queue: [] }));
  assert.ok(!sameData(a, { ...a, queue: [{ id: 'q' }] }));
});

test('savedLine: a date, today with the time, or no date', () => {
  const now = new Date(2026, 11, 13, 16, 30);
  assert.equal(savedLine(new Date(2026, 11, 9, 10, 0).toISOString(), now), 'Saved copy from 9 December.');
  assert.equal(savedLine(new Date(2026, 11, 13, 14, 5).toISOString(), now), 'Saved copy from today, 14:05.');
  assert.equal(savedLine(new Date(2025, 0, 2, 9, 0).toISOString(), now), 'Saved copy from 2 January 2025.');
  assert.equal(savedLine(null, now), 'Saved copy.');
  assert.equal(savedLine('not a date', now), 'Saved copy.');
});

// reload() and the recipe editor's onDisk() must never be handed the raced copy: only boot's first load races.
test('only the first load races; reload() and the editor wait for the network', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const calls = [...app.matchAll(/firstAnswer\(/g)];
  assert.equal(calls.length, 1, 'one place races');
  const load = app.slice(app.indexOf('async function load('), app.indexOf('// ---------- router'));
  assert.match(load, /if \(first\) \(\{ value, copy, later \} = await firstAnswer\(\{ ask, saved: readSaved \}\)\);\s*else value = await ask\(\);/, 'the race is the first load only');
  const reload = app.slice(app.indexOf('async function reload()'), app.indexOf('// ---------- the API'));
  assert.match(reload, /await load\(\);/);
  assert.doesNotMatch(reload, /first/);
  assert.match(app, /load\(\{ first: !booted && !featuresInstalled && loads === 0 \}\)/, 'boot is the one caller that asks for it');
  assert.equal([...app.matchAll(/await load\(\{/g)].length, 1);
  const editor = await readFile(join(ROOT, 'public', 'features', 'recipe-editor.mjs'), 'utf8');
  assert.doesNotMatch(editor, /firstAnswer|readSaved|caches\./, 'the editor never reads the saved copy');
  // It only refuses one: the marks tell it an answer is not the disk (onDisk, test/editor-form.test.mjs).
  const imports = [...editor.matchAll(/import \{([^}]*)\} from '[^']*saved-copy\.mjs'/g)].map((m) => m[1].trim());
  assert.deepEqual(imports, ['STAMP, FALLBACK'], 'from lib/saved-copy.mjs the editor takes only the two marks');
});

test('the stamp name is the one the worker writes', async () => {
  const sw = await readFile(join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.match(sw, new RegExp(`const STAMP = '${STAMP}'`));
});

test('the line is a status under the header, on every page', async () => {
  const html = await readFile(join(ROOT, 'public', 'index.html'), 'utf8');
  assert.match(html, /<\/header>\s*<p class="saved-copy" id="saved-copy" role="status" aria-live="polite"><\/p>\s*(?:<div [^>]*id="update-note"[^>]*><\/div>\s*)?<main/);
  const design = await readFile(join(ROOT, 'docs', 'design', 'DESIGN.md'), 'utf8');
  assert.match(design, /\| Saved copy \|/);
});

test('a stamped late answer keeps the line and offers nothing; an unstamped equal one hides it; a different one offers', () => {
  const shown = { recipes: [{ id: 'x' }], invalid: [], queue: [] };
  assert.equal(lateAction({ ...shown, savedAt: '2026-12-09T10:00:00.000Z' }, shown), 'keep', 'the same copy again is not news');
  assert.equal(lateAction({ recipes: [{ id: 'y' }], invalid: [], queue: [], savedAt: '2026-12-09T10:00:00.000Z' }, shown), 'keep', 'a stamped answer is never newer');
  assert.equal(lateAction({ ...shown, savedAt: null }, shown), 'hide');
  assert.equal(lateAction(shown, shown), 'hide');
  assert.equal(lateAction({ recipes: [], invalid: [], queue: [], savedAt: null }, shown), 'offer');
});

test('every load reads the stamp: first load, reload and the late answer decide the line from it', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  assert.match(app, /\.\.\.answerMarks\(r\.headers, q\.headers\)/, 'fetchData reads the marks of both answers');
  const load = app.slice(app.indexOf('async function load('), app.indexOf('// ---------- router'));
  const draw = app.slice(app.indexOf('function draw('), app.indexOf('/**\n * Read recipes and queue.'));
  assert.match(draw, /showLine\(data\.savedAt\);/, 'the plain path and a fast first answer both follow the stamp');
  assert.match(load, /if \(!copy\) \{\s*draw\(mine, value\);\s*return;/);
  assert.match(load, /lateAction\(saves\.onto\(fresh\), drawn, state\.queue\)/);
  assert.match(app, /showSavedCopy\(savedAt[^:]*\) : hideSavedCopy\(\)/);
  const reload = app.slice(app.indexOf('async function reload()'), app.indexOf('// ---------- the API'));
  assert.doesNotMatch(reload, /hideSavedCopy/, 'reload no longer hides the line itself');
});

// Offline use switched off while a weak-signal first load hangs: the worker has no cache and no network, and answers
// with its empty stand-in. That answer is not newer recipes: offering it would let Show empty the list.
test('the worker\'s empty stand-in is never offered as newer recipes', () => {
  const shown = { recipes: [{ id: 'x' }], invalid: [], queue: [] };
  const h = (o = {}) => new Headers(o);
  assert.equal(savedCopy.FALLBACK, 'x-rb-fallback');
  const marks = savedCopy.answerMarks(h({ 'x-rb-fallback': '1' }), h({ 'x-rb-fallback': '1' }));
  assert.deepEqual(marks, { savedAt: null, fallback: true });
  assert.equal(lateAction({ recipes: [], invalid: [], queue: [], ...marks }, shown), 'keep', 'Show can never empty the list');
  assert.equal(savedCopy.answerMarks(h(), h({ 'x-rb-fallback': '1' })).fallback, true, 'one stand-in is enough');
  assert.deepEqual(savedCopy.answerMarks(h(), h()), { savedAt: null, fallback: false }, 'two live answers');
  assert.equal(lateAction({ recipes: [], invalid: [], queue: [], savedAt: null, fallback: false }, shown), 'offer', 'a live empty list is news');
});

test('the stand-in mark is the one the worker writes', async () => {
  const sw = await readFile(join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.match(sw, /const FALLBACK = 'x-rb-fallback'/);
});

// The recipes answer came from the network but the queue answer is the worker's stored copy: the page shows a saved copy.
test('a stamped queue answer counts as a saved copy even when the recipes answer was live', () => {
  const h = (o = {}) => new Headers(o);
  const T = '2026-12-09T10:00:00.000Z';
  assert.deepEqual(savedCopy.answerMarks(h(), h({ 'x-rb-saved': T })), { savedAt: T, fallback: false });
  assert.equal(savedCopy.answerMarks(h({ 'x-rb-saved': T }), h({ 'x-rb-saved': '2026-12-01T10:00:00.000Z' })).savedAt, T, 'the recipes stamp first');
  assert.equal(savedCopy.answerMarks(h({ 'x-rb-saved': T }), h()).savedAt, T);
  assert.equal(savedCopy.answerMarks(h(), h()).savedAt, null);
  assert.equal(lateAction({ recipes: [], invalid: [], queue: [], ...savedCopy.answerMarks(h(), h({ 'x-rb-saved': T })) }, { recipes: [{ id: 'x' }] }), 'keep');
});

// A live region that is hidden and shown with its text in the same turn is often not read out (VoiceOver, NVDA with
// Firefox): it was not in the accessibility tree when the text arrived. Like #toast, the line is always there; empty,
// it takes no room.
test('the line stays in the accessibility tree: an empty line takes no room, its text is all that changes', async () => {
  const html = await readFile(join(ROOT, 'public', 'index.html'), 'utf8');
  assert.doesNotMatch(html.match(/<p class="saved-copy"[^>]*>/)[0], /hidden/, 'never hidden');
  const ui = await readFile(join(ROOT, 'public', 'ui', 'saved.js'), 'utf8');
  assert.doesNotMatch(ui, /\.hidden\b/, 'saved.js sets the text, never `hidden`');
  const css = await readFile(join(ROOT, 'public', 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /\.saved-copy\[hidden\]/);
  const screen = css.slice(0, css.indexOf('@media print'));
  assert.doesNotMatch(screen, /\.saved-copy[^{,]*\{[^}]*display:\s*none/, 'no rule takes it out of the tree on screen');
  const empty = screen.match(/\.saved-copy:empty\s*\{([^}]*)\}/);
  assert.ok(empty, 'an empty line has its own rule');
  assert.match(empty[1], /padding-block:\s*0/);
  assert.match(empty[1], /border-bottom-width:\s*0/);
});

// ---------- offline audit, 14 Dec ----------

// Offline use on, but the worker has neither the network nor a stored copy (the data part of its save failed). Its
// empty stand-in drawn as data showed an empty bank. Until the page has drawn its recipes once, it is a failed load
// and the page shows "Couldn't load the recipes" with Try again. Later loads keep the saved-copy rules (lateAction).
test('with no network and no saved copy the first load fails: the error state, not an empty bank', async () => {
  const h = (o = {}) => new Headers(o);
  assert.equal(typeof savedCopy.refuseStandIn, 'function');
  assert.throws(() => savedCopy.refuseStandIn(h({ 'x-rb-fallback': '1' })), 'the recipes stand-in is no answer');
  assert.doesNotThrow(() => savedCopy.refuseStandIn(h()), 'a live answer');
  assert.doesNotThrow(() => savedCopy.refuseStandIn(h({ 'x-rb-saved': '2026-12-09T10:00:00.000Z' })), 'a saved copy is drawn under its line');

  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const fetchData = app.slice(app.indexOf('async function fetchData('), app.indexOf('function apply('));
  assert.match(fetchData, /if \(strict\) refuseStandIn\(r\.headers\);/, 'only the recipes answer counts: an empty queue is fine');
  const load = app.slice(app.indexOf('async function load('), app.indexOf('// ---------- router'));
  assert.match(load, /const ask = \(\) => fetchData\(\{ strict: !booted \}\);/, 'until the page has drawn once: the first load and its Try again');
  assert.match(load, /await firstAnswer\(\{ ask, saved: readSaved \}\)\);\s*else value = await ask\(\);/);
});

// ---------- review, 14 Dec (R-O4) ----------

// After boot, reload() drew whatever came back: with no network and no stored copy, the worker's empty stand-in
// emptied the bank on screen. The part of an answer that is the stand-in now keeps what is on screen, and the line says
// "Saved copy." (no time: nothing on screen came from the network just now).
test('a reload answered by the stand-in keeps what is on screen and says it is a saved copy', async () => {
  const shown = { recipes: [{ id: 'x' }], invalid: [{ file: 'bad.json' }], queue: [{ id: 'q' }] };
  const keep = savedCopy.keepOnScreen;
  assert.equal(typeof keep, 'function');
  const live = { recipes: [{ id: 'y' }], invalid: [], queue: [], savedAt: null, fallback: false, standIn: { recipes: false, queue: false } };
  assert.equal(keep(live, shown), live, 'a live answer is drawn as it is');

  const none = { recipes: [], invalid: [], queue: [], savedAt: null, fallback: true, standIn: { recipes: true, queue: true } };
  const kept = keep(none, shown);
  assert.deepEqual([kept.recipes, kept.invalid], [shown.recipes, shown.invalid], 'never an empty bank');
  // state.queue hides entries whose removal still awaits Undo: assigned back, they would be lost. So a kept queue is
  // left out, and apply() leaves the page's queue as it is.
  assert.ok(!('queue' in kept), 'the queue on screen is left alone');
  assert.equal(savedLine(kept.savedAt), 'Saved copy.');

  // The queue came from the store, the recipes on screen are of unknown time: the queue's time is not theirs.
  const stamped = '2026-12-09T10:00:00.000Z';
  const other = keep({ ...none, savedAt: stamped, standIn: { recipes: true, queue: false }, stamps: { recipes: null, queue: stamped } }, shown, { recipes: null, queue: null });
  assert.equal(savedLine(other.savedAt), 'Saved copy.', 'no date that belongs to the queue');

  const queueOnly = { ...live, fallback: true, standIn: { recipes: false, queue: true } };
  const mixed = keep(queueOnly, shown);
  assert.deepEqual(mixed.recipes, live.recipes, 'a live recipes answer is drawn: a save just made shows');
  assert.ok(!('queue' in mixed), 'the queue on screen stays');
  // RR-2: the recipes came live, only the queue was kept: the line does not call them a saved copy.
  assert.equal(mixed.savedAt, null, 'live recipes are not labelled a saved copy');

  const T = '2026-12-09T10:00:00.000Z';
  assert.equal(keep({ ...none, savedAt: T, standIn: { recipes: false, queue: true }, stamps: { recipes: T, queue: null } }, shown).savedAt, T, 'the stamp of recipes that are drawn is kept');

  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const fetchData = app.slice(app.indexOf('async function fetchData('), app.indexOf('function apply('));
  assert.match(fetchData, /standIn: \{ recipes: r\.headers\.has\(FALLBACK\), queue: q\.headers\.has\(FALLBACK\) \}/);
  const draw = app.slice(app.indexOf('function draw('), app.indexOf('/**\n * Read recipes and queue.'));
  assert.match(draw, /const data = saves\.onto\(drawnLoad \? keepOnScreen\(answer, state, liveAt, overtaken\) : answer, liveAt\);[^}]*apply\(data\);[^}]*showLine\(data\.savedAt\);/);
  const apply = app.slice(app.indexOf('function apply('), app.indexOf('/** The copy the worker stored'));
  assert.match(apply, /if \('queue' in data\) readQueue\(data\.queue, liveAt\.queue\);/);
});

// ---------- review, 14 Dec (RR-3) ----------

// After boot, a reload with no network got the worker's stored copy, even one older than what the page had just read
// live: recipes on screen vanished under "Saved copy from <older time>". The page now notes, per part, when it last
// read it live (nextLiveAt). A stored copy older than that keeps the screen; a newer one is drawn as before.
test('a reload answered by a stored copy older than the screen keeps the screen; a newer copy is drawn', async () => {
  const keep = savedCopy.keepOnScreen;
  const next = savedCopy.nextLiveAt;
  assert.equal(typeof next, 'function');
  const shown = { recipes: [{ id: 'x' }, { id: 'added-at-ten' }], invalid: [], queue: [{ id: 'q' }] };
  const TEN = '2026-12-14T10:00:00.000Z';
  const liveAt = { recipes: Date.parse(TEN), queue: Date.parse(TEN) };
  const NINE = '2026-12-14T09:00:00.000Z';
  const stored = {
    recipes: [{ id: 'x' }], invalid: [], queue: [], savedAt: NINE, fallback: false,
    standIn: { recipes: false, queue: false }, stamps: { recipes: NINE, queue: NINE },
  };
  const kept = keep(stored, shown, liveAt);
  assert.deepEqual(kept.recipes, shown.recipes, 'nothing on screen vanishes');
  assert.ok(!('queue' in kept), 'the queue on screen is left alone');
  assert.equal(kept.savedAt, TEN, 'the line gives the time of what is on screen');

  const ELEVEN = '2026-12-14T11:00:00.000Z';
  const newer = { ...stored, savedAt: ELEVEN, stamps: { recipes: ELEVEN, queue: ELEVEN } };
  assert.equal(keep(newer, shown, liveAt), newer, 'a copy newer than the screen is drawn as today');
  assert.equal(keep(stored, shown, { recipes: null, queue: null }), stored, 'nothing known about the screen: drawn as today');
  assert.equal(keep(stored, shown), stored, 'no times given: drawn as today');
  const unknown = { ...stored, savedAt: 'unknown', stamps: { recipes: 'unknown', queue: null } };
  assert.deepEqual(keep(unknown, shown, liveAt).recipes, shown.recipes, 'a copy of unknown time is older than a live read');

  const asked = Date.parse(TEN) + 5000;
  const live = { recipes: [], invalid: [], queue: [], savedAt: null, fallback: false, askedAt: asked,
    standIn: { recipes: false, queue: false }, stamps: { recipes: null, queue: null } };
  assert.deepEqual(next(live, liveAt), { recipes: asked, queue: asked }, 'read live: the time it was asked');
  assert.deepEqual(next(newer, liveAt), { recipes: Date.parse(ELEVEN), queue: Date.parse(ELEVEN) }, 'a copy drawn: its stamp');
  assert.deepEqual(next(kept, liveAt), liveAt, 'a part kept on screen keeps its time');
  assert.deepEqual(next({ recipes: [], invalid: [], queue: [] }, liveAt), { recipes: null, queue: null }, 'the first load\'s copy: unknown');
  assert.deepEqual(next({ ...live, standIn: { recipes: false, queue: true } }, liveAt), { recipes: asked, queue: null }, 'an empty stand-in queue drawn before boot: unknown');

  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const fetchData = app.slice(app.indexOf('async function fetchData('), app.indexOf('function apply('));
  assert.match(fetchData, /const askedAt = Date\.now\(\);/);
  assert.match(fetchData, /stamps: \{ recipes: r\.headers\.get\(STAMP\), queue: q\.headers\.get\(STAMP\) \}/);
  const apply = app.slice(app.indexOf('function apply('), app.indexOf('/** The copy the worker stored'));
  assert.match(apply, /liveAt = nextLiveAt\(data, liveAt\);/, 'every answer drawn updates the times');
});

// ---------- review, 23 Dec ----------

// The late answer was asked for before the saved copy was drawn, so before anything the reader did since. What the
// reader did to the queue meanwhile is on the screen and not in the answer: that is not news, and Show may not undo it.
const V = { id: 'v', title: 'Just added' };
const Q = { id: 'q', title: 'Was there' };
const drawn = { recipes: [{ id: 'x' }], invalid: [], queue: [Q] };
const answer = (o = {}) => ({ recipes: [{ id: 'x' }], invalid: [], queue: [Q], savedAt: null, fallback: false, ...o });

test('a video added while the first answer is under way: the answer without it is not offered', () => {
  assert.equal(lateAction(answer(), drawn, [Q, V]), 'hide', 'only the added video differs');
  assert.equal(lateAction(answer({ queue: [Q, V] }), drawn, [Q, V]), 'hide', 'the server read the queue after the add');
  assert.equal(lateAction(answer({ recipes: [{ id: 'x' }, { id: 'y' }] }), drawn, [Q, V]), 'offer', 'new recipes are still news');
  assert.equal(lateAction(answer({ queue: [Q, { id: 'other' }] }), drawn, [Q, V]), 'offer', 'so is a video added elsewhere');
});

test('a video removed while the first answer is under way: the answer that still has it is not offered', () => {
  assert.equal(lateAction(answer(), drawn, []), 'hide');
  assert.equal(lateAction(answer({ queue: [] }), drawn, []), 'hide', 'the server read the queue after the removal');
  assert.equal(lateAction(answer({ queue: [] }), drawn, [Q]), 'offer', 'removed elsewhere: news');
});

test('a video added while newer recipes are on offer: Show draws them with the video', () => {
  assert.equal(typeof savedCopy.withAdded, 'function');
  const fresh = answer({ recipes: [{ id: 'x' }, { id: 'y' }], queue: [Q, { id: 'other' }] });
  const shown = savedCopy.withAdded(fresh, drawn.queue, [Q, V]);
  assert.deepEqual(shown.queue.map((q) => q.id), ['q', 'other', 'v']);
  assert.deepEqual(shown.recipes, fresh.recipes);
  assert.deepEqual(fresh.queue.map((q) => q.id), ['q', 'other'], 'the answer itself is not changed');
  assert.deepEqual(savedCopy.withAdded(answer({ queue: [Q, V] }), drawn.queue, [Q, V]).queue, [Q, V], 'never twice');
  assert.deepEqual(savedCopy.withAdded(answer({ queue: [] }), drawn.queue, [Q]).queue, [], 'analyzed elsewhere: it goes');
  // A removed entry stays in the list: the page hides it (state.queue) and Undo can still bring it back.
  assert.deepEqual(savedCopy.withAdded(answer(), drawn.queue, []).queue, [Q]);
});

test('Show draws the answer with what was added, and a reload takes the offer back before it asks', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const load = app.slice(app.indexOf('async function load('), app.indexOf('// ---------- router'));
  assert.match(load, /offerNewer\(\(\) => \{[^}]*apply\(saves\.onto\(withAdded\(fresh, drawn\.queue, state\.queue\)\)\);/);
  assert.doesNotMatch(load, /apply\(fresh\)/, 'never the bare answer');
  // A recipe saved in the editor, or an imported pack, ends in reload(). While it runs, or when it fails, the offered
  // answer is older than that save.
  const back = load.indexOf('withdrawOffer();');
  assert.ok(back > 0 && back < load.indexOf('await'), 'taken back before the reload waits for the network');
  assert.match(load, /withdrawOffer = \(\) => showSavedCopy\(copy\.at, savedSince\(\)\);\s*offerNewer\(/, 'the line is the saved copy\'s again');
});

// Recipes read live, and a stored queue older than the screen, which is kept: the stamp belongs to the queue answer that
// is not drawn, so the line may not call the live recipes a copy from that time.
test('live recipes beside a kept queue are not labelled with the time of the queue that was not drawn', () => {
  const at = (h) => `2026-12-14T${h}:00:00.000Z`;
  const shown = { recipes: [{ id: 'x' }], invalid: [], queue: [Q] };
  const fresh = { recipes: [{ id: 'y' }], invalid: [], queue: [], savedAt: at('09'), fallback: false,
    standIn: { recipes: false, queue: false }, stamps: { recipes: null, queue: at('09') } };
  const mixed = savedCopy.keepOnScreen(fresh, shown, { recipes: Date.parse(at('10')), queue: Date.parse(at('10')) });
  assert.deepEqual(mixed.recipes, fresh.recipes);
  assert.ok(!('queue' in mixed), 'the queue on screen stays');
  assert.equal(mixed.savedAt, null, 'no line');
  const drawn = savedCopy.keepOnScreen(fresh, shown, { recipes: null, queue: Date.parse(at('08')) });
  assert.equal(drawn.savedAt, at('09'), 'a stored queue that is drawn still makes it a saved copy');
});

// ---------- review of the offline changes, 23 Dec ----------

// Every answer speaks for the moment it was asked for. The page remembers what was added on it, and when, so an answer
// from before that, live or stored, cannot take the video off the screen; one from after it settles the matter.
test('a video added on this page stays through every answer that is older than the add', () => {
  const { keepAdded } = savedCopy;
  assert.equal(typeof keepAdded, 'function');
  const at = Date.parse('2026-12-23T10:00:05.000Z');
  const added = () => new Map([[V.id, { entry: V, at }]]);
  const ids = (list) => list.map((q) => q.id);

  let mine = added();
  assert.deepEqual(ids(keepAdded([Q], mine, at - 4950)), ['q', 'v'], 'a stored copy or a live answer from before the add');
  assert.deepEqual(ids(keepAdded([Q], mine, null)), ['q', 'v'], 'a copy of unknown time');
  assert.deepEqual(ids(keepAdded([Q], mine, at + 2000, at + 1000)), ['q', 'v'], 'a time still to come, from a clock that ran ahead');
  assert.deepEqual(ids(keepAdded([Q], mine, at)), ['q', 'v'], 'asked for in the same millisecond: it can be from before the add');
  assert.deepEqual(ids(keepAdded([Q, V], mine, at - 1)), ['q', 'v'], 'never twice');
  assert.equal(mine.size, 1, 'still remembered');
  assert.deepEqual(ids(keepAdded([Q], mine, at + 1000)), ['q'], 'asked for later and not there: analyzed or removed elsewhere');
  assert.equal(mine.size, 0, 'and forgotten, so an older answer does not bring it back');
  assert.deepEqual(ids(keepAdded([Q], mine, at - 1)), ['q']);
  const theirs = [Q];
  keepAdded(theirs, added(), null);
  assert.deepEqual(theirs, [Q], 'the answer itself is not changed');
});

test('every answer drawn goes past the videos added here, and an answer that changes nothing still sets the times', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /state\.queue = /, 'the queue is only replaced through readQueue()');
  const apply = app.slice(app.indexOf('function apply('), app.indexOf('/** The copy the worker stored'));
  assert.ok(apply.indexOf('liveAt = nextLiveAt(data, liveAt)') < apply.indexOf('readQueue('), 'with the time of this answer, not of the one before');
  const load = app.slice(app.indexOf('async function load('), app.indexOf('// ---------- router'));
  assert.match(load, /if \(action === 'hide'\) \{\s*liveAt = nextLiveAt\(fresh, liveAt\);[^}]*hideSavedCopy\(\);\s*\}/);
  const readSaved = app.slice(app.indexOf('async function readSaved('), app.indexOf('/** The line follows the answer'));
  assert.match(readSaved, /stamps: \{ recipes: r\.headers\.get\(STAMP\), queue: q\.headers\.get\(STAMP\) \}/, 'the first copy drawn has a time too');
});
