// A recipe the server confirmed as saved stays in the list after a reload with no network, when the worker answers with
// a copy stored before the save (createSaves in lib/saved-copy.mjs, used by public/app.js and the editor's installer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeRecipe, ROOT } from './helpers/bank.mjs';
import { MAX_PACK_RECIPES } from '../lib/pack.mjs';
import { sameData, savedLine } from '../lib/saved-copy.mjs';
import * as savedCopy from '../lib/saved-copy.mjs';

const { createSaves } = savedCopy;
const KEY = 'rb:confirmed-saves';
const NINE = Date.parse('2026-12-20T09:00:00.000Z');
const TEN = Date.parse('2026-12-20T10:00:00.000Z');
const ELEVEN = Date.parse('2026-12-20T11:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

/** `store` of public/ui/core.js over a Map: JSON text, and it never throws. `full` refuses every write, `limit` a longer text. */
function fakeStore(raw = new Map()) {
  return {
    raw,
    full: false,
    limit: Infinity,
    get(k, fallback) { try { return JSON.parse(raw.get(k)) ?? fallback; } catch { return fallback; } },
    set(k, v) { const text = JSON.stringify(v); if (!this.full && text.length <= this.limit) raw.set(k, text); },
    remove(k) { raw.delete(k); },
  };
}
const page = (store, at) => {
  const clock = { at };
  return Object.assign(createSaves({ store, now: () => clock.at }), { clock });
};
const answer = (recipes, more = {}) => ({ recipes, invalid: [], queue: [], ...more });
/** What the worker stored at `at`, and what the network gave to a request made at `at`. */
const stored = (at, recipes, more) => answer(recipes, { stamps: { recipes: iso(at), queue: iso(at) }, ...more });
const live = (at, recipes, more) => answer(recipes, { askedAt: at, stamps: { recipes: null, queue: null }, ...more });
const ids = (data) => data.recipes.map((r) => r.id);

const alpha = makeRecipe('alpha', 1);
const beta = makeRecipe('beta', 2);
const gamma = makeRecipe('gamma', 3);

test('a recipe saved after the stored copy is in the list after a reload without a network', () => {
  const store = fakeStore();
  page(store, TEN).confirm(beta);
  const reloaded = page(store, TEN + 1000);
  const data = reloaded.onto(stored(NINE, [alpha, gamma]));
  assert.deepEqual(ids(data), ['alpha', 'beta', 'gamma'], 'where the server lists it');
  assert.deepEqual(data.recipes[1], beta);
  assert.deepEqual(ids(reloaded.onto(stored(NINE, [alpha, gamma]))), ['alpha', 'beta', 'gamma'], 'and after every such reload');
});

test('an edit replaces the older text; the file is no longer broken and its video no longer waits', () => {
  const saves = page(fakeStore(), TEN);
  const edited = { ...beta, title: 'Better' };
  saves.confirm(edited);
  const data = saves.onto(stored(NINE, [alpha, beta], {
    invalid: [{ file: 'beta.json', errors: ['x'] }, { file: 'other.json', errors: ['x'] }],
    queue: [{ id: 'q1', video: beta.video }, { id: 'q2', video: gamma.video }],
  }));
  assert.deepEqual(data.recipes, [alpha, edited]);
  assert.deepEqual(data.invalid.map((x) => x.file), ['other.json']);
  assert.deepEqual(data.queue.map((q) => q.id), ['q2']);
});

test('the network\'s own answer from after the save wins, and ends the memory: a deleted recipe never comes back', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  const fresh = live(ELEVEN, [alpha]);
  saves.clock.at = ELEVEN;
  assert.equal(saves.onto(fresh), fresh, 'deleted since: drawn as it came');
  saves.applied(ELEVEN);
  assert.equal(store.raw.has(KEY), false);
  assert.deepEqual(ids(saves.onto(stored(NINE, [alpha]))), ['alpha'], 'nor in a later old copy');
  assert.deepEqual(ids(page(store, ELEVEN).onto(stored(NINE, [alpha]))), ['alpha'], 'nor after a reload');
});

