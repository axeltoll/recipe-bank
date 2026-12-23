// The installers in public/features/*-feature.js wire the self-contained modules into the dashboard through the
// rb API (docs/design/MOUNT-POINTS.md). There is no DOM in node:test, so this file runs them against a fake rb and
// small stand-ins for the few browser objects they touch, and checks what they register and render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { esc } from '../public/features/shared.mjs';
import { scaleRecipe, formatFactor } from '../lib/scale.mjs';

// ---------- browser stand-ins (set before the installers are imported) ----------

/** A tiny document: listeners by type, and what ensureStylesheet and recipe-editor.mjs read. */
function fakeDocument() {
  const listeners = new Map();
  return {
    listeners,
    documentElement: { dataset: {} },
    head: { append() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ dataset: {} }),
    addEventListener(type, fn) { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)); },
    dispatchEvent(e) { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; },
    /** Call the listeners of `type` with a plain event object; returns their results. */
    fire(type, event) { return (listeners.get(type) ?? []).map((fn) => fn(event)); },
  };
}
const doc = fakeDocument();
globalThis.document = doc;

const { install: installFilters } = await import('../public/features/filters-feature.js');
const { install: installScale, applyAmounts } = await import('../public/features/scale-feature.js');
const { install: installPlan } = await import('../public/features/plan-feature.js');
const { install: installHousehold } = await import('../public/features/household-feature.js');
const { install: installPacks } = await import('../public/features/packs-feature.js');
const { install: installEditor } = await import('../public/features/editor-feature.js');
const { householdTarget } = await import('../public/features/household-target.js');
const { features } = await import('../public/features/index.js');

// ---------- a fake rb ----------

function fakeRb({ recipes = [], queue = [], isStatic = false, stored = {}, mount = () => null, mounts = () => [] } = {}) {
  const handlers = new Map();
  const store = new Map(Object.entries(stored).map(([k, v]) => [k, JSON.stringify(v)]));
  const rb = {
    isStatic,
    filters: new Map(),
    routes: new Map(),
    toasts: [],
    navigated: [],
    refreshed: 0,
    reloaded: 0,
    recipes: () => recipes,
    recipe: (id) => recipes.find((r) => r.id === id),
    queue: () => queue,
    on(name, fn) {
      (handlers.get(name) ?? handlers.set(name, []).get(name)).push(fn);
      return () => {};
    },
    emit(name, detail) { for (const fn of handlers.get(name) ?? []) fn(detail); },
    addFilter(id, f) { rb.filters.set(id, f); return () => rb.filters.delete(id); },
    addRoute(name, def) { rb.routes.set(name, def); return () => rb.routes.delete(name); },
    mount,
    mounts,
    refresh() { rb.refreshed++; },
    async reload() { rb.reloaded++; },
    navigate(hash) { rb.navigated.push(hash); },
    store: {
      get: (k, fallback) => (store.has(k) ? JSON.parse(store.get(k)) : fallback),
      set: (k, v) => store.set(k, JSON.stringify(v)),
      remove: (k) => store.delete(k),
    },
    stored: (k) => (store.has(k) ? JSON.parse(store.get(k)) : undefined),
    toast: (t) => rb.toasts.push(t),
    esc,
    icon: (name) => `<svg data-icon="${name}"></svg>`,
  };
  return rb;
}

/** A mount-point stand-in that records markup and listeners. */
function fakeElement(extra = {}) {
  return {
    innerHTML: '',
    dataset: {},
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    dispatchEvent() { return true; },
    querySelector: () => null,
    insertAdjacentHTML(where, html) { this.innerHTML += html; },
    ...extra,
  };
}

const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const alpha = {
  id: 'alpha', title: 'Alpha', serves: '4', tags: ['quick', 'high protein'],
  nutrition: { per: 'serving', calories: 500, protein_g: 45 },
  components: [{ name: 'Main', steps: [], ingredients: [ing('Chicken', 'chicken', '800g'), ing('Salt', 'salt', 'a pinch'), ing('Oil', 'cooking oil', null)] }],
};
const beta = {
  id: 'beta', title: 'Beta', serves: null, tags: ['quick'],
  components: [{ name: 'All', steps: [], ingredients: [ing('Pork mince', 'pork', '500g'), ing('Chicken', 'chicken', '2 per person')] }],
};

// ---------- tests ----------

test('features/index.js lists seven loaders and each module exports install()', async () => {
  assert.equal(features.length, 7);
  for (const load of features) assert.equal(typeof (await load()).install, 'function');
});

