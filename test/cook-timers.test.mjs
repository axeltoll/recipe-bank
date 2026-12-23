// Cook mode (public/ui/cook.js) and the kitchen timers (public/ui/core.js) as a cook meets them: two recipes at once,
// a phone that slept, and a keyboard whose focused control has just gone. Real modules on a small stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats', 'cook']);
const { document } = dom;
// The saved timers are kept, as a browser's storage does; the other keys (the step cook mode was at) are forgotten, as before.
const kept = new Map();
const keeps = (k) => k === 'rb:timers';
globalThis.localStorage = {
  getItem: (k) => (keeps(k) ? kept.get(k) ?? null : null),
  setItem: (k, v) => { if (keeps(k)) kept.set(k, String(v)); },
  removeItem: (k) => kept.delete(k),
};
globalThis.window = globalThis;
document.body = { contains: () => false, isConnected: true };
document.activeElement = document.body;
const heard = {};
document.addEventListener = (type, fn) => { (heard[type] ??= []).push(fn); };
document.dispatchEvent = () => {};
const fire = (type, event) => { for (const fn of heard[type] ?? []) fn(event); };

const unescapeHtml = (s) => s.replace(/&(lt|gt|quot|#39|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[e]);
/** A timer chip drawn from its markup. `box` is the tray or the step it is in. */
globalThis.Element = class {};
class Chip extends Element {
  constructor(html, box) {
    super();
    this.box = box;
    this.dataset = Object.fromEntries([...html.matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], unescapeHtml(m[2])]));
    this.parts = { '[data-timer-say]': { textContent: '' }, '[data-timer-text]': { textContent: '' } };
  }
  get isConnected() { return this.box.chips().includes(this); }
  closest(sel) { return sel === '[data-timer]' ? this : sel === '[data-timer-tray]' && this.box.tray ? this.box : null; }
  querySelector(sel) { return this.parts[sel]; }
  focus() { document.activeElement = this; }
  get text() { return this.parts['[data-timer-text]'].textContent; }
}
/** The chips in an element, drawn again whenever its markup changes. A focused chip that goes takes the focus with it. */
function chipBox(html, tray = false) {
  let drawn = null;
  let chips = [];
  const box = {
    tray,
    dataset: {},
    closest: () => dom.get('cook'),
    contains: (el) => box.chips().includes(el),
    querySelectorAll: (sel) => (sel === '[data-timer]' ? box.chips() : []),
    chips() {
      if (drawn !== html()) {
        drawn = html();
        if (chips.includes(document.activeElement)) document.activeElement = document.body;
        chips = drawn.split('<button').slice(1).map((b) => new Chip(b, box));
      }
      return chips;
    },
  };
  return box;
}

let trayHtml = '';
const tray = chipBox(() => trayHtml, true);
Object.defineProperty(tray, 'innerHTML', { set(v) { trayHtml = v; tray.chips(); } });
const step = chipBox(() => dom.get('cook-timers')?.innerHTML ?? '');
const live = { textContent: '' };
const open = () => dom.get('cook').open;
document.querySelectorAll = (sel) => {
  if (!dom.get('cook').innerHTML) return [];
  if (sel === '[data-timer-tray]') return [tray];
  if (sel === '[data-timer]') return [...step.chips(), ...tray.chips()];
  return sel === '[data-timer-live]' ? [live] : [];
};
const cook = dom.get('cook');
cook.querySelector = () => ({});
cook.querySelectorAll = (sel) => (sel === '[data-timer]' ? [...step.chips(), ...tray.chips()] : []);
cook.contains = (el) => [...step.chips(), ...tray.chips(), dom.get('cook-next')].includes(el);

const { state, timersRunning } = await import('../public/ui/core.js');
const { openCook, closeCook } = await import('../public/ui/cook.js');
const { renderRecipe } = await import('../public/ui/recipe.js');

