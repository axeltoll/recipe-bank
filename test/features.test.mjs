// The feature modules in public/features/ touch the DOM only inside mount(), so their
// render functions, storage helpers and wiring can be checked here without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import * as weekPlan from '../public/features/week-plan.mjs';
import * as shoppingListUi from '../public/features/shopping-list.mjs';
import * as scaleUi from '../public/features/scale.mjs';
import * as filtersUi from '../public/features/filters.mjs';
import { makeStore, esc } from '../public/features/shared.mjs';
import { normalizePlan, shoppingList } from '../lib/plan.mjs';
import { scaleRecipe } from '../lib/scale.mjs';

const FEATURES = resolve(import.meta.dirname, '..', 'public', 'features');
const MODULES = { 'week-plan': weekPlan, 'shopping-list': shoppingListUi, scale: scaleUi, filters: filtersUi };

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };

const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const alpha = {
  id: 'alpha', title: 'Alpha', serves: '4', tags: ['quick', 'high protein'], nutrition: { per: 'serving', calories: 500, protein_g: 45 },
  components: [{ name: 'Main', steps: [], ingredients: [ing('Chicken', 'chicken', '800g'), ing('Salt', 'salt', 'a pinch'), ing('Oil', 'cooking oil', null)] }],
};
const evil = {
  id: 'evil', title: '<img src=x onerror=alert(1)>', serves: null, tags: ['<script>'],
  components: [{ name: '<b>x</b>', steps: [], ingredients: [ing('<i>Pork</i>', 'pork', '<svg onload=alert(1)>')] }],
};
const beta = {
  id: 'beta', title: 'Beta', serves: null, tags: ['quick'],
  components: [{ name: 'All', steps: [], ingredients: [ing('Pork mince', 'pork', '500g'), ing('Chicken', 'chicken', '2 per person')] }],
};