test('filters: three rb filters over one stored state; each clears only its own section', () => {
  const rb = fakeRb({ recipes: [alpha, beta], stored: { 'rb:filters-extra': { without: ['pork'], tags: ['quick'], minProtein: 40 } } });
  installFilters(rb);
  assert.deepEqual([...rb.filters.keys()], ['without', 'tags', 'nutrition']);
  const f = (id) => rb.filters.get(id);

  assert.equal(f('without').test(alpha), true);
  assert.equal(f('without').test(beta), false, 'beta lists pork');
  assert.equal(f('tags').test(beta), true);
  assert.equal(f('nutrition').test(alpha), true, '45 g protein ≥ 40');
  assert.equal(f('nutrition').test(beta), false, 'beta states no protein, so an active filter hides it');
  assert.deepEqual([f('without').active(), f('tags').active(), f('nutrition').active()], [1, 1, 1]);
  assert.deepEqual(f('without').describe(), ['without pork']);
  assert.deepEqual(f('tags').describe(), ['tag: quick']);
  assert.deepEqual(f('nutrition').describe(), ['≥ 40 g protein']);

  f('without').clear();
  assert.deepEqual(rb.stored('rb:filters-extra'), { without: [], tags: ['quick'], minProtein: 40, maxCalories: null });
  assert.equal(f('without').test(beta), true);
  f('nutrition').clear();
  assert.equal(f('nutrition').active(), 0);
  assert.deepEqual(f('nutrition').describe(), []);
  assert.equal(f('tags').active(), 1, 'tags untouched');
});

test('filters: the × of one chip clears that condition and keeps the others of its section', () => {
  const rb = fakeRb({ recipes: [alpha, beta], stored: { 'rb:filters-extra': { without: ['pork', 'egg'], tags: ['quick', 'high protein'], minProtein: 40, maxCalories: 600 } } });
  installFilters(rb);
  const f = (id) => rb.filters.get(id);
  f('without').clear('without egg');
  assert.deepEqual(f('without').describe(), ['without pork']);
  assert.equal(f('without').test(beta), false, 'pork is still left out');
  f('tags').clear('tag: quick');
  assert.deepEqual(f('tags').describe(), ['tag: high protein']);
  f('nutrition').clear('≥ 40 g protein');
  assert.deepEqual(f('nutrition').describe(), ['≤ 600 kcal']);
  assert.deepEqual(rb.stored('rb:filters-extra'), { without: ['pork'], tags: ['high protein'], minProtein: null, maxCalories: 600 });
  f('nutrition').clear('≤ 600 kcal');
  assert.equal(f('nutrition').active(), 0);
});

test('filters: one section per mount point on the home view, and a chip click updates the shared state', () => {
  const slots = { 'filter-exclude': fakeElement(), 'filter-tags': fakeElement(), 'filter-nutrition': fakeElement() };
  const rb = fakeRb({ recipes: [alpha, beta], mount: (name) => slots[name] ?? null });
  installFilters(rb);
  rb.emit('view', { name: 'home' });
  assert.match(slots['filter-exclude'].innerHTML, /data-group="without"/);
  assert.doesNotMatch(slots['filter-exclude'].innerHTML, /data-group="tags"|data-group="nutrition"/);
  assert.match(slots['filter-tags'].innerHTML, /data-group="tags"/);
  assert.match(slots['filter-nutrition'].innerHTML, /data-group="nutrition"/);

  // The module's own click handler, as a browser would call it for a click on the "pork" chip.
  const chip = { dataset: { without: 'pork' }, setAttribute() {} };
  slots['filter-exclude'].listeners.click({ target: { closest: (sel) => (sel === '[data-without]' ? chip : null) } });
  assert.deepEqual(rb.stored('rb:filters-extra').without, ['pork']);
  assert.equal(rb.refreshed, 1);
  assert.equal(rb.filters.get('without').test(beta), false);

  // "Clear all" in the dashboard: clear(), then the grid redraws and the chips catch up.
  rb.filters.get('without').clear();
  rb.emit('grid', {});
  assert.match(slots['filter-exclude'].innerHTML, /data-without="pork" aria-pressed="false"/);

  // Leaving home unmounts every section.
  rb.emit('view', { name: 'recipe' });
  assert.equal(slots['filter-tags'].innerHTML, '');
});

/** One .ing-amt hook: the amount text, plus any "not scaled" note applyAmounts appends. */
function amtSpan(ci, ii, amount) {
  const text = { textContent: amount ?? 'amount not given' };
  const kids = [text];
  return {
    dataset: { ci: String(ci), ii: String(ii), amount: amount ?? '' },
    text,
    querySelector(sel) {
      if (sel === '.ing-amt-text') return text;
      if (String(sel).includes('not-scaled')) return kids.find((kid) => kid.dataset && Object.hasOwn(kid.dataset, 'notScaled')) ?? null;
      return null;
    },
    append(child) {
      child.remove = () => {
        const at = kids.indexOf(child);
        if (at >= 0) kids.splice(at, 1);
      };
      kids.push(child);
    },
  };
}

