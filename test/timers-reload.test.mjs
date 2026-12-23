// Kitchen timers across a reload and across tabs (public/ui/core.js with lib/timers.mjs). A reload is a new instance of
// the module that finds what the old one saved; a second tab is a second instance beside the first.
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats']);
const { document } = dom;
globalThis.window = globalThis;
globalThis.Element = class {};

const MIN = 60_000;
const START = 1_800_000_000_000;
const clock = (t) => { t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] }); t.mock.timers.setTime(START); };

// One shared localStorage, which a test can block.
let disk = new Map();
let blocked = false;
const refuse = () => { throw new Error('SecurityError'); };
globalThis.localStorage = {
  getItem: (k) => (blocked ? refuse() : disk.get(k) ?? null),
  setItem: (k, v) => (blocked ? refuse() : disk.set(k, String(v))),
  removeItem: (k) => disk.delete(k),
};
let rings = 0;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { vibrate: () => { rings++; return true; } } });

const unescapeHtml = (v) => v.replace(/&(quot|#39|amp|lt|gt);/g, (_, e) => ({ quot: '"', '#39': "'", amp: '&', lt: '<', gt: '>' })[e]);
const dataOf = (html) => Object.fromEntries([...html.matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], unescapeHtml(m[2])]));

/** The header tray and its chips, drawn from the tray's markup. */
function makeTray() {
  let drawn = null;
  let chips = [];
  const tray = {
    dataset: { headTimers: '' },
    html: '',
    closest: () => null,
    contains: (el) => tray.chips().includes(el),
    querySelectorAll: (sel) => (sel === '[data-timer]' ? tray.chips() : []),
    chips() {
      if (drawn !== tray.html) {
        drawn = tray.html;
        chips = drawn.split('<button').slice(1).map((b) => {
          const chip = Object.assign(new Element(), { dataset: dataOf(b), parts: { '[data-timer-say]': { textContent: '' }, '[data-timer-text]': { textContent: '' }, '[data-timer-place]': { textContent: '' } } });
          chip.querySelector = (sel) => chip.parts[sel];
          chip.closest = (sel) => (sel === '[data-timer]' ? chip : sel === '[data-timer-tray]' ? tray : null);
          chip.focus = () => {};
          return chip;
        });
      }
      return chips;
    },
  };
  Object.defineProperty(tray, 'innerHTML', { get: () => tray.html, set: (v) => { tray.html = v; } });
  return tray;
}

// The document answers for the page that acts (the one just opened, or the one an event was fired at).
let current = null;
const liveLine = { textContent: '' }; // cook mode's own live line
document.querySelectorAll = (sel) => (sel === '[data-timer-tray]' ? [current.tray] : sel === '[data-timer]' ? current.tray.chips() : sel === '[data-timer-live]' ? [liveLine] : []);

/** A page: a fresh instance of core.js with its own listeners, tray and recipes. */
async function openPage(recipes) {
  const heard = {};
  const add = (type, fn) => { (heard[type] ??= []).push(fn); };
  document.addEventListener = add;
  globalThis.addEventListener = add;
  const tray = makeTray();
  const page = { heard, tray };
  current = page;
  page.core = await import(`../public/ui/core.js?page=${openPage.n = (openPage.n ?? 0) + 1}`);
  page.core.state.recipes = recipes;
  page.fire = (type, event) => { current = page; for (const fn of heard[type] ?? []) fn(event); };
  // What the chip says, as it reads: the time, then the place.
  page.texts = () => tray.chips().map((c) => [c.parts['[data-timer-text]'].textContent, c.parts['[data-timer-place]'].textContent].join(''));
  page.states = () => tray.chips().map((c) => c.dataset.state);
  return page;
}

/** A step chip, as the recipe page draws it, ready to be tapped. */
function stepChip(core, recipe, stepIndex) {
  const { stepNames } = page0;
  const html = core.timerChips(`${recipe.id}:${stepNames(recipe)[stepIndex]}`, recipe.components[0].steps[stepIndex].text, `Step ${stepIndex + 1}`);
  const el = new Element();
  el.dataset = dataOf(html);
  el.closest = () => el;
  return el;
}
const page0 = await import('../lib/catalog.mjs');

const pasta = makeRecipe('pasta-bake', 1, {
  title: 'Pasta Bake',
  components: [{ name: 'Main', ingredients: [], steps: [{ text: 'Mix.' }, { text: 'Bake for 35 minutes.' }, { text: 'Rest.' }] }],
});
const reset = () => { disk = new Map(); blocked = false; rings = 0; dom.get('toast').textContent = ''; };