const recipe = (id, n, ...texts) => makeRecipe(id, n, {
  title: id === 'rice' ? 'Plain rice' : 'Beef stew',
  components: [{ name: 'Main', ingredients: [], steps: texts.map((text) => ({ text })) }],
});
const rice = recipe('rice', 1, 'Rinse.', 'Simmer for 10 minutes.', 'Rest for 5 minutes.');
const stew = recipe('stew', 2, 'Brown the beef.', 'Add the stock.', 'Simmer for 20 minutes.');
state.recipes = [rice, stew];

function cooking(r) {
  if (open()) closeCook();
  location.hash = `#/r/${r.id}`;
  trayHtml = '';
  tray.dataset = {};
  openCook(r);
  dom.get('cook-next').focus = () => { document.activeElement = dom.get('cook-next'); };
}
const tap = (el) => { el.focus(); fire('click', { target: el }); };
const press = (key) => fire('keydown', { key, target: document.activeElement, preventDefault() {} });
const where = () => dom.get('cook-where').textContent;
const clearTimers = () => { for (let n = 0; n < 9 && tray.chips().length; n++) tap(tray.chips()[0]); };
const clock = (t) => t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });

test('cook mode: the arrow keys keep working after the control that had focus is gone, or after a click on the step', (t) => {
  clock(t);
  cooking(rice);
  press('ArrowRight');
  assert.equal(where(), 'Step 2 of 3');
  tap(step.chips()[0]); // start this step's timer: its chip has focus and goes with the step
  press('ArrowRight');
  assert.equal(where(), 'Step 3 of 3');
  assert.ok(document.activeElement === dom.get('cook-next'), 'focus stays in cook mode');
  document.activeElement = document.body; // a click on the step's text
  press('ArrowLeft');
  assert.equal(where(), 'Step 2 of 3');
  press('ArrowRight');
  tap(tray.chips()[0]); // stop the timer of step 2: it leaves the tray
  assert.equal(tray.chips().length, 0);
  assert.ok(document.activeElement === dom.get('cook-next'), 'focus moves on from a timer that left the tray');
  closeCook();
  press('ArrowLeft');
  assert.equal(where(), 'Step 3 of 3', 'no step changes once cook mode is closed');
});

test('cook mode: a step change closes the open ingredient list, and focus on an ingredient in it moves on', (t) => {
  clock(t);
  cooking(rice);
  const pane = dom.get('cook-ings');
  let desktop = false; // there the list is a pane beside the step, always drawn
  const box = Object.defineProperty({ closest: (sel) => (sel === '.cook-ings' ? pane : null) }, 'offsetParent',
    { get: () => (desktop || pane.dataset.open === 'true' ? pane : null) });
  const { contains } = cook;
  cook.contains = (el) => el === box || contains(el);
  t.after(() => { cook.contains = contains; });

  pane.dataset.open = 'true';
  document.activeElement = box;
  press('ArrowRight');
  assert.equal(pane.dataset.open, 'false');
  assert.ok(document.activeElement === dom.get('cook-next'), 'focus stays in cook mode');

  desktop = true;
  document.activeElement = box;
  press('ArrowRight');
  assert.equal(where(), 'Step 3 of 3');
  assert.ok(document.activeElement === box, 'a visible ingredient keeps focus');
  closeCook();
});

test('a timer of another recipe names that recipe, in cook mode and when it ends', (t) => {
  clock(t);
  cooking(rice);
  press('ArrowRight');
  press('ArrowRight');
  tap(step.chips()[0]); // rice, step 3: 5 minutes
  press('ArrowLeft');
  assert.deepEqual(tray.chips().map((c) => c.text), ['Step 3 · 5:00'], 'its own recipe is on screen: the step says it all');

  cooking(stew);
  assert.deepEqual(tray.chips().map((c) => c.text), ['Plain rice · Step 3 · 5:00'], 'the stew has a step 3 as well');
  t.mock.timers.tick(300_000);
  assert.equal(dom.get('toast').textContent, 'Timer done: 5 min (Plain rice · Step 3)');
  assert.equal(live.textContent, 'Timer done: 5 minutes (Plain rice · Step 3)', 'the line only a screen reader gets has the unit as a word');
  assert.deepEqual(tray.chips().map((c) => c.text), ['Plain rice · Step 3 · 5 min done']);
  clearTimers();
  closeCook();
});