test('scaling: scaled amounts replace the text and are marked; the creator\'s words come back', () => {
  const spans = [amtSpan(0, 0, '800g'), amtSpan(0, 1, 'a pinch'), amtSpan(0, 2, null)];
  const root = { querySelectorAll: () => spans };

  applyAmounts(root, scaleRecipe(alpha, 2));
  assert.equal(spans[0].text.textContent, '1600g');
  assert.equal(spans[0].dataset.scaled, 'true');
  assert.equal(spans[0].dataset.amount, '800g', 'the creator\'s words stay in data-amount');
  assert.equal(spans[1].text.textContent, 'a pinch', 'words are not scaled');
  assert.equal(spans[1].dataset.scaled, undefined);
  assert.equal(spans[2].text.textContent, 'amount not given', 'an unstated amount never gets a number');

  applyAmounts(root, null);
  assert.equal(spans[0].text.textContent, '800g');
  assert.equal(spans[0].dataset.scaled, undefined);
});

test('scaling: the words for a screen reader follow the amount, there and back', () => {
  const span = amtSpan(0, 0, '800g');
  const said = { textContent: '800 grams' };
  const { querySelector } = span;
  span.querySelector = (sel) => (sel === '.ing-amt-said' ? said : querySelector(sel));
  const root = { querySelectorAll: () => [span] };
  applyAmounts(root, scaleRecipe(alpha, 2));
  assert.equal(said.textContent, '1600 grams');
  applyAmounts(root, null);
  assert.equal(said.textContent, '800 grams');
});

test('scaling: kept amounts are marked not scaled on the recipe page and in cook mode, and the mark goes at the original factor', () => {
  const page = [amtSpan(0, 0, '800g'), amtSpan(0, 1, 'a pinch'), amtSpan(0, 2, null)];
  const cook = [amtSpan(0, 0, '800g'), amtSpan(0, 1, 'a pinch'), amtSpan(0, 2, null)];
  const pageRoot = { querySelectorAll: () => page };
  const cookRoot = { querySelectorAll: () => cook };
  const kept = (span) => span.querySelector('[data-not-scaled]');
  const slot = fakeElement({ querySelector: (sel) => (sel === '[data-scale]' ? inner : null) });
  const inner = fakeElement();
  const rb = fakeRb({ recipes: [alpha], mount: (name) => (name === 'recipe-scaling' ? slot : null) });
  installScale(rb);
  rb.emit('view', { name: 'recipe', recipe: alpha, root: pageRoot });

  inner.listeners.click({ target: { closest: (sel) => (sel === '[data-step]' ? { dataset: { step: '1' } } : null) } });
  assert.equal(page[0].dataset.scaled, 'true');
  assert.equal(kept(page[1])?.textContent, 'not scaled (given in words)');
  assert.equal(kept(page[1])?.className, 'rbf-orig');
  assert.equal(kept(page[2]) === null, true, 'an unstated amount is not a kept amount');
  assert.equal(page[1].text.textContent, 'a pinch');

  rb.emit('cook', { recipe: alpha, open: true, root: cookRoot });
  assert.equal(kept(cook[1])?.textContent, 'not scaled (given in words)');
  assert.equal(kept(cook[0]) === null, true, 'a scaled amount is not also marked not scaled');

  const rate = [amtSpan(0, 1, '2 per person')];
  applyAmounts({ querySelectorAll: () => rate }, scaleRecipe(beta, 2));
  assert.equal(rate[0].querySelector('[data-not-scaled]')?.textContent, 'not scaled (already per person or per item)');
  applyAmounts({ querySelectorAll: () => rate }, null);
  assert.equal(rate[0].querySelector('[data-not-scaled]') === null, true);

  inner.listeners.click({ target: { closest: (sel) => (sel === '[data-reset]' ? {} : null) } });
  assert.equal(kept(page[1]) === null, true);
  assert.equal(kept(cook[1]) === null, true);
  assert.equal(page[0].dataset.scaled, undefined);
  assert.equal(page[0].text.textContent, '800g');
});

