// The Today card on Home: the pick (lib/today.mjs), the markup and the mounted card (public/features/today.mjs),
// and the installer (today-feature.js). There is no DOM in node:test: small stand-ins record what is drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dayOf, hasSteps, pickToday } from '../lib/today.mjs';
import * as todayLib from '../lib/today.mjs'; // msUntilMidnight, read through the namespace so the other tests run without it
import { DAYS } from '../lib/plan.mjs';

globalThis.document = {
  head: { append() {} }, querySelectorAll: () => [], createElement: () => ({}), addEventListener() {}, removeEventListener() {},
};
const { renderToday, mount } = await import('../public/features/today.mjs');
const { install } = await import('../public/features/today-feature.js');

const recipe = (id, title = `Title ${id}`, steps = true) => ({
  id, title, components: [{ name: 'Main', ingredients: [], steps: steps ? [{ text: 'Cook.' }] : [] }],
});
const bank = [recipe('a'), recipe('b'), recipe('c'), recipe('bare', 'No steps', false)];
const plan = (...items) => ({ version: 1, items });

test('dayOf maps the local weekday onto the plan days, Monday first', () => {
  // 2026-12-07 is a Monday (local time: the constructor with parts is local).
  const week = [7, 8, 9, 10, 11, 12, 13].map((d) => dayOf(new Date(2026, 11, d, 12)));
  assert.deepEqual([...week], [...DAYS]);
});

test('pickToday: several meals today give the first and a count of the others', () => {
  const pick = pickToday(plan({ recipe: 'b', day: 'wed' }, { recipe: 'a', day: 'wed' }, { recipe: 'c', day: 'thu' }), bank, 'wed');
  assert.equal(pick.recipe.id, 'b');
  assert.equal(pick.more, 1);
  assert.equal(pick.fromAnyDay, false);
});

test('pickToday: with nothing today, the first any-day meal, marked as from the week', () => {
  const pick = pickToday(plan({ recipe: 'c', day: 'thu' }, { recipe: 'b', day: null }, { recipe: 'a', day: null }), bank, 'wed');
  assert.equal(pick.recipe.id, 'b');
  assert.equal(pick.fromAnyDay, true);
  assert.equal(pick.more, 1);
});

test('pickToday: a meal for today wins over an any-day meal; nothing planned gives null', () => {
  assert.equal(pickToday(plan({ recipe: 'a', day: null }, { recipe: 'c', day: 'wed' }), bank, 'wed').recipe.id, 'c');
  assert.equal(pickToday(plan({ recipe: 'c', day: 'thu' }), bank, 'wed'), null);
  assert.equal(pickToday(null, bank, 'wed'), null);
  assert.equal(pickToday(plan(), bank, 'wed'), null);
});

test('pickToday: a planned recipe that is no longer in the bank is skipped', () => {
  const pick = pickToday(plan({ recipe: 'gone', day: 'wed' }, { recipe: 'a', day: 'wed' }), bank, 'wed');
  assert.equal(pick.recipe.id, 'a');
  assert.equal(pick.more, 0);
  assert.equal(pickToday(plan({ recipe: 'gone', day: 'wed' }), bank, 'wed'), null);
});

test('hasSteps tells a cookable recipe from one without steps', () => {
  assert.equal(hasSteps(bank[0]), true);
  assert.equal(hasSteps(bank[3]), false);
  assert.equal(hasSteps(null), false);
});

test('renderToday: the card names the day, links the recipe and offers Start cooking', () => {
  const html = renderToday(pickToday(plan({ recipe: 'a', day: 'wed' }, { recipe: 'b', day: 'wed' }), bank, 'wed'));
  assert.match(html, /Today · Wednesday/);
  assert.match(html, /<a href="#\/r\/a">Title a<\/a>/);
  assert.match(html, /<button type="button" class="rbf-btn rbf-btn-primary" data-start="a">Start cooking<\/button>/);
  assert.match(html, /and 1 more today · <a href="#\/plan">See the plan<\/a>/);
  assert.equal(renderToday(null), '');
});

test('renderToday: an any-day meal says where it comes from; a recipe without steps links instead of cooking', () => {
  const html = renderToday(pickToday(plan({ recipe: 'bare', day: null }), bank, 'wed'));
  assert.match(html, /Today · from this week’s plan/);
  assert.doesNotMatch(html, /data-start|Start cooking|more/);
  assert.match(html, /<a class="rbf-btn rbf-btn-primary" href="#\/r\/bare">Open the recipe<\/a>/);
});

test('renderToday escapes the title', () => {
  const evil = { ...recipe('x', '<img src=x onerror=alert(1)>"'), id: 'x' };
  const html = renderToday(pickToday(plan({ recipe: 'x', day: 'wed' }), [evil], 'wed'));
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&quot;/);
});