test('another tab that still remembers the save does not bring it back over a copy stored later', () => {
  const store = fakeStore();
  const here = page(store, TEN);
  here.confirm(beta);
  page(store, ELEVEN).applied(ELEVEN); // the other tab drew a live answer; the worker stored it
  here.clock.at = ELEVEN + 1000;
  assert.deepEqual(ids(here.onto(stored(ELEVEN + 50, [alpha]))), ['alpha']);
});

// The copy can be older than the answer the other tab drew: the worker could not store that one.
test('a save another tab has settled is gone here too, and is not written back with the next save', () => {
  const store = fakeStore();
  const here = page(store, TEN);
  here.confirm(beta);
  page(store, ELEVEN).applied(ELEVEN); // beta was deleted, and the other tab drew the list without it
  here.clock.at = ELEVEN + 1000;
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha']);
  here.confirm(gamma);
  assert.deepEqual(JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id), ['gamma']);
  assert.deepEqual(ids(page(store, ELEVEN + 2000).onto(stored(NINE, [alpha]))), ['alpha', 'gamma']);
});

test('a save that could not be stored is kept by this page, beside what another tab stores', () => {
  const store = fakeStore();
  const here = page(store, TEN);
  store.full = true;
  here.confirm(beta);
  store.full = false;
  page(store, TEN + 500).confirm(gamma);
  here.clock.at = TEN + 1000;
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha', 'beta', 'gamma']);
  here.applied(TEN + 800);
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha'], 'settled here');
  assert.equal(store.raw.has(KEY), false);
});

test('a save that no longer fits leaves the stored ones in the store: another tab does not take them for settled', () => {
  const store = fakeStore();
  const other = page(store, TEN);
  other.confirm(beta);
  store.limit = store.raw.get(KEY).length;
  const here = page(store, TEN + 1000);
  here.confirm(gamma);
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(ids(other.onto(stored(NINE, [alpha]))), ['alpha', 'beta']);
});

test('storage that takes nothing any more settles nothing: every tab keeps its saves', () => {
  const store = fakeStore();
  const other = page(store, TEN);
  other.confirm(beta);
  store.full = true;
  const here = page(store, TEN + 1000);
  here.confirm(gamma);
  assert.deepEqual(ids(other.onto(stored(NINE, [alpha]))), ['alpha', 'beta']);
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id), ['beta'], 'what was stored is still there');
});

test('an edit that does not fit takes the older text out of the store, also in the same millisecond', () => {
  for (const later of [0, 1000]) {
    const store = fakeStore();
    const saves = page(store, TEN);
    saves.confirm(beta);
    saves.confirm(gamma);
    store.limit = store.raw.get(KEY).length;
    saves.clock.at = TEN + later;
    saves.confirm({ ...beta, title: 'A title that is a good deal longer than the one before' });
    assert.deepEqual(JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id), ['gamma']);
    assert.match(saves.onto(stored(NINE, [alpha])).recipes[1].title, /good deal longer/, 'this page has it');
  }
});

test('the stored saves that still hold are never missing in between, not even when the list gets shorter', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  saves.clock.at = TEN + 500;
  saves.confirm(gamma);
  store.limit = store.raw.get(KEY).length;
  let removed = 0;
  const { remove } = store;
  store.remove = function count(k) { if (k === KEY) removed += 1; return remove.call(this, k); };
  saves.clock.at = TEN + 1000;
  saves.confirm({ ...beta, title: 'A title that is a good deal longer than the one before' });
  saves.applied(TEN + 200);
  assert.deepEqual(JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id), ['gamma']);
  assert.equal(removed, 0);
});

test('what one tab has settled is settled for a save that was never stored, and a time still to come settles nothing', () => {
  const store = fakeStore();
  const here = page(store, TEN);
  store.full = true;
  here.confirm(beta);
  store.full = false;
  page(store, ELEVEN).applied(ELEVEN);
  here.clock.at = ELEVEN + 1000;
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha']);
  // The clock is set back an hour: ELEVEN is still to come, and a save made now is not older than that answer.
  here.clock.at = TEN;
  here.confirm(gamma);
  assert.deepEqual(ids(here.onto(stored(NINE, [alpha]))), ['alpha', 'gamma']);
  here.clock.at = ELEVEN + 2000;
  assert.deepEqual(ids(page(store, ELEVEN + 2000).onto(stored(NINE, [alpha]))), ['alpha', 'gamma'], 'nor when that time has come');
});