test('an amount unchanged by rounding is not marked scaled on the recipe page', () => {
  const cups = {
    serves: '6',
    components: [{ ingredients: [
      { item: 'Milk', amount: '1 cup', basis: 'spoken' },
      { item: 'Flour', amount: '2 cups', basis: 'spoken' },
    ] }],
  };
  // What lib/scale.mjs returns at 6.1/6: rounding prints "1 cup" again, but the amount was scaled, so the
  // purchase list can add it. Built by hand so this checks the page's rule on its own.
  const milk = { ...cups.components[0].ingredients[0], scaled: true, originalAmount: '1 cup', scaleReason: 'scaled' };
  const flour = { ...cups.components[0].ingredients[1], amount: '2.03 cups', scaled: true, originalAmount: '2 cups', scaleReason: 'scaled' };
  const scaled = { ...cups, scale: { factor: 6.1 / 6 }, components: [{ ingredients: [milk, flour] }] };
  const span = (ii, amount) => {
    const text = { textContent: amount };
    return { dataset: { ci: '0', ii: String(ii), amount }, text, querySelector: (sel) => (sel === '.ing-amt-text' ? text : null) };
  };
  const spans = [span(0, '1 cup'), span(1, '2 cups')];
  applyAmounts({ querySelectorAll: () => spans }, scaled);
  assert.equal(milk.scaled, true, 'the library still reports scaled when the text did not change');
  assert.equal(milk.amount, '1 cup');
  assert.equal(spans[0].text.textContent, '1 cup');
  assert.equal(spans[0].dataset.scaled, undefined);
  assert.notEqual(flour.amount, flour.originalAmount);
  assert.equal(spans[1].text.textContent, flour.amount);
  assert.equal(spans[1].dataset.scaled, 'true');

  spans[0].dataset.scaled = 'true';
  spans[0].text.textContent = '2 cups';
  applyAmounts({ querySelectorAll: () => spans }, scaled);
  assert.equal(spans[0].text.textContent, '1 cup');
  assert.equal(spans[0].dataset.scaled, undefined);
});

test('scaling: the control goes into recipe-scaling on recipe pages only', () => {
  const slot = fakeElement({ querySelector: (sel) => (sel === '[data-scale]' ? inner : null) });
  const inner = fakeElement();
  const rb = fakeRb({ recipes: [alpha], mount: (name) => (name === 'recipe-scaling' ? slot : null) });
  installScale(rb);
  rb.emit('view', { name: 'home' });
  assert.equal(slot.innerHTML, '');
  rb.emit('view', { name: 'recipe', recipe: alpha, root: { querySelectorAll: () => [] } });
  assert.match(slot.innerHTML, /data-scale/);
  assert.match(inner.innerHTML, /class="rbf rbf-scale"/);
  assert.doesNotMatch(inner.innerHTML, /rbf-scale-list/, 'the page keeps its own ingredient list');
});