/** A mount-point stand-in and a storage that can change under it. */
function stand() {
  const el = {
    innerHTML: '', listeners: {},
    addEventListener(t, fn) { this.listeners[t] = fn; },
    removeEventListener(t) { delete this.listeners[t]; },
    replaceChildren() { this.innerHTML = ''; },
    ownerDocument: { listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; }, removeEventListener(t) { delete this.listeners[t]; } },
  };
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  return { el, storage, put: (p) => data.set('rb:week-plan', JSON.stringify(p)) };
}
const wednesday = () => new Date(2026, 11, 9, 12);

test('mount draws the card, follows rb:plan-change, empties itself without a meal and starts cooking', () => {
  const { el, storage, put } = stand();
  const started = [];
  put(plan({ recipe: 'a', day: 'wed' }));
  const card = mount(el, { recipes: bank, storage, css: false, now: wednesday, onStart: (id) => started.push(id) });
  assert.match(el.innerHTML, /Title a/);
  el.listeners.click({ target: { closest: (s) => (s === '[data-start]' ? { dataset: { start: 'a' } } : null) } });
  el.listeners.click({ target: { closest: () => null } });
  assert.deepEqual([...started], ['a']);

  const changed = plan({ recipe: 'b', day: 'wed' });
  put(changed);
  el.ownerDocument.listeners['rb:plan-change']({ detail: { plan: changed } });
  assert.match(el.innerHTML, /Title b/);

  put(plan({ recipe: 'a', day: 'fri' }));
  el.ownerDocument.listeners['rb:plan-change']({ detail: { plan: plan({ recipe: 'a', day: 'fri' }) } });
  assert.equal(el.innerHTML, '', 'nothing today and no any-day meal: the mount stays empty');

  card.destroy();
  assert.deepEqual(Object.keys(el.listeners), []);
  assert.deepEqual(Object.keys(el.ownerDocument.listeners), []);
});

test('mount follows the storage event of another tab', () => {
  const { el, storage, put } = stand();
  const handlers = {};
  globalThis.window = { addEventListener: (t, fn) => { handlers[t] = fn; }, removeEventListener: (t) => { delete handlers[t]; } };
  try {
    const card = mount(el, { recipes: bank, storage, css: false, now: wednesday });
    assert.equal(el.innerHTML, '');
    put(plan({ recipe: 'c', day: null }));
    handlers.storage({ key: 'rb:other' });
    assert.equal(el.innerHTML, '', 'another key is not the plan');
    handlers.storage({ key: 'rb:week-plan' });
    assert.match(el.innerHTML, /Title c/);
    card.destroy();
    assert.equal(handlers.storage, undefined);
  } finally {
    delete globalThis.window;
  }
});

const HOUR = 3_600_000;

test('msUntilMidnight: the time to the next local midnight, on a 24, 23 and 25 hour day', (t) => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Stockholm'; // clocks go forward on 29 March 2026 and back on 25 October 2026
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  const { msUntilMidnight } = todayLib;
  assert.equal(typeof msUntilMidnight, 'function');
  assert.equal(msUntilMidnight(new Date(2026, 11, 9, 0, 0)), 24 * HOUR, 'at midnight itself: the next one, a day on');
  assert.equal(msUntilMidnight(new Date(2026, 11, 9, 23, 0)), HOUR);
  assert.equal(msUntilMidnight(new Date(2026, 11, 9, 23, 59, 59, 500)), 500);
  assert.equal(msUntilMidnight(new Date(2026, 2, 29, 0, 0)), 23 * HOUR, 'spring forward: a 23 hour day');
  assert.equal(msUntilMidnight(new Date(2026, 2, 29, 1, 30)), 21.5 * HOUR, 'before the change');
  assert.equal(msUntilMidnight(new Date(2026, 2, 29, 12, 0)), 12 * HOUR, 'after the change');
  assert.equal(msUntilMidnight(new Date(2026, 9, 25, 0, 0)), 25 * HOUR, 'fall back: a 25 hour day');
  assert.equal(msUntilMidnight(new Date(2026, 9, 25, 12, 0)), 12 * HOUR);
  for (const at of [new Date(2026, 2, 29, 0, 0), new Date(2026, 9, 25, 0, 0), new Date(2026, 11, 13, 22, 15)]) {
    const next = new Date(at.getTime() + msUntilMidnight(at));
    assert.equal(next.getHours(), 0, String(at));
    assert.equal(next.getMinutes(), 0, String(at));
    assert.notEqual(dayOf(next), dayOf(at), String(at));
  }
  assert.ok(Number.isNaN(msUntilMidnight(new Date(NaN))), 'a broken date gives no time');
});