// Two tabs, one storage that is sometimes too small, in 400 random orders. The two rules: a save stays on the page that
// made it until an answer from after it is drawn somewhere, and from then on no page shows it.
test('whatever the order and the storage: no save is lost before it is settled, and none comes back after', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const bank = [beta, gamma, makeRecipe('delta', 4)];
  for (let round = 0; round < 400; round += 1) {
    const store = fakeStore();
    const pages = [page(store, TEN), page(store, TEN)];
    const mine = [new Map(), new Map()]; // id → when: the last save each page made
    const made = new Map([[alpha.title, Infinity]]); // every text → when it was saved
    let at = TEN;
    let drawn = NINE;
    const log = [];
    for (let step = 0; step < 12; step += 1) {
      at += 1 + random(50);
      for (const p of pages) p.clock.at = at;
      const who = random(2);
      const what = random(5);
      if (what < 2) {
        const recipe = { ...bank[random(3)], title: `Text ${'x'.repeat(random(300))}${step}` };
        pages[who].confirm(recipe);
        mine[who].set(recipe.id, at);
        made.set(recipe.title, at);
        log.push(`${who} saves ${recipe.id}`);
      } else if (what === 2) {
        drawn = Math.max(drawn, at - random(60));
        pages[who].applied(drawn);
        log.push(`${who} draws`);
      } else if (what === 3) {
        store.limit = [Infinity, 1500, 900, 40][random(4)];
        log.push(`limit ${store.limit}`);
      } else {
        pages[who] = page(store, at); // a page load: what was not stored is gone with the page
        mine[who].clear();
        log.push(`${who} loads`);
      }
      for (const n of [0, 1]) {
        const shown = new Map(pages[n].onto(stored(NINE, [alpha])).recipes.map((r) => [r.id, r.title]));
        const order = `round ${round}: ${log.join(', ')}`;
        for (const [id, when] of mine[n]) {
          if (when <= drawn) continue;
          assert.ok(shown.has(id), `${id} is lost on ${n}; ${order}`);
          assert.ok(made.get(shown.get(id)) >= when, `an older text of ${id} on ${n}; ${order}`);
        }
        for (const [id, title] of shown) assert.ok(made.get(title) > drawn, `${id} is back on ${n}; ${order}`);
      }
    }
  }
});

test('an answer or a copy dated by a clock that ran ahead hides and forgets no save', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  assert.deepEqual(ids(saves.onto(stored(ELEVEN, [alpha]))), ['alpha', 'beta']);
  saves.applied(ELEVEN);
  assert.equal(saves.since(ELEVEN, [alpha, beta]), 1);
  assert.equal(store.raw.has(KEY), true);
});

test('what is no recipe changes nothing in the store, also when it is full', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  store.full = true;
  assert.deepEqual(saves.confirm({ id: 'x' }), []);
  assert.deepEqual(JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id), ['beta']);
});

// Two reloads at once: the one asked first is answered last, with a list from before the save the other one settled.
test('an answer that a later load has overtaken draws only what is newer than the screen', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  saves.clock.at = TEN + 5000;
  saves.applied(TEN + 1000); // the later load, asked at TEN + 1000, is drawn
  const liveAt = { recipes: TEN + 1000, queue: TEN + 1000 };
  const shown = { recipes: [alpha, beta], invalid: [], queue: [] };
  const old = live(TEN - 1000, [alpha, gamma], { queue: [{ id: 'q', video: gamma.video }] });
  const late = savedCopy.keepOnScreen(old, shown, liveAt, true);
  assert.deepEqual(ids(saves.onto(late, liveAt)), ['alpha', 'beta'], 'the saved recipe stays, the deleted one stays away');
  assert.ok(!('queue' in late), 'the queue too');
  assert.deepEqual(late.kept, { recipes: true, queue: true });
  assert.deepEqual(savedCopy.nextLiveAt(late, liveAt), liveAt, 'and the screen keeps its time');
  const same = live(TEN + 1000, [alpha]);
  assert.equal(savedCopy.keepOnScreen(same, shown, liveAt, true).kept.recipes, true, 'asked in the same millisecond: the later load wins');
  // The later load got only an old copy, so the screen is older than this answer: it is news.
  const before = { recipes: NINE, queue: NINE };
  assert.equal(savedCopy.keepOnScreen(old, shown, before, true), old);
  assert.equal(savedCopy.keepOnScreen(old, shown, { recipes: null, queue: null }, true), old, 'a screen of unknown time');
  // A copy stored while the clock ran an hour ahead is of unknown time, so older than what was read live.
  const ahead = stored(ELEVEN, [alpha, gamma]);
  for (const overtaken of [false, true]) {
    assert.equal(savedCopy.keepOnScreen(ahead, shown, liveAt, overtaken, TEN + 5000).kept.recipes, true);
    assert.equal(savedCopy.keepOnScreen(ahead, shown, liveAt, overtaken, ELEVEN), ahead, 'at eleven it is news');
  }
  assert.deepEqual(savedCopy.nextLiveAt(ahead, {}, TEN + 5000), { recipes: null, queue: null });
  // Not overtaken: a live answer is drawn whatever the clock says, or one set back would stop every reload.
  assert.equal(savedCopy.keepOnScreen(old, shown, liveAt), old);
});