test('scaling: with a saved household, the household button is offered for servings and never for counted items', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = JSON.stringify({ people: { adult: 2, child6to10: 1 } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => (k === 'recipe-bank:household' ? saved : null) } });
  try {
    const servings = householdTarget().servings;
    // Installs the scaler on a recipe with this `serves`; returns whether the household button is offered and,
    // when it is, the control's markup after it is clicked.
    const view = (serves) => {
      const inner = fakeElement();
      const button = fakeElement();
      const slot = fakeElement({
        querySelector: (sel) => (sel === '[data-scale]' ? inner : sel === '[data-scale-household]' && /data-scale-household/.test(slot.innerHTML) ? button : null),
      });
      const recipe = { ...alpha, serves };
      const rb = fakeRb({ recipes: [recipe], mount: (name) => (name === 'recipe-scaling' ? slot : null) });
      installScale(rb);
      rb.emit('view', { name: 'recipe', recipe, root: { querySelectorAll: () => [] } });
      const offered = /data-scale-household/.test(slot.innerHTML);
      if (offered) button.listeners.click();
      return { offered, control: inner.innerHTML };
    };
    for (const [serves, count] of [['4', 4], ['10 bowls', 10], ['4 generous servings', 4], ['Large pot makes 4 large servings', 4]]) {
      const { offered, control } = view(serves);
      assert.equal(offered, true, `${serves}: servings scale to the household`);
      assert.ok(control.includes(`Scaled ${esc(formatFactor(servings / count))}`), `${serves}: the button scales to ${servings} servings`);
    }
    for (const serves of ['about 12 nuggets', '9 rolls', '4 large burritos', 'Makes a big meal — 4 big burritos', null]) {
      assert.equal(view(serves).offered, false, `${serves}: no household button`);
    }
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

// The number typed under the shopping list ("feeds 7") also drives the recipe page.
test('scaling: a recipe without a serving count uses the number typed for it, marked as the reader\'s own', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const household = JSON.stringify({ people: { adult: 2 } });
  const view = (serves, numbers, saved = household) => {
    const getItem = (k) => {
      if (k === 'recipe-bank:household') return saved;
      if (k !== 'rb:serves-estimates') return null;
      if (numbers instanceof Error) throw numbers;
      return numbers;
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem } });
    const inner = fakeElement();
    const button = fakeElement();
    const slot = fakeElement({
      querySelector: (sel) => (sel === '[data-scale]' ? inner : sel === '[data-scale-household]' && /data-scale-household/.test(slot.innerHTML) ? button : null),
    });
    const recipe = { ...alpha, serves };
    const rb = fakeRb({ recipes: [recipe], mount: (name) => (name === 'recipe-scaling' ? slot : null) });
    installScale(rb);
    rb.emit('view', { name: 'recipe', recipe, root: { querySelectorAll: () => [] } });
    button.listeners.click?.();
    return { html: slot.innerHTML, control: inner.innerHTML };
  };
  try {
    for (const serves of ['7 burritos', null]) {
      const { html, control } = view(serves, JSON.stringify({ alpha: 8 }));
      assert.match(html, /data-scale-household/);
      assert.match(html, /This recipe feeds 8 \(your number\)\./);
      assert.ok(control.includes(`Scaled ${esc(formatFactor(2 / 8))}`), `${serves}: 2 of 8 portions`);
    }
    const stated = view('4', JSON.stringify({ alpha: 8 }));
    assert.doesNotMatch(stated.html, /your number|#\/plan/, 'the creator\'s number wins');
    assert.ok(stated.control.includes(`Scaled ${esc(formatFactor(2 / 4))}`));
    for (const numbers of [null, '{}', 'not json', '[1]', '{"alpha":"lots"}', new Error('blocked')]) {
      const { html } = view(null, numbers);
      assert.doesNotMatch(html, /data-scale-household|your number/, 'no number: no button');
      assert.match(html, /<a href="#\/plan">Plan page<\/a>/, 'but a pointer to where it is typed');
    }
    assert.doesNotMatch(view(null, JSON.stringify({ alpha: 8 }), null).html, /scale-household/, 'no household: as before');
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

test('household target: servings per meal from the saved profile, null without one', () => {
  const storage = (value) => () => ({ getItem: (k) => (k === 'recipe-bank:household' ? JSON.stringify(value) : null) });
  const t = householdTarget(storage({ people: { adult: 2, child6to10: 1 } }));
  assert.equal(t.servings, 2.6);
  assert.equal(t.description, '2 adults, 1 child aged 6-10');
  assert.equal(householdTarget(storage(null)), null);
  assert.equal(householdTarget(storage([1])), null);
  assert.equal(householdTarget(() => { throw new Error('blocked'); }), null);
  assert.equal(householdTarget(() => null), null);
});

test('week plan: a route with a header link, and "Add to week" on cards and recipe pages', () => {
  const slot = fakeElement({ dataset: { recipeId: 'alpha' } });
  const actions = fakeElement();
  const rb = fakeRb({ recipes: [alpha], mounts: () => [slot], mount: (name) => (name === 'recipe-actions' ? actions : null) });
  installPlan(rb);
  const route = rb.routes.get('plan');
  assert.equal(route.label, 'Week plan');
  assert.equal(route.layout, 'list');

  rb.emit('grid', { root: {} });
  assert.match(slot.innerHTML, /data-plan-add="alpha"/);
  rb.emit('view', { name: 'recipe', recipe: alpha });
  assert.match(actions.innerHTML, /data-plan-add="alpha"[^>]*>.*Add to week/);

  // "Add to week" only reports success when the stored plan gained the recipe, so give it working storage.
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
  });
  try {
    const button = { dataset: { planAdd: 'alpha' } };
    doc.fire('click', { target: { closest: (sel) => (sel === '[data-plan-add]' ? button : null) } });
    assert.deepEqual(rb.toasts, ['Added to this week: Alpha']);
    doc.fire('click', { target: { closest: () => ({ dataset: { planAdd: 'not-a-recipe' } }) } });
    assert.equal(rb.toasts.length, 1, 'an unknown id adds nothing');
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
});

// ---------- #/plan: the creator's amounts or the amounts to buy for the household ----------

/** localStorage with a saved household profile (or none) while `fn` runs. */
function withHousehold(profile, fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const value = profile ? JSON.stringify(profile) : null;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => (k === 'recipe-bank:household' ? value : null), setItem() {}, removeItem() {} },
  });
  try {
    return fn();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
}

/** A button of the amounts choice, read from the markup the route wrote. */
function choiceButton(value, pressed) {
  const attrs = { 'aria-pressed': pressed };
  return {
    dataset: { amounts: value },
    attrs,
    setAttribute(name, v) { attrs[name] = String(v); },
    getAttribute: (name) => attrs[name] ?? null,
  };
}