test('every feature module exports mount() and ships its own themeable CSS', async () => {
  for (const [name, mod] of Object.entries(MODULES)) {
    assert.equal(typeof mod.mount, 'function', name);
    const css = await readFile(join(FEATURES, `${name}.css`), 'utf8');
    assert.match(css, /var\(--rbf-accent/, `${name}.css uses the --rbf-* custom properties`);
    assert.match(css, /var\(--rbf-gap/, `${name}.css spacing is themeable`);
  }
});

test('feature modules only import files that exist', async () => {
  for (const name of [...Object.keys(MODULES), 'shared']) {
    const file = join(FEATURES, `${name}.mjs`);
    const src = await readFile(file, 'utf8');
    // Real import statements only (the header comments show browser paths as examples).
    for (const [, spec] of src.matchAll(/^import\b[^;]*?\bfrom '([^']+)'/gm)) {
      assert.match(spec, /^\.\.?\//, `${name}.mjs: use relative imports so Node and both servers resolve them (${spec})`);
      await stat(resolve(dirname(file), spec));
    }
  }
});

test('INTEGRATION.md documents every module, its events and storage keys', async () => {
  const doc = await readFile(join(FEATURES, 'INTEGRATION.md'), 'utf8');
  for (const name of Object.keys(MODULES)) assert.match(doc, new RegExp(`${name}\\.mjs`), name);
  for (const token of ['rb:plan-change', 'rb:shopping-check', 'rb:shopping-copy', 'rb:scale-change', 'rb:filter-change',
    'rb:week-plan', 'rb:shopping-ticks', 'rb:filters-extra', '--rbf-accent', 'mount(']) {
    assert.ok(doc.includes(token), token);
  }
});

test('makeStore survives blocked or missing storage', () => {
  const s = makeStore(blocked);
  assert.deepEqual(s.get('k', { a: 1 }), { a: 1 });
  assert.equal(s.set('k', 1), false);
  const none = makeStore(null);
  assert.equal(none.get('k', 'x'), 'x');
  assert.equal(none.set('k', 1), false);
  const mem = memory();
  mem.setItem('bad', '{ not json');
  assert.equal(makeStore(mem).get('bad', 'fallback'), 'fallback');
  assert.equal(makeStore(mem).set('good', [1]), true);
  assert.equal(mem.getItem('good'), '[1]');
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('week plan: read, write and add from anywhere, with storage that may fail', () => {
  const mem = memory();
  assert.deepEqual(weekPlan.readPlan({ storage: mem }), normalizePlan(null));
  assert.equal(weekPlan.writePlan({ items: [{ recipe: 'alpha', day: 'mon' }] }, { storage: mem }), true);
  assert.deepEqual(JSON.parse(mem.getItem('rb:week-plan')), { version: 1, items: [{ recipe: 'alpha', day: 'mon' }] });
  assert.deepEqual(weekPlan.readPlan({ storage: mem, recipes: [beta] }).items, []);

  const target = new EventTarget();
  let seen = null;
  target.addEventListener('rb:plan-change', (e) => { seen = e.detail; });
  const plan = weekPlan.addRecipeToWeek('beta', 'fri', { storage: mem, target });
  assert.deepEqual(plan.items.map(({ recipe, day }) => ({ recipe, day })), [{ recipe: 'alpha', day: 'mon' }, { recipe: 'beta', day: 'fri' }]);
  assert.match(plan.items[1].id, /^[a-z0-9]{1,40}$/, 'a meal added gets an id');
  assert.equal(plan.items[0].id, undefined, 'one stored before ids is left as it was');
  assert.deepEqual(seen.plan, plan);
  assert.equal(seen.source, 'addRecipeToWeek');
  assert.deepEqual(weekPlan.readPlan({ storage: mem }), plan);

  assert.deepEqual(weekPlan.readPlan({ storage: blocked }).items, []);
  assert.equal(weekPlan.writePlan(plan, { storage: blocked }), false);
  assert.deepEqual(weekPlan.addRecipeToWeek('alpha', null, { storage: blocked, target: null }).items, []);
});

// Storage that reads but refuses writes (full quota): a write that fails must not look saved.
const readOnly = (seed) => {
  const mem = memory();
  for (const [k, v] of Object.entries(seed)) mem.setItem(k, JSON.stringify(v));
  return { getItem: mem.getItem, setItem() { throw new Error('quota'); }, m: mem.m };
};

test('week plan: addRecipeToWeek emits nothing and returns the stored plan when the write fails', () => {
  const storage = readOnly({ 'rb:week-plan': { version: 1, items: [{ recipe: 'alpha', day: 'mon' }] } });
  const target = new EventTarget();
  let events = 0;
  target.addEventListener('rb:plan-change', () => { events++; });
  const plan = weekPlan.addRecipeToWeek('beta', 'fri', { storage, target });
  assert.equal(events, 0);
  assert.deepEqual(plan.items, [{ recipe: 'alpha', day: 'mon' }]);
  assert.deepEqual(weekPlan.readPlan({ storage }), plan);
});

test('week plan mount: a change storage did not keep stays off screen, unemitted, with a notice', () => {
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  try {
    const el = Object.assign(new EventTarget(), { innerHTML: '' });
    const storage = readOnly({ 'rb:week-plan': { version: 1, items: [{ recipe: 'alpha', day: 'mon' }] } });
    let events = 0, changes = 0;
    globalThis.document.addEventListener('rb:plan-change', () => { events++; });
    el.addEventListener('rb:plan-change', () => { events++; });
    const week = weekPlan.mount(el, { recipes: [alpha, beta], storage, css: false, onChange: () => { changes++; } });
    week.add('beta', 'fri');
    assert.deepEqual(week.getPlan().items, [{ recipe: 'alpha', day: 'mon' }]);
    assert.equal(events, 0);
    assert.equal(changes, 0);
    assert.match(el.innerHTML, /1 meal planned/);
    assert.doesNotMatch(el.innerHTML, /href="#\/r\/beta"/);
    assert.match(el.innerHTML, /class="rb-feature-status" role="status">Storage unavailable or unreadable/);
    week.destroy();

    // Storage that works: the change is applied and emitted, with no notice.
    const mem = memory();
    const ok = weekPlan.mount(el, { recipes: [alpha, beta], storage: mem, css: false });
    ok.add('beta', 'fri');
    assert.deepEqual(ok.getPlan().items.map(({ recipe, day }) => ({ recipe, day })), [{ recipe: 'beta', day: 'fri' }]);
    assert.equal(events, 1);
    assert.doesNotMatch(el.innerHTML, /rb-feature-status/);
    ok.destroy();
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
  }
});

test('week plan renders days, links and escapes titles', () => {
  const plan = normalizePlan([{ recipe: 'alpha', day: 'mon' }, { recipe: 'ghost', day: 'tue' }, 'evil']);
  const html = weekPlan.renderWeekPlan(plan, [alpha, evil]);
  assert.match(html, /2 meals planned/);
  assert.match(html, /href="#\/r\/alpha">Alpha<\/a>/);
  assert.doesNotMatch(html, /data-day="tue"|Nothing planned<\/p>/, 'empty days are not drawn');
  assert.match(html, /data-day="mon"/);
  assert.match(weekPlan.renderWeekPlan(plan, [alpha, evil], { showEmptyDays: true }), /data-day="tue">\s*<h3>Tuesday<\/h3>\s*<p class="rbf-empty">Nothing planned/);
  assert.match(html, /<option value="mon" selected>Monday<\/option>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(weekPlan.renderWeekPlan(plan, [alpha, evil], { showEmptyDays: false }), /data-day="tue"/);
  // Asked for, the days are drawn for an empty week too.
  assert.match(weekPlan.renderWeekPlan(null, [alpha], { showEmptyDays: true }), /<ol class="rbf-days">[\s\S]*data-day="mon"/);
  const empty = weekPlan.renderWeekPlan(null, [alpha]);
  assert.match(empty, /Nothing planned yet/);
  assert.match(empty, /data-add/, 'the add form stays');
  assert.doesNotMatch(empty, /rbf-days|data-day=|Nothing planned<\/p>/, 'an empty week draws no grid');
  assert.match(weekPlan.renderWeekPlan(plan, [alpha], { href: (r) => `/recipes/${r.id}` }), /href="\/recipes\/alpha"/);
});

test('shopping list renders merged items, ticks and the empty state', () => {
  const list = shoppingList([alpha, beta]);
  const html = shoppingListUi.renderShoppingList(list, new Set(['salt']));
  assert.match(html, /1 of 4 ticked/);
  assert.match(html, /<li class="rbf-item rbf-done">\s*<label>\s*<input type="checkbox" data-key="salt" checked>/);
  assert.match(html, /<span class="rbf-count">2 recipes<\/span>/);
  assert.match(html, /class="rbf-amt rbf-unstated"[^>]*>amount not given</);
  assert.match(html, />2 per person</);
  assert.match(html, /For <a href="#\/r\/alpha">Alpha<\/a>, <a href="#\/r\/beta">Beta<\/a>/);
  assert.match(html, /data-untick/);
  assert.doesNotMatch(html, /data-untick hidden/);
  // With nothing ticked the button is there but hidden, so ticking a box can show it without a re-render.
  assert.match(shoppingListUi.renderShoppingList(list), /data-untick hidden>Untick all</);
  // The box of a blocked copy is a <div> in this row, so the row is no <span>.
  assert.match(html, /<div class="rbf-actions">/);
  assert.equal(shoppingListUi.renderShoppingList(shoppingList([])), '', 'an empty plan draws no empty list box');
  const bad = shoppingListUi.renderShoppingList(shoppingList([evil]));
  assert.doesNotMatch(bad, /<img|<svg|<i>Pork|<script/);
});

test('scale renders servings or factors and marks what changed', () => {
  const one = scaleUi.renderScale(alpha, 1);
  assert.match(one, /<output class="rbf-target" data-target aria-live="polite">4<\/output>\s*<span class="rbf-unit">servings<\/span>/);
  assert.match(one, /Amounts as the creator gave them\./);
  assert.doesNotMatch(one, /data-reset|rbf-scaled/);

  const two = scaleUi.renderScale(alpha, 2);
  assert.match(two, /data-target aria-live="polite">8</);
  assert.match(two, /class="rbf-amt rbf-scaled"[^>]*><span class="rbf-badge" aria-hidden="true">×2<\/span> 1600g<\/span><span class="rbf-orig">creator: 800g<\/span>/);
  assert.match(two, /not scaled \(given in words\)/);
  assert.match(two, /Scaled ×2: 1 amount changed, 1 kept in the creator’s words, 1 not given\./);
  assert.match(two, /data-reset/);

  const factors = scaleUi.renderScale(beta, 0.5);
  assert.match(factors, /data-factor="0.5" aria-pressed="true">×½</);
  assert.match(factors, /data-factor="1" aria-pressed="false">×1</);
  assert.match(factors, /250g/);
  assert.match(factors, /not scaled \(already per person or per item\)/);
  // On a phone the buttons move below the label together, never the last one alone.
  const css = readFileSync(new URL('../public/features/scale.css', import.meta.url), 'utf8');
  assert.match(one, /<span class="rbf-set">\s*<button[^>]*data-step="-1"[\s\S]*data-step="1"[^>]*>\+<\/button>\s*<\/span>/);
  assert.match(factors, /<span class="rbf-set rbf-set-wrap">(?:<button[^>]*data-factor="[\d.]+"[^>]*>[^<]*<\/button>){4}<\/span>/);
  // Large text on a narrow phone: a long unit breaks and the factor buttons wrap, so the page never scrolls sideways.
  assert.match(css, /\.rbf-scale \.rbf-set-wrap \{ flex-wrap: wrap; \}/);
  assert.match(css, /\.rbf-scale \.rbf-unit \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.rbf-scale \.rbf-set \{ display: flex; align-items: center; gap: 8px; min-width: 0; \}/);
  assert.doesNotMatch(scaleUi.renderScale(alpha, 1, { list: false }), /rbf-scale-list/);
  assert.match(scaleUi.renderScale({ ...alpha, serves: '1' }, 1), /data-step="-1" aria-label="Fewer" disabled/);
  assert.doesNotMatch(scaleUi.renderScale(evil, 2), /<img|<svg|<i>|<b>/);
});

test('the scaler names what the recipe makes, not only the size word in front of it', async () => {
  const unit = (serves, factor = 1) => scaleUi.renderScale({ ...alpha, serves }, factor).match(/rbf-unit">([^<]*)</)?.[1];
  // A real recipe: "1 large batch (as stated; serving count not given)" showed "Makes 1 large".
  const real = JSON.parse(await readFile(resolve(FEATURES, '../../recipes/parmesan-green-bean-fries.json'), 'utf8'));
  assert.match(real.serves, /^1 large batch/);
  assert.equal(unit(real.serves), 'large batch');
  assert.equal(unit('4 generous servings', 2), 'generous servings');
  assert.equal(unit('Large pot makes 4 large servings'), 'large servings');
  assert.equal(unit('4 extra large burritos'), 'extra large burritos');
  // The size word is looked up as it is written after the count, capital and all.
  assert.equal(unit('1 Large batch'), 'Large batch');
  assert.equal(unit('Very good 4 Large bowls'), 'Large bowls');
  assert.equal(unit('4 large crêpes'), 'large crêpes');
  // Nothing to add: no size word, or no noun after it.
  assert.equal(unit('10 bowls'), 'bowls');
  assert.equal(unit('8 burritos (description); narration drifts'), 'burritos');
  assert.equal(unit('2 wraps for lunch'), 'wraps');
  assert.equal(unit('4 large, with leftovers'), 'large');
  assert.equal(unit('2 large or 2 small pizzas'), 'large');
  assert.equal(unit('4 large × 4'), 'large', '× is not a letter');
  assert.equal(unit('4'), 'servings');
});

/** A mount-point stand-in: markup, listeners, and an event whose target answers closest() for `hits`. */
const fakeEl = () => Object.assign(new EventTarget(), { innerHTML: '', querySelector: () => null });
function fire(el, type, hits = {}) {
  const e = new Event(type);
  Object.defineProperty(e, 'target', { value: { closest: (sel) => hits[sel] ?? null, ...hits.self } });
  el.dispatchEvent(e);
}

test('scale − / + step from the target as shown, even when it is not a whole number', () => {
  const el = fakeEl();
  const scaler = scaleUi.mount(el, { recipe: alpha, factor: 2.6 / 4, css: false }); // a household of 2.6
  const target = () => Math.round(scaler.getFactor() * 4 * 1e6) / 1e6;
  assert.equal(target(), 2.6);
  assert.match(el.innerHTML, /data-target aria-live="polite">2\.6</);
  const step = (n) => fire(el, 'click', { '[data-step]': { dataset: { step: String(n) } } });
  step(1);
  assert.equal(target(), 3.6, '+ adds one serving, it does not jump to 4');
  step(-1);
  step(-1);
  assert.equal(target(), 1.6);
  step(-1);
  assert.equal(target(), 1, 'never below one serving');
  step(1);
  assert.equal(target(), 2);
  scaler.setFactor(0.1 * 3 / 4); // 0.30000000000000004 servings: float noise is absorbed
  step(1);
  assert.equal(scaler.getFactor() * 4, 1.3);
  scaler.destroy();
});

test('amountHtml for each kind of amount', () => {
  const [chicken, salt, oil] = scaleRecipe(alpha, 2).components[0].ingredients;
  assert.match(scaleUi.amountHtml(chicken, 2), /rbf-scaled/);
  assert.match(scaleUi.amountHtml(salt, 2), /rbf-kept/);
  assert.equal(scaleUi.amountHtml(oil, 2), '<span class="rbf-amt rbf-unstated">amount not given</span>');
  const same = scaleRecipe(alpha, 1).components[0].ingredients[1];
  assert.equal(scaleUi.amountHtml(same, 1), '<span class="rbf-amt">a pinch</span>');
});

test('an amount that rounds back to the same text is shown unchanged', () => {
  const cups = {
    id: 'cups', title: 'Cups', serves: '6',
    components: [{ name: 'Main', steps: [], ingredients: [ing('Milk', 'milk', 'about 1 cup'), ing('Flour', 'flour', '2 cups')] }],
  };
  const factor = 6.1 / 6;
  const [milk, flour] = scaleRecipe(cups, factor).components[0].ingredients;
  assert.equal(milk.amount, milk.originalAmount);
  assert.equal(milk.scaled, true, 'purchase still needs scaled: true when the text did not change');
  assert.equal(scaleUi.amountHtml(milk, factor), '<span class="rbf-amt">about 1 cup</span>');
  const html = scaleUi.renderScale(cups, factor);
  assert.match(html, /1 amount changed/);
  assert.match(html, /<span class="rbf-item">Milk<\/span><span class="rbf-amts"><span class="rbf-amt">about 1 cup<\/span>/);
  assert.doesNotMatch(html, /creator: about 1 cup/);
  assert.match(scaleUi.amountHtml(flour, factor), /rbf-scaled/);
  const only = scaleUi.renderScale({ ...cups, components: [{ name: 'Main', steps: [], ingredients: [ing('Milk', 'milk', 'about 1 cup')] }] }, factor);
  assert.match(only, /0 amounts changed/);
  assert.doesNotMatch(only, /rbf-scaled|creator:/);
});

test('filters render chips, numbers and a summary', () => {
  const recipes = [alpha, beta, evil];
  const html = filtersUi.renderFilters(recipes, { without: ['pork'], tags: ['quick'], minProtein: 40, q: 'ignored', keys: ['x'] });
  assert.match(html, /data-without="pork" aria-pressed="true">pork<span class="rbf-chip-count">2<\/span>/);
  assert.match(html, /data-without="chicken" aria-pressed="false"/);
  assert.match(html, /data-tag="quick" aria-pressed="true"/);
  assert.match(html, /name="minProtein" placeholder="any" value="40"/);
  assert.match(html, /name="maxCalories" placeholder="any" value=""/);
  assert.match(html, /Only 1 of 3 recipes states protein or calories\./);
  // The count reads right for none, one and all: never "Only 1 of 1 recipes" or "Only 0 of 2".
  const hint = (list) => /<p class="rbf-hint">([^<]*?(?:protein or calories)[^<]*)<\/p>/.exec(filtersUi.renderFilters(list, {}))?.[1];
  assert.match(hint([alpha, alpha]), /^All 2 recipes state protein or calories\./);
  assert.match(hint([alpha]), /^The recipe states protein or calories\./);
  assert.match(hint([beta, evil]), /^No recipe states protein or calories yet\./);
  assert.match(hint([alpha, beta, evil, { ...beta, id: 'b2' }, { ...alpha, id: 'a2' }]), /^Only 2 of 5 recipes state protein or calories\./);
  assert.match(html, /data-summary aria-live="polite">without pork · tag: quick · ≥ 40 g protein</);
  assert.doesNotMatch(html, /data-clear hidden/);
  assert.match(filtersUi.renderFilters(recipes, {}), /data-clear hidden/);
  assert.doesNotMatch(filtersUi.renderFilters(recipes, {}, { sections: ['tags'] }), /data-group="without"|data-group="nutrition"/);
  assert.match(filtersUi.renderFilters(recipes, {}, { limit: 1 }), /data-more="without">Show all 4</);
  assert.match(filtersUi.renderFilters(recipes, {}, { limit: 1, expanded: { without: true } }), /data-more="without">Show fewer</);
  assert.doesNotMatch(html, /<script>/);
  assert.deepEqual(filtersUi.extraFilter({ q: 'x', keys: ['a'], without: ['Pork'], maxCalories: '600' }), {
    without: ['pork'], tags: [], minProtein: null, maxCalories: 600,
  });
});

test('a panel with some sections only reports and clears its own fields', () => {
  const recipes = [alpha, beta];
  const all = { without: ['pork'], tags: ['quick'], minProtein: 40 };
  assert.deepEqual(filtersUi.sectionFilter(all, ['tags']), { without: [], tags: ['quick'], minProtein: null, maxCalories: null });
  assert.match(filtersUi.renderFilters(recipes, all, { sections: ['without'] }), /data-summary aria-live="polite">without pork</);
  // A tag or protein floor from another panel is not this panel's to show or clear.
  assert.match(filtersUi.renderFilters(recipes, { tags: ['quick'], minProtein: 40 }, { sections: ['without'] }), /data-clear hidden/);

  const el = fakeEl();
  const changes = [];
  const panel = filtersUi.mount(el, { recipes, filter: all, persist: false, css: false, sections: ['without'], onChange: (f) => changes.push(f) });
  fire(el, 'click', { '[data-clear]': {} });
  assert.deepEqual(panel.getFilter(), { without: [], tags: ['quick'], minProtein: 40, maxCalories: null });
  assert.deepEqual(changes.at(-1).without, []);
  panel.destroy();
});

test('Show all and Show fewer keep keyboard focus on that section\'s new button', () => {
  const recipes = [
    { tags: ['soup', 'quick'], components: [{ ingredients: [{ key: 'egg' }, { key: 'salt' }] }] },
  ];
  const el = Object.assign(new EventTarget(), {
    innerHTML: '',
    focused: null,
    querySelector(sel) {
      if (!sel.includes('data-more') || !this.innerHTML.includes('data-more=')) return null;
      const group = /data-group="([^"]+)"/.exec(sel)?.[1];
      const kind = group === 'tags' ? 'tag' : group ?? /data-more="([^"]+)"/.exec(sel)?.[1];
      if (!kind || !this.innerHTML.includes(`data-more="${kind}"`)) return null;
      return { focus: () => { this.focused = kind; } };
    },
  });
  const panel = filtersUi.mount(el, { recipes, persist: false, css: false, limit: 1, sections: ['without', 'tags'] });
  assert.match(el.innerHTML, /data-more="without">Show all/);
  assert.match(el.innerHTML, /data-more="tag">Show all/);

  fire(el, 'click', { '[data-more]': { dataset: { more: 'without' } } });
  assert.match(el.innerHTML, /data-more="without">Show fewer/);
  assert.equal(el.focused, 'without', 'focus returns to the Without button that replaced the one just pressed');
  assert.match(el.innerHTML, /data-more="tag">Show all/);

  el.focused = null;
  fire(el, 'click', { '[data-more]': { dataset: { more: 'tag' } } });
  assert.equal(el.focused, 'tag');
  panel.destroy();
});

test('scale "Original amounts" resets, although the section around it carries data-factor', () => {
  const el = fakeEl();
  const scaler = scaleUi.mount(el, { recipe: alpha, factor: 2, css: false });
  assert.equal(scaler.getFactor(), 2);
  // A click on the reset button: its closest [data-factor] is the section (factor 2), not a factor button.
  fire(el, 'click', { '[data-reset]': {}, '[data-factor]': { dataset: { factor: '2' } } });
  assert.equal(scaler.getFactor(), 1);
  fire(el, 'click', { 'button[data-factor]': { dataset: { factor: '0.5' } }, '[data-factor]': { dataset: { factor: '0.5' } } });
  assert.equal(scaler.getFactor(), 0.5, 'factor buttons still work');
  scaler.destroy();
});