// An answer can come and not be drawn: "Newer recipes have arrived" waits for Show, and a reload overtakes a first load.
test('an answer that is not drawn forgets no save: the screen, the line and a reload without a network keep it', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  saves.clock.at = ELEVEN;
  saves.onto(live(ELEVEN, [alpha, beta, gamma])); // offered, not shown
  assert.equal(saves.since(NINE, [alpha, beta]), 1, 'the line still counts it');
  assert.deepEqual(ids(page(store, ELEVEN).onto(stored(NINE, [alpha]))), ['alpha', 'beta'], 'and so does the next page');
  saves.applied(null);
  assert.equal(store.raw.has(KEY), true, 'a copy of unknown time settles nothing');
  saves.applied(ELEVEN); // Show
  assert.equal(store.raw.has(KEY), false);
  assert.equal(saves.since(NINE, [alpha, beta, gamma]), 0);
});

test('a save from another tab is put into the list that stays on screen, and the line counts only what is on it', () => {
  const store = fakeStore();
  const here = page(store, TEN + 1000);
  const liveAt = { recipes: TEN, queue: TEN };
  const shown = { recipes: [alpha, gamma], invalid: [], queue: [{ id: 'q', video: gamma.video }] };
  page(store, TEN - 1000).confirm(makeRecipe('old', 9)); // before this page last read live: deleted since
  page(store, TEN + 500).confirm(beta);
  const old = { recipes: false, queue: false };
  const kept = savedCopy.keepOnScreen(stored(NINE, [alpha], { standIn: old }), shown, liveAt);
  assert.equal(kept.recipes, shown.recipes, 'the copy is older than the screen');
  const data = here.onto(kept, liveAt);
  assert.deepEqual(ids(data), ['alpha', 'beta', 'gamma']);
  assert.ok(!('queue' in data), 'a kept queue is still left to the page');
  assert.deepEqual(savedCopy.nextLiveAt(data, liveAt), liveAt);
  assert.equal(here.since(TEN, data.recipes), 1);
  assert.equal(here.since(TEN, shown.recipes), 0, 'not on screen, not counted');
  page(store, TEN + 800).confirm({ ...beta, title: 'Second' });
  here.onto(kept, liveAt); // read, but not drawn
  assert.equal(here.since(TEN, data.recipes), 0, 'the text on screen is not the one saved last');
});

test('an answer asked for before the save does not hide it', () => {
  const saves = page(fakeStore(), TEN);
  saves.confirm(beta);
  assert.deepEqual(ids(saves.onto(live(TEN - 200, [alpha]))), ['alpha', 'beta']);
  assert.deepEqual(ids(saves.onto(live(TEN, [alpha]))), ['alpha'], 'asked after the server confirmed');
});

test('a copy of unknown time counts as older; only the last save of a recipe is kept', () => {
  const saves = page(fakeStore(), TEN);
  saves.confirm(beta);
  saves.clock.at = TEN + 5000;
  saves.confirm({ ...beta, title: 'Second' });
  const data = saves.onto(answer([alpha], { stamps: { recipes: 'unknown', queue: null } }));
  assert.deepEqual(data.recipes.map((r) => r.title), ['Recipe alpha', 'Second']);
  assert.equal(saves.since(null, data.recipes), 1);
});