test('a reload after 10 minutes shows 25:00 and running, with the recipe title', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  assert.equal(a.core.timersRunning(), true);
  assert.deepEqual(a.texts(), ['35:00 · Pasta Bake · step 2']);
  assert.ok(disk.has('rb:timers'), 'saved');

  t.mock.timers.setTime(START + 10 * MIN); // the page is reloaded: a new instance, the old one is gone
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  assert.equal(b.core.timersRunning(), true);
  assert.deepEqual(b.texts(), ['25:00 · Pasta Bake · step 2'], 'the title is there at once, because boot restores after the recipes');
  assert.deepEqual(b.states(), ['running']);
  assert.equal(dom.get('toast').textContent, '', 'nothing to tell');
  assert.equal(rings, 0);
});

test('a return after 45 minutes tells what ended, once and without sound, and keeps it until tapped', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });

  t.mock.timers.setTime(START + 45 * MIN);
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  assert.equal(dom.get('toast').textContent, 'Pasta Bake, step 2: 35 min ended 10 min ago');
  assert.equal(rings, 0, 'no sound, no vibration');
  assert.deepEqual(b.states(), ['done']);
  assert.equal(b.core.timersRunning(), false);

  dom.get('toast').textContent = '';
  t.mock.timers.setTime(START + 5 * 60 * MIN); // reloaded again hours later: still there, not told again
  const c = await openPage([pasta]);
  c.core.restoreTimers();
  assert.equal(dom.get('toast').textContent, '', 'told once');
  assert.deepEqual(c.states(), ['done'], 'it stays until tapped');
  c.fire('click', { target: c.tray.chips()[0] });
  assert.deepEqual(c.tray.chips().length, 0);

  t.mock.timers.setTime(START + 6 * 60 * MIN);
  const d = await openPage([pasta]);
  d.core.restoreTimers();
  assert.equal(d.tray.chips().length, 0, 'a tapped timer does not come back');
});

test('a timer ended 3 hours ago that nobody told is told on return, with its stored title when the recipe is gone', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  t.mock.timers.setTime(START + 35 * MIN + 3 * 60 * MIN);
  const b = await openPage([]); // the recipe was deleted meanwhile
  b.core.restoreTimers();
  assert.equal(dom.get('toast').textContent, 'Pasta Bake, step 2: 35 min ended 3 h ago');
  assert.deepEqual(b.texts(), ['35 min done · Pasta Bake · step 2']);
});

test('blocked storage: the timer still runs and rings, as it did before', async (t) => {
  clock(t); reset();
  blocked = true;
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  assert.equal(a.core.timersRunning(), true);
  assert.deepEqual(a.texts(), ['35:00 · Pasta Bake · step 2']);
  t.mock.timers.tick(35 * MIN);
  assert.equal(rings, 1);
  assert.match(dom.get('toast').textContent, /^Timer done: 35 min/);
  // damaged storage is read as empty and repaired by the next save
  blocked = false;
  disk.set('rb:timers', '{not json');
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  assert.equal(b.tray.chips().length, 0);
  b.fire('click', { target: stepChip(b.core, pasta, 1) });
  assert.equal(JSON.parse(disk.get('rb:timers')).length, 1);
});

test('stored text that is valid JSON but no list is repaired by the next save', async (t) => {
  clock(t);
  for (const text of ['null', '7', '{"a":1}']) {
    reset();
    disk.set('rb:timers', text);
    const a = await openPage([pasta]);
    a.core.restoreTimers();
    a.fire('click', { target: stepChip(a.core, pasta, 1) });
    assert.equal(JSON.parse(disk.get('rb:timers')).length, 1, text);
  }
});

test('a save that fails does not stop the timer', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  const set = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = refuse; // the quota is full
  t.after(() => { globalThis.localStorage.setItem = set; });
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  t.mock.timers.tick(35 * MIN);
  assert.equal(rings, 1);
});

test('a timer that could not be saved is cleared by a tap once saving works again', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  const set = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = refuse; // the quota is full
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  assert.equal(a.core.timersRunning(), true);
  globalThis.localStorage.setItem = set; // a smaller list fits again
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  assert.equal(a.core.timersRunning(), false);
  assert.deepEqual(a.texts(), []);
  t.mock.timers.tick(36 * MIN);
  assert.equal(rings, 0);
});

test("a refused timer is also told on cook mode's live line, which the toast cannot reach", async (t) => {
  clock(t); reset();
  liveLine.textContent = '';
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  const el = new Element();
  el.dataset = { timer: 'pasta-bake:far:0', seconds: String(8 * 24 * 3600), label: '8 days', where: '' };
  el.closest = () => el;
  a.fire('click', { target: el });
  assert.equal(a.core.timersRunning(), false);
  assert.match(liveLine.textContent, /too far ahead/);
});