test('timers that ended while the phone slept are all named when it wakes', (t) => {
  clock(t);
  cooking(rice);
  for (const r of [rice, stew]) {
    cooking(r);
    press('ArrowRight');
    press('ArrowRight');
    tap(step.chips()[0]);
  }
  assert.equal(timersRunning(), true, 'a reload for a new app version waits');
  t.mock.timers.setTime(Date.now() + 3_600_000); // asleep: no interval ran, and both ends have passed
  t.mock.timers.tick(500);
  assert.equal(dom.get('toast').textContent, 'Timer done: 5 min (Plain rice · Step 3), 20 min (Step 3)');
  assert.equal(timersRunning(), false);
  for (const c of [...step.chips()]) tap(c);
  clearTimers();
  closeCook();
});

// ---------- a recipe that is edited ----------

/** Cook `texts` (a list, or { part: list }) as the recipe "rice" reads now. */
function cookEdited(texts) {
  const parts = Array.isArray(texts) ? { Main: texts } : texts;
  const r = makeRecipe('rice', 1, {
    title: 'Plain rice',
    components: Object.entries(parts).map(([name, list]) => ({ name, ingredients: [], steps: list.map((text) => ({ text })) })),
  });
  state.recipes = [r, stew];
  cooking(r);
  return r;
}
const chipStates = () => step.chips().map((c) => c.dataset.state);
const inTray = () => tray.chips().map((c) => c.text);

test('cook mode resumes after the steps that were done, and an edit never makes it skip one', (t) => {
  const before = globalThis.localStorage;
  t.after(() => { closeCook(); globalThis.localStorage = before; state.recipes = [rice, stew]; });
  const saved = new Map();
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
  const text = () => dom.get('cook-text').textContent;
  const STEPS = ['Rinse.', 'Soak.', 'Boil.', 'Rest.', 'Serve.'];
  /** Leave STEPS at "Rest.", edit the recipe, open cook mode again: the step it shows. */
  const resumed = (edited, from = STEPS) => {
    saved.clear();
    cookEdited(from);
    for (let n = 0; n < 3; n++) press('ArrowRight');
    assert.equal(text(), 'Rest.');
    cookEdited(edited);
    return text();
  };
  assert.equal(resumed(STEPS), 'Rest.', 'not edited');
  assert.equal(resumed(['Rinse.', 'Soak.', 'Boil.', 'Rest.', 'Fluff.', 'Serve.']), 'Rest.', 'a later step added');
  assert.equal(resumed(['Rinse.', 'Boil.', 'Rest.', 'Serve.']), 'Boil.', 'an earlier step removed: from there on, not past Rest');
  assert.equal(resumed(['Rinse.', 'Soak.', 'Salt the water.', 'Boil.', 'Rest.', 'Serve.']), 'Salt the water.', 'a step added before it');
  assert.equal(resumed(['Rinse.', 'Soak.', 'Boil for an hour.', 'Rest.', 'Serve.']), 'Boil for an hour.', 'a step done differently now');
  assert.equal(resumed(['Rinse.', 'Soak.', 'Boil.', 'Serve.']), 'Serve.', 'the step itself removed');
  assert.equal(resumed(['Soak.', 'Rinse.', 'Boil.', 'Rest.', 'Serve.']), 'Soak.', 'another order: from the top');
  assert.equal(resumed(['Rinse.', 'Soak.']), 'Soak.', 'the end removed: the last step there is');
  const parts = { Rice: ['Rinse.', 'Season.'], Sauce: ['Season.', 'Rest.'] };
  assert.equal(resumed(parts, parts), 'Rest.');
  assert.equal(resumed({ Sauce: parts.Sauce, Rice: ['Rinse.', 'Season.'] }, parts), 'Season.');
  assert.match(dom.get('cook-where').textContent, /^Sauce · Step 1 of 4$/);

  for (const old of [3, '3', null, {}, [3], [null], ['Rinse.'], { length: 2 }]) {
    saved.set('rb:cook:rice', JSON.stringify(old));
    cookEdited(STEPS);
    assert.equal(text(), 'Rinse.', `a step number on its own, or a damaged value: ${JSON.stringify(old)}`);
  }
});