test('with the save put in, a live answer that holds the same is not called newer', () => {
  const saves = page(fakeStore(), TEN);
  saves.confirm(beta);
  assert.ok(sameData(live(ELEVEN, [alpha, beta, gamma]), saves.onto(stored(NINE, [alpha, gamma]))));
});

test('wrong or blocked storage does no harm', () => {
  const old = stored(NINE, [alpha]);
  const wrong = [
    'not json', '7', '"x"', '{}', '[null, 1, "x", [], {}]',
    JSON.stringify([{ at: TEN }, { at: 'x', recipe: beta }, { at: TEN, recipe: { ...beta, title: '' } }]),
    JSON.stringify([{ at: ELEVEN, recipe: beta }]), // a time still to come would beat every live answer until then
  ];
  for (const text of wrong) {
    const store = fakeStore(new Map([[KEY, text]]));
    assert.deepEqual(ids(page(store, TEN + 1000).onto(old)), ['alpha'], text);
  }
  const blocked = { get: (k, fallback) => fallback, set() {}, remove() {} };
  const saves = page(blocked, TEN);
  saves.confirm(beta);
  assert.deepEqual(ids(saves.onto(old)), ['alpha', 'beta'], 'this page still knows');
  // What confirm() gives back is what the page puts into its list.
  for (const bad of [undefined, null, 'x', { id: 'x' }]) assert.deepEqual(saves.confirm(bad), []);
  assert.deepEqual(saves.confirm([beta, undefined, { id: 'x' }]), [beta]);
  assert.deepEqual(saves.confirm(beta), [beta]);
  assert.equal(saves.since(null, [alpha, beta]), 1, 'only a recipe that could be read is kept');
});

test('a save dated by a clock that ran ahead is thrown away, so it cannot come back when that time arrives', () => {
  const store = fakeStore();
  page(store, ELEVEN).confirm(makeRecipe('beta', 2, { title: 'Old text' })); // the clock is an hour fast
  const newer = makeRecipe('beta', 2, { title: 'Newer text' });
  assert.deepEqual(ids(page(store, TEN).onto(live(TEN, [alpha, newer]))), ['alpha', 'beta']);
  assert.equal(store.raw.has(KEY), false, 'nothing is left behind');
  const later = page(store, ELEVEN + 1000).onto(stored(TEN, [alpha, newer]));
  assert.equal(later.recipes[1].title, 'Newer text');
});

test('a full storage never keeps an older text of a recipe as the saved one', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  saves.confirm(beta);
  store.full = true;
  saves.clock.at = TEN + 1000;
  saves.confirm({ ...beta, title: 'Second' });
  assert.equal(store.raw.has(KEY), false);
});

test('as many saves are kept as one pack can hold, the newest ones', () => {
  const store = fakeStore();
  const saves = page(store, TEN);
  for (let i = 0; i < 5; i += 1) {
    saves.clock.at = TEN + i;
    saves.confirm(makeRecipe(`dish-${i}`, i + 1));
  }
  saves.clock.at = TEN + 5;
  saves.confirm(Array.from({ length: MAX_PACK_RECIPES }, (_, i) => makeRecipe(`pack-${i}`, i + 100)));
  const kept = JSON.parse(store.raw.get(KEY)).map((s) => s.recipe.id);
  assert.equal(kept.length, MAX_PACK_RECIPES);
  assert.ok(kept.every((id) => id.startsWith('pack-')), 'the older saves give way');
});

test('an import is one save of several recipes: all are in the list after a reload without a network', () => {
  const store = fakeStore();
  let writes = 0;
  const { set } = store;
  store.set = function count(...args) { writes += 1; return set.apply(this, args); };
  page(store, TEN).confirm([beta, gamma]);
  assert.equal(writes, 1, 'written once, not once per recipe');
  const reloaded = page(store, TEN + 1000);
  assert.deepEqual(ids(reloaded.onto(stored(NINE, [alpha]))), ['alpha', 'beta', 'gamma']);
  assert.equal(reloaded.since(NINE, [alpha, beta, gamma]), 2);
  reloaded.clock.at = ELEVEN;
  assert.deepEqual(ids(reloaded.onto(live(ELEVEN, [alpha]))), ['alpha'], 'the server deleted them since');
});