test('the header chip keeps a space between the time and the place', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  const chip = a.tray.chips()[0];
  assert.match(chip.parts['[data-timer-place]'].textContent, /^ · Pasta Bake/);
});

test('two tabs: one ring', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  b.fire('storage', { key: 'rb:timers' }); // the browser tells the other tab
  assert.equal(b.core.timersRunning(), true, 'tab B follows tab A');
  t.mock.timers.tick(35 * MIN);
  assert.equal(rings, 1, 'both tabs saw it end, one rang');
  b.fire('storage', { key: 'rb:timers' });
  a.fire('storage', { key: 'rb:timers' });
  assert.equal(rings, 1);
});

test('two tabs keep each other\'s timers', async (t) => {
  clock(t); reset();
  const rice = makeRecipe('rice', 2, { title: 'Plain rice', components: [{ name: 'Main', ingredients: [], steps: [{ text: 'Rest for 5 minutes.' }] }] });
  const a = await openPage([pasta, rice]);
  a.core.restoreTimers();
  const b = await openPage([pasta, rice]);
  b.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  b.fire('click', { target: stepChip(b.core, rice, 0) }); // B has not heard of A's timer yet
  assert.deepEqual(JSON.parse(disk.get('rb:timers')).map((x) => x.key).sort(),
    [`pasta-bake:${page0.stepNames(pasta)[1]}:0`, `rice:${page0.stepNames(rice)[0]}:0`]);
  a.fire('storage', { key: 'rb:timers' });
  assert.equal(a.tray.chips().length, 2);
});

test('after a reload any tap arms the sound, pointerdown or click', async (t) => {
  clock(t); reset();
  const made = [];
  globalThis.AudioContext = class { constructor() { made.push(this); } resume() { return Promise.resolve(); } };
  t.after(() => { delete globalThis.AudioContext; });
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  t.mock.timers.setTime(START + 10 * MIN);
  for (const type of ['pointerdown', 'click']) {
    made.length = 0;
    const b = await openPage([pasta]);
    b.core.restoreTimers();
    b.fire(type, { target: {} });
    assert.equal(made.length, 1, `${type} arms the sound`);
  }
  const idle = await openPage([pasta]);
  disk = new Map();
  made.length = 0;
  idle.fire('click', { target: {} });
  assert.equal(made.length, 0, 'nothing to ring: no sound is prepared');
});

test('a header chip starts with the time, then the place, which is its own part for the CSS to shorten', async (t) => {
  clock(t); reset();
  const long = makeRecipe('feta', 3, { title: 'Feta & Chicken Pasta Bake with a Very Long Name', components: pasta.components });
  const a = await openPage([long]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, long, 1) });
  t.mock.timers.tick(4_000);
  const [chip] = a.tray.chips();
  assert.match(chip.parts['[data-timer-text]'].textContent, /^34:56$/, 'the time alone, first');
  assert.equal(chip.parts['[data-timer-place]'].textContent, ' · Feta & Chicken Pasta Bake with a Very Long Name · step 2', 'the whole place is in the text');
  assert.match(a.texts()[0], /^34:56 · Feta/);
  assert.match(a.tray.html, /<span data-timer-text aria-hidden="true"><\/span><span class="timer-place" data-timer-place>/, 'the time comes before the place in the markup');
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.timer-place \{[^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
  assert.match(css, /\.timer-place \{[^}]*max-width: \d+ch/);
});

test('a timer another tab cancelled does not ring here, and leaves the tray', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  b.fire('storage', { key: 'rb:timers' }); // B knows the timer
  assert.equal(b.tray.chips().length, 1);
  a.fire('click', { target: a.tray.chips()[0] }); // A cancels it; B hears nothing
  assert.equal(JSON.parse(disk.get('rb:timers')).length, 0);
  b.fire('keydown', {}); // B is the page on screen
  t.mock.timers.tick(36 * MIN);
  assert.equal(rings, 0, 'no ring');
  assert.equal(dom.get('toast').textContent, '', 'no toast');
  assert.equal(b.tray.chips().length, 0, 'and it is gone from the tray');
  assert.equal(b.core.timersRunning(), false);
});

test('a timer that was pruned elsewhere does not ring here either, but one whose storage cannot be read does', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  disk.set('rb:timers', '[]'); // pruned by another tab
  t.mock.timers.tick(36 * MIN);
  assert.equal(rings, 0);
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  b.fire('click', { target: stepChip(b.core, pasta, 1) });
  blocked = true; // from now on storage cannot be read
  t.mock.timers.tick(36 * MIN);
  assert.equal(rings, 1, 'only this page can tell');
});

test('damaged storage text cannot tell that a timer was cleared: the timer still rings', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  disk.set('rb:timers', '{not json');
  t.mock.timers.tick(36 * MIN);
  assert.equal(rings, 1);
});