/**
 * The plan route installed with stand-in modules, rendered into a fake root. Returns the rb, the root's markup,
 * the stand-ins (with what they were mounted with and every update), and click(value) on the amounts choice.
 */
function planPage({ household = null, stored = {}, store = null, undoToast } = {}) {
  const made = { week: [], shop: [] };
  const part = (list) => (el, options) => {
    const ctl = { el, options, updates: [], destroyed: false, update(next) { ctl.updates.push(next); }, destroy() { ctl.destroyed = true; } };
    list.push(ctl);
    return ctl;
  };
  const rb = fakeRb({ recipes: [alpha, beta], stored });
  if (store) rb.store = store;
  rb.undoToast = undoToast;
  installPlan(rb, { mountWeek: part(made.week), mountShop: part(made.shop) });

  let choice = null;
  const els = {};
  const root = {
    innerHTML: '',
    querySelector(sel) {
      if (sel === '[data-amounts-choice]') {
        if (!/data-amounts-choice/.test(root.innerHTML)) return null;
        const buttons = [...root.innerHTML.matchAll(/<button[^>]*data-amounts="([a-z]+)"[^>]*aria-pressed="(true|false)"/g)]
          .map(([, value, on]) => choiceButton(value, on));
        choice = fakeElement({ buttons, querySelectorAll: (s) => (s === '[data-amounts]' ? buttons : []) });
        return choice;
      }
      if (sel === '[data-shop-said]') return /data-shop-said/.test(root.innerHTML) ? (els.said ??= { textContent: 'old words' }) : null;
      const name = /^\[data-part="([a-z]+)"\]$/.exec(sel)?.[1];
      if (!name || !root.innerHTML.includes(`data-part="${name}"`)) return null;
      els[name] ??= fakeElement({ part: name });
      return els[name];
    },
  };
  withHousehold(household, () => rb.routes.get('plan').render(root, '', rb));
  const click = (value) => {
    const btn = choice.buttons.find((b) => b.dataset.amounts === value);
    choice.listeners.click({ target: { closest: (sel) => (sel === '[data-amounts]' ? btn : null) } });
  };
  return { rb, root, made, get choice() { return choice; }, click, shop: made.shop[0], week: made.week[0], get said() { return els.said; } };
}
const family = { people: { adult: 2, child6to10: 1 } };
const pressed = (page) => Object.fromEntries(page.choice.buttons.map((b) => [b.dataset.amounts, b.attrs['aria-pressed']]));

test('#/plan without a household: the creator\'s amounts and no choice; the tip says a household gives amounts to buy', () => {
  const page = planPage({ stored: { 'rb:plan-amounts': 'household' } });
  assert.doesNotMatch(page.root.innerHTML, /data-amounts/, 'no choice to make');
  assert.equal(page.choice, null);
  assert.ok(page.shop, 'the shopping list is mounted');
  assert.equal(page.shop.options.household, false, 'a stored choice does nothing without a household');
  assert.equal(page.shop.el.part, 'list');
  assert.deepEqual(page.shop.options.recipes, [alpha, beta]);
  assert.match(page.root.innerHTML, /<a href="#\/household">household<\/a>[^<]*how much to buy/);
});