test('the line says how many recipes on screen are newer than the copy', () => {
  const saves = page(fakeStore(), TEN);
  saves.confirm(beta);
  assert.deepEqual([NINE, TEN, null].map((at) => saves.since(at, [alpha, beta])), [1, 0, 1]);
  const now = new Date(2026, 11, 20, 16, 0);
  const at = new Date(2026, 11, 9, 10, 0).toISOString();
  assert.equal(savedLine(at, now, 1), 'Saved copy from 9 December, with 1 recipe saved since.');
  assert.equal(savedLine(new Date(2026, 11, 20, 14, 5).toISOString(), now, 2), 'Saved copy from today, 14:05, with 2 recipes saved since.');
  assert.equal(savedLine(null, now, 1), 'Saved copy, with 1 recipe saved since.');
  assert.equal(savedLine(at, now, 0), 'Saved copy from 9 December.');
});

test('the dashboard: what is drawn gets the saves, only what is drawn settles them, and the editor reports its save before the reload', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
  assert.doesNotMatch(part('async function fetchData(', 'function apply('), /saves\./, 'reading an answer changes nothing');
  assert.match(part('function apply(', '/** The copy the worker stored'), /liveAt = nextLiveAt\(data, liveAt\);\s*saves\.applied\(liveAt\.recipes\);/);
  const load = part('async function load(', 'function confirmSaved(');
  const draw = part('function draw(', '/**\n * Read recipes and queue.');
  assert.match(draw, /const overtaken = mine < drawnLoad;\s*const data = drawnLoad \? keepOnScreen\(answer, state, liveAt, overtaken\) : answer;\s*drawnLoad = Math\.max\(drawnLoad, mine\);/);
  assert.match(draw, /if \(overtaken && data\.kept\?\.recipes\) \{\s*apply\(data\);[^}]*return;\s*\}\s*apply\(saves\.onto\(data, liveAt\)\);\s*showLine\(data\.savedAt\);/, 'the recipes and the line that counts them change together, or not at all');
  assert.match(load, /if \(!copy\) \{\s*draw\(mine, value\);\s*return;/, 'a reload, and a first load answered in time');
  assert.match(load, /catch \(error\) \{\s*if \(mine < drawnLoad\) return;[^\n]*\n\s*throw error;/, 'overtaken: a failure is no news');
  assert.match(load, /if \(mine < drawnLoad\) return;[^\n]*\n\s*drawnLoad = mine;\s*const drawn = saves\.onto\(value\);\s*apply\(drawn\);/, 'nor is the saved copy');
  assert.match(load, /lateAction\(saves\.onto\(fresh\), drawn, state\.queue\)/);
  assert.match(load, /apply\(saves\.onto\(withAdded\(fresh, drawn\.queue, state\.queue\)\)\);/);
  assert.equal(app.match(/saves\.since\(/g).length, 1, 'one count, of what is on screen');
  assert.match(app, /saves\.since\(liveAt\.recipes, state\.recipes\)/);
  const readSaved = part('async function readSaved(', '/** The line follows');
  assert.match(readSaved, /stamps: \{ recipes: r\.headers\.get\(STAMP\),/);
  const confirmSaved = app.slice(app.indexOf('function confirmSaved('), app.indexOf('// ---------- router'));
  assert.match(confirmSaved, /const saved = saves\.confirm\(recipes\);\s*if \(!saved\.length\) return;/, 'nothing that is no recipe gets into the list');
  assert.match(confirmSaved, /finishQueued\(saved\.map\(\(r\) => r\.video\)\);\s*renderStats\(\);\s*renderBroken\(\);/, 'the header and Home say the same as the list');
  const editor = await readFile(join(ROOT, 'public', 'features', 'editor-feature.js'), 'utf8');
  assert.match(editor, /if \(recipe\) rb\.confirmSaved\(recipe\);[\s\S]*await rb\.reload\(\);/);
  const packs = await readFile(join(ROOT, 'public', 'features', 'packs-feature.js'), 'utf8');
  assert.match(packs, /rb\.confirmSaved\(recipes\);[\s\S]*rb\.reload\(\)/);
});