/** Timers that only run when the test says so. */
function fakeTimers() {
  const timers = new Map();
  let last = 0;
  return {
    timers,
    setTimer: (fn, ms) => { timers.set(++last, { fn, ms }); return last; },
    clearTimer: (id) => { timers.delete(id); },
    fire() {
      const [[id, { fn }]] = timers;
      timers.delete(id);
      fn();
    },
    only: () => { assert.equal(timers.size, 1, 'one timer, never a polling interval'); return [...timers.values()][0].ms; },
  };
}

test('mount redraws at the next local midnight, and when the page comes back on a later day', () => {
  const { el, storage, put } = stand();
  const clock = fakeTimers();
  let now = new Date(2026, 11, 9, 23, 0); // Wednesday, 23:00
  el.ownerDocument.visibilityState = 'visible';
  put(plan({ recipe: 'a', day: 'wed' }, { recipe: 'b', day: 'thu' }, { recipe: 'c', day: 'sat' }));
  const card = mount(el, { recipes: bank, storage, css: false, now: () => now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  assert.match(el.innerHTML, /Title a/);
  assert.equal(clock.only(), HOUR, 'set for midnight');

  now = new Date(2026, 11, 10, 0, 0);
  clock.fire();
  assert.match(el.innerHTML, /Title b/, 'Thursday after midnight');
  assert.equal(clock.only(), 24 * HOUR, 'set again for the next midnight');

  // A phone asleep through Friday's midnight: the page comes back on Saturday before the timer has run.
  now = new Date(2026, 11, 12, 7, 30);
  el.ownerDocument.visibilityState = 'hidden';
  el.ownerDocument.listeners.visibilitychange({});
  assert.match(el.innerHTML, /Title b/, 'a hidden page is not redrawn');
  el.ownerDocument.visibilityState = 'visible';
  el.ownerDocument.listeners.visibilitychange({});
  assert.match(el.innerHTML, /Title c/, 'Saturday when it is seen again');
  assert.equal(clock.only(), 16.5 * HOUR, 'set again from the new time');

  // Back on the same day: the card is not drawn again (a focused button inside it keeps its focus).
  el.innerHTML = 'kept';
  el.ownerDocument.listeners.visibilitychange({});
  assert.equal(el.innerHTML, 'kept');

  card.destroy();
  assert.equal(clock.timers.size, 0, 'unmount clears the timer');
  assert.deepEqual(Object.keys(el.ownerDocument.listeners), []);
});

test('the installer mounts on Home only, and Start cooking opens the recipe page and then its cook mode', () => {
  const handlers = [];
  const navigated = [];
  const slot = {};
  const mounted = [];
  const rb = {
    recipes: () => bank,
    mount: (name) => (name === 'home-top' ? slot : null),
    navigate: (h) => navigated.push(h),
    on: (name, fn) => handlers.push([name, fn]),
  };
  let onStart;
  const destroyed = [];
  install(rb, { mountToday: (el, opts) => { onStart = opts.onStart; mounted.push([el, opts.recipes]); return { destroy: () => destroyed.push(1) }; } });
  const view = (detail) => handlers.filter(([n]) => n === 'view').forEach(([, fn]) => fn(detail));

  view({ name: 'plan' });
  assert.equal(mounted.length, 0);
  view({ name: 'home' });
  assert.equal(mounted.length, 1);
  assert.ok(mounted[0][0] === slot, 'mounted in the home-top slot');

  onStart('a');
  assert.deepEqual([...navigated], ['#/r/a']);
  let clicked = 0;
  const root = { querySelector: (s) => (s === '#cook-open' ? { click: () => clicked++ } : null) };
  view({ name: 'recipe', id: 'b', root });
  assert.equal(clicked, 0, 'another recipe page is left alone');
  onStart('a');
  view({ name: 'recipe', id: 'a', root });
  assert.equal(clicked, 1, 'cook mode opens once the recipe page is drawn');
  view({ name: 'recipe', id: 'a', root });
  assert.equal(clicked, 1, 'and only once');
  assert.ok(destroyed.length >= 1, 'the card is dropped when the view changes');
});

test('the module is precached, loaded by the registry and mapped to the design tokens', async () => {
  const [sw, index, css] = await Promise.all(['public/sw.js', 'public/features/index.js', 'public/styles.css']
    .map((p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8')));
  for (const f of ['/features/today-feature.js', '/features/today.mjs', '/features/today.css', '/lib/today.mjs']) assert.ok(sw.includes(`'${f}'`), f);
  assert.match(index, /today-feature\.js/);
  assert.match(css, /:root \.rbf-today/);
});