test('#/plan with a household: a two-way choice above the list switches to the purchase view and back, and is kept', () => {
  const page = planPage({ household: family });
  const html = page.root.innerHTML;
  assert.match(html, /<div class="segmented[^"]*"[^>]*role="group"[^>]*aria-label="[^"]+"[^>]*data-amounts-choice/);
  assert.ok(html.indexOf('data-amounts-choice') < html.indexOf('data-part="list"'), 'the choice sits above the list');
  assert.match(html, /<button type="button" data-amounts="creator" aria-pressed="true">Creator's amounts<\/button>/);
  assert.match(html, /<button type="button" data-amounts="household" aria-pressed="false">For your household<\/button>/);
  assert.equal(page.shop.options.household, false, 'the creator\'s amounts until the reader picks the household');

  page.click('household');
  assert.deepEqual(page.shop.updates, [{ household: true }]);
  assert.deepEqual(pressed(page), { creator: 'false', household: 'true' });
  assert.equal(page.rb.stored('rb:plan-amounts'), 'household');
  page.click('household');
  assert.equal(page.shop.updates.length, 1, 'the pressed button changes nothing');

  page.click('creator');
  assert.deepEqual(page.shop.updates.at(-1), { household: false });
  assert.deepEqual(pressed(page), { creator: 'true', household: 'false' });
  assert.equal(page.rb.stored('rb:plan-amounts'), 'creator');
});

test('#/plan: the stored choice is restored, an unknown value means the creator\'s amounts, and blocked storage is harmless', () => {
  const kept = planPage({ household: family, stored: { 'rb:plan-amounts': 'household' } });
  assert.equal(kept.shop.options.household, true);
  assert.match(kept.root.innerHTML, /data-amounts="household" aria-pressed="true"/);

  const odd = planPage({ household: family, stored: { 'rb:plan-amounts': { household: true } } });
  assert.equal(odd.shop.options.household, false);

  const blocked = { get() { throw new Error('denied'); }, set() { throw new Error('quota'); }, remove() { throw new Error('denied'); } };
  const page = planPage({ household: family, store: blocked });
  assert.equal(page.shop.options.household, false);
  page.click('household');
  assert.deepEqual(page.shop.updates, [{ household: true }], 'the switch works even when it cannot be remembered');
  assert.deepEqual(pressed(page), { creator: 'false', household: 'true' });
});

test('#/plan: leaving the page destroys both parts and drops the choice listener', () => {
  const page = planPage({ household: family });
  assert.equal(typeof page.choice.listeners.click, 'function');
  page.rb.emit('view', { name: 'plan' });
  assert.equal(page.shop.destroyed, false, 'the plan view itself keeps them');
  page.rb.emit('view', { name: 'home' });
  assert.equal(page.week.destroyed, true);
  assert.equal(page.shop.destroyed, true);
  assert.equal(page.choice.listeners.click, undefined, 'the choice listener is removed');

  // Rendering the route again starts from scratch: the earlier parts are destroyed, not reused.
  const again = planPage({ household: family });
  withHousehold(family, () => again.rb.routes.get('plan').render(again.root, '', again.rb));
  assert.equal(again.made.shop.length, 2);
  assert.equal(again.made.shop[0].destroyed, true);
  assert.equal(again.made.shop[1].destroyed, false);
});

test('the plan, shopping list and budget get the dashboard\'s Undo', async () => {
  const page = planPage({ undoToast: () => {} });
  assert.equal(page.week.options.undoToast, page.rb.undoToast);
  assert.equal(page.shop.options.undoToast, page.rb.undoToast);
  const household = await readFile(new URL('../public/features/household-feature.js', import.meta.url), 'utf8');
  assert.match(household, /mountBudget\([^\n]*undoToast: rb\.undoToast/);
});

test('the shopping list says "feeds N, your number" in a status line of the Plan page that its redraws never replace', async () => {
  const page = planPage({ household: family });
  // The line sits in the shop column, outside the list's own mount point, which the list redraws.
  assert.match(page.root.innerHTML, /<div data-part="shop">[\s\S]*<p class="sr-only" role="status" data-shop-said><\/p>[\s\S]*<div data-part="list"><\/div>/);
  assert.equal(typeof page.shop.options.announce, 'function');
  assert.equal(page.rb.announce, undefined, 'no new member of the rb API');
  page.shop.options.announce('Nuggets: feeds 4, your number. The list is updated.');
  assert.equal(page.said.textContent, '', 'emptied first: a live region is read when its words change');
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(page.said.textContent, 'Nuggets: feeds 4, your number. The list is updated.');
  // A newer message before the words went in replaces the older one.
  page.shop.options.announce('one');
  page.shop.options.announce('two');
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(page.said.textContent, 'two');
});

test('household and budget: a route of their own', () => {
  const rb = fakeRb();
  installHousehold(rb);
  const route = rb.routes.get('household');
  assert.equal(route.label, 'Household');
  assert.equal(typeof route.render, 'function');
});

test('packs: a #pack= link on first load and later becomes #/packs; the route is "Share"', async () => {
  const replaced = [];
  const winListeners = {};
  globalThis.location = { hash: '#pack=abc', href: 'http://127.0.0.1:4780/#pack=abc', replace: (h) => replaced.push(h) };
  globalThis.history = { replaceState: (state, title, url) => replaced.push(`replaceState ${url}`) };
  globalThis.window = { addEventListener: (type, fn) => { winListeners[type] = fn; } };
  try {
    const rb = fakeRb();
    installPacks(rb);
    assert.deepEqual(replaced, ['replaceState #/packs']);
    assert.equal(rb.routes.get('packs').label, 'Share');

    globalThis.location.hash = '#/r/alpha';
    winListeners.hashchange();
    assert.equal(replaced.length, 1, 'other hashes are left to the router');
    globalThis.location.hash = '#pack=xyz';
    winListeners.hashchange();
    assert.equal(replaced.length, 1, 'the swap waits until every hashchange listener has seen the link');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(replaced, ['replaceState #/packs', '#/packs']);
  } finally {
    delete globalThis.location;
    delete globalThis.history;
    delete globalThis.window;
  }
});

test('the static build stays read-only: the installers hand rb.isStatic to every module that could write', async () => {
  const read = (p) => readFile(new URL(`../public/${p}`, import.meta.url), 'utf8');
  const editor = await read('features/editor-feature.js');
  assert.equal((editor.match(/readOnly: rb\.isStatic/g) ?? []).length, 2, '#/new and #/edit both pass readOnly');
  assert.match(await read('features/packs-feature.js'), /static: rb\.isStatic/);
  // The editor defaults to read-only on <html data-static="1"> by itself too, and then has no Save button.
  const editorModule = await read('features/recipe-editor.mjs');
  assert.match(editorModule, /readOnly = STATIC/);
  assert.match(editorModule, /\$\{readOnly \? '' : '<button type="button" class="re-btn re-primary" data-action="save">/);
  // The queue: the add dialog copies a request instead of posting, and Remove is not offered.
  assert.match(await read('ui/add.js'), /if \(STATIC\) \{[\s\S]*?copyButton\(submit, analysisRequest[\s\S]*?return;\s*\}/);
  for (const view of ['ui/home.js', 'ui/queue.js']) assert.match(await read(view), /&& !STATIC/, view);
});

test('editor: #/new and #/edit routes, a "New recipe" button, and the save and cancel reactions', async () => {
  const tools = fakeElement();
  const rb = fakeRb({ recipes: [alpha], queue: [], mount: (name) => (name === 'home-tools' ? tools : null) });
  installEditor(rb);
  assert.deepEqual([...rb.routes.keys()], ['new', 'edit']);

  const root = { innerHTML: '' };
  rb.routes.get('edit').render(root, 'no-such-recipe', rb);
  assert.match(root.innerHTML, /That recipe isn(?:'|&#39;)t in the bank/);
  rb.routes.get('new').render(root, 'gone-queue-id', rb);
  assert.match(root.innerHTML, /no longer in the queue/);

  rb.emit('view', { name: 'home' });
  assert.match(tools.innerHTML, /href="#\/new"/);

  rb.current = () => ({ name: 'edit' });
  await Promise.all(doc.fire('recipe-bank:recipe-saved', { detail: { id: 'alpha', created: true } }));
  assert.equal(rb.reloaded, 1);
  assert.deepEqual(rb.navigated, ['#/r/alpha']);
  assert.deepEqual(rb.toasts, ['Recipe saved']);

  doc.fire('recipe-bank:editor-cancel', { detail: { id: null, dirty: false } });
  assert.deepEqual(rb.navigated.at(-1), '#/');
  globalThis.confirm = () => false;
  try {
    doc.fire('recipe-bank:editor-cancel', { detail: { id: 'alpha', dirty: true } });
    assert.equal(rb.navigated.length, 2, 'unsaved changes kept when the reader says no');
    globalThis.confirm = () => true;
    doc.fire('recipe-bank:editor-cancel', { detail: { id: 'alpha', dirty: true } });
    assert.equal(rb.navigated.at(-1), '#/r/alpha');
  } finally {
    delete globalThis.confirm;
  }
});

// Last in the file: every installPlan() adds a document click listener for "Add to week", and one added earlier
// would add to the plan before the week plan test's own listener could.
test('scaling and #/plan say the household\'s servings without ".0": "about 2 servings per meal", "Scale to 2"', () => {
  const slotFor = (profile) => withHousehold(profile, () => {
    const slot = fakeElement({ querySelector: (sel) => (sel === '[data-scale]' ? fakeElement() : null) });
    const recipe = { ...alpha, serves: '4' };
    const rb = fakeRb({ recipes: [recipe], mount: (name) => (name === 'recipe-scaling' ? slot : null) });
    installScale(rb);
    rb.emit('view', { name: 'recipe', recipe, root: { querySelectorAll: () => [] } });
    return slot.innerHTML.replace(/\s+/g, ' ');
  });
  const two = slotFor({ people: { adult: 2 } });
  assert.match(two, /Your household eats about 2 servings per meal\./);
  assert.match(two, />Scale to 2<\/button>/);
  const one = slotFor({ people: { adult: 1 } });
  assert.match(one, /about 1 serving per meal\./);
  assert.match(slotFor(family), /about 2\.6 servings per meal\. .*>Scale to 2\.6<\/button>/);

  const note = (profile) => planPage({ household: profile }).root.innerHTML.replace(/\s+/g, ' ');
  assert.match(note({ people: { adult: 2 } }), /about 2 adult-equivalent servings per meal\./);
  assert.match(note(family), /about 2\.6 adult-equivalent servings per meal\./);
  assert.doesNotMatch(note({ people: { adult: 2 } }), /2\.0/);
});