test('the header chip of a done timer gets its recipe title when the route changes', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  t.mock.timers.setTime(START + 45 * MIN);
  location.hash = '#/r/pasta-bake';
  t.after(() => { location.hash = ''; });
  const b = await openPage([pasta]);
  b.core.restoreTimers();
  assert.deepEqual(b.texts(), ['35 min done · step 2'], 'on its own page the title is left out');
  location.hash = '#/';
  b.core.paintTimers(); // what route() does
  assert.deepEqual(b.texts(), ['35 min done · Pasta Bake · step 2']);
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const route = app.slice(app.indexOf('function route()'), app.indexOf('/** Re-read recipes'));
  assert.match(route, /paintTimers\(\)/, 'route() redraws the timers');
});

test('in a tab left open, a timer that rang leaves the header 1 h after its end, with no other event', async (t) => {
  clock(t); reset();
  const rice = makeRecipe('rice', 2, { title: 'Plain rice', components: [{ name: 'Main', ingredients: [], steps: [{ text: 'Rest for 5 minutes.' }] }] });
  const a = await openPage([pasta, rice]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, rice, 0) }); // ends at 5 min
  a.fire('click', { target: stepChip(a.core, pasta, 1) }); // ends at 35 min
  // The mock clock jumps to the end of a tick before it runs the interval, so each end gets its own tick to ring alone.
  t.mock.timers.tick(5 * MIN);
  assert.equal(rings, 1, 'rice rang at 5 min');
  t.mock.timers.tick(30 * MIN);
  assert.equal(rings, 2, 'pasta rang at 35 min');
  assert.equal(a.core.timersRunning(), false, 'nothing runs: the half-second clock has stopped');
  assert.deepEqual(a.states(), ['done', 'done']);
  t.mock.timers.tick(30 * MIN); // 1 h after rice ended
  assert.equal(a.tray.chips().length, 2, 'kept for the full hour');
  t.mock.timers.tick(1);
  assert.deepEqual(a.texts(), ['35 min done · Pasta Bake · step 2'], 'rice is gone on time');
  t.mock.timers.tick(30 * MIN - 1); // 1 h after pasta ended
  assert.equal(a.tray.chips().length, 1);
  t.mock.timers.tick(1);
  assert.equal(a.tray.chips().length, 0, 'pasta is gone on time too');
});

test('in a tab left open, a timer told late leaves the header 24 h after its end, with no other event', async (t) => {
  clock(t); reset();
  const key = `pasta-bake:${page0.stepNames(pasta)[1]}:0`;
  disk.set('rb:timers', JSON.stringify([{ key, ends: START - 10 * MIN, label: '35 min', where: 'Step 2', title: 'Pasta Bake', done: false }]));
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  assert.equal(dom.get('toast').textContent, 'Pasta Bake, step 2: 35 min ended 10 min ago');
  t.mock.timers.tick(24 * 60 * MIN - 10 * MIN); // 24 h after its end
  assert.equal(a.tray.chips().length, 1, 'kept for the full day');
  t.mock.timers.tick(1);
  assert.equal(a.tray.chips().length, 0, 'gone on time');
});

test('a redraw drops a timer past its keep time, even before its timeout runs', async (t) => {
  clock(t); reset();
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  t.mock.timers.tick(35 * MIN);
  assert.equal(a.tray.chips().length, 1);
  t.mock.timers.setTime(START + 35 * MIN + 61 * MIN); // the phone slept: no timeout has run yet
  a.core.paintTimers(); // what route() does
  assert.equal(a.tray.chips().length, 0);
});

test('an empty place leaves no gap in the header chip', async () => {
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.timer-place:empty \{ display: none; \}/);
});

test('a chip that leaves the header tray hands focus back without scrolling the page', async (t) => {
  clock(t); reset();
  const calls = [];
  dom.get('view').focus = (opts) => calls.push(opts);
  const a = await openPage([pasta]);
  a.core.restoreTimers();
  a.fire('click', { target: stepChip(a.core, pasta, 1) });
  const chip = a.tray.chips()[0];
  document.activeElement = chip;
  a.fire('click', { target: chip }); // dismiss it
  assert.equal(a.tray.chips().length, 0);
  assert.equal(calls.length, 1, 'focus moved on');
  assert.deepEqual(calls[0], { preventScroll: true });
});

test('each way a timer is refused has its own plain message', async () => {
  const lib = await import('../lib/timers.mjs');
  const said = ['far', 'many', 'bad'].map((r) => lib.refusalMessage?.(r));
  assert.equal(new Set(said).size, 3, JSON.stringify(said));
  assert.match(said[0], /far/);
  assert.match(said[1], /20/);
  assert.doesNotMatch(said[2], /far/);
});