test('a running timer stays with its step when the recipe is edited, under its new number', (t) => {
  clock(t);
  t.after(() => { clearTimers(); closeCook(); state.recipes = [rice, stew]; });
  cookEdited(['Rinse.', 'Simmer for 10 minutes.', 'Rest for 5 minutes.']);
  press('ArrowRight');
  tap(step.chips()[0]);
  cookEdited(['Simmer for 10 minutes.', 'Rest for 5 minutes.']);
  assert.deepEqual(chipStates(), ['running']);
  assert.deepEqual(inTray(), []);
  press('ArrowRight');
  assert.deepEqual(chipStates(), ['idle'], 'the rest has not begun');
  assert.deepEqual(inTray(), ['Step 1 · 10:00']);
  cookEdited(['Rinse.', 'Soak for 10 minutes.', 'Simmer for 10 minutes.']);
  press('ArrowRight');
  assert.deepEqual(chipStates(), ['idle'], 'the soak has not begun');
  assert.deepEqual(inTray(), ['Step 3 · 10:00']);
});

test('a running timer whose step is gone, changed or no longer clear stays in the tray and rings', (t) => {
  clock(t);
  t.after(() => { clearTimers(); closeCook(); state.recipes = [rice, stew]; });
  const twice = ['Rest for 5 minutes.', 'Fold.', 'Rest for 5 minutes.'];
  for (const [from, to] of [
    [['Simmer for 5 minutes.', 'Serve.'], ['Serve.']],
    [['Simmer for 5 minutes.', 'Serve.'], ['Simmer for 8 minutes.', 'Serve.']],
    [twice, ['Fold.', 'Rest for 5 minutes.']],
    [['Rest for 5 minutes.', 'Fold.'], twice],
    [{ Rice: ['Rest for 5 minutes.'], Sauce: ['Stir.'] }, { Sauce: ['Rest for 5 minutes.', 'Stir.'] }],
  ]) {
    cookEdited(from);
    tap(step.chips()[0]);
    cookEdited(from);
    assert.deepEqual(chipStates(), ['running'], 'not edited: on its step');
    const r = cookEdited(to);
    for (const s of r.components.flatMap((c) => c.steps)) {
      assert.deepEqual(chipStates(), /minutes/.test(s.text) ? ['idle'] : [], s.text);
      assert.deepEqual(inTray(), ['Step 1 · 5:00'], s.text);
      press('ArrowRight');
    }
    t.mock.timers.tick(300_000);
    assert.equal(dom.get('toast').textContent, 'Timer done: 5 min (Step 1)');
    assert.deepEqual(inTray(), ['Step 1 · 5 min done']);
    clearTimers();
  }
});

test('two steps that read the same have their own timers, and the recipe page shows the timers of cook mode', (t) => {
  clock(t);
  t.after(() => { clearTimers(); closeCook(); state.recipes = [rice, stew]; });
  const drawn = (html) => [...html.matchAll(/data-timer="([^"]*)"/g)].map((m) => m[1]);
  cookEdited({ 'Rice & "peas"': ['Rest for 5 minutes.', 'Simmer for 10 minutes, then rest for 2 minutes.'], Sauce: ['Rest for 5 minutes.', 'Rest for 5 minutes.'] });
  const chips = [];
  for (let n = 0; n < 4; n++) {
    chips.push(...drawn(dom.get('cook-timers').innerHTML));
    press('ArrowRight');
  }
  assert.equal(new Set(chips).size, 5, 'each chip is a timer of its own');
  closeCook();
  const byId = document.querySelector;
  document.querySelector = (sel) => (sel.startsWith('.recipe-') ? { addEventListener() {} } : byId(sel));
  renderRecipe('rice');
  document.querySelector = byId;
  assert.deepEqual(drawn(dom.get('view').innerHTML), chips);
});
