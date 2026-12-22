// Undo for the local removals: the week plan, the shopping list, its pantry and the food budget. Every module gets
// `undoToast` as a mount option; undo puts back what was removed and keeps what the reader did since, on the page,
// after leaving it, and after coming back to it. The queue is in queue-remove.test.mjs, the recipe page in
// undo-recipe.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mount as mountWeek, readPlan, writePlan, addRecipeToWeek } from '../public/features/week-plan.mjs';
import { mount as mountShop, readPantry, writePantry } from '../public/features/shopping-list.mjs';
import { mount as mountBudget, BUDGET_KEY } from '../public/features/budget.mjs';
import { undoListChange, undoPlanChange, normalizePlan } from '../lib/plan.mjs';
import { undoShopRemoval, undoShopImport } from '../lib/budget.mjs';
import { DEFAULT_PANTRY } from '../lib/purchase.mjs';
import { makeRecipe } from './helpers/bank.mjs';

globalThis.document = new EventTarget();
globalThis.window = new EventTarget();

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), json: (k) => JSON.parse(m.get(k) ?? 'null') };
};

// The plan's meals as days only: the ids they were given are not what these tests are about.
const days = (list) => list.map(({ recipe, day }) => ({ recipe, day }));
const unesc = (s) => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** A mount point that finds elements by a data attribute (or the few other selectors used) in the markup it holds. */
function page() {
  const focused = [];
  let drawn = null;
  let found = new Map();
  const find = (sel) => {
    if (drawn !== el.innerHTML) { drawn = el.innerHTML; found = new Map(); }
    if (found.has(sel)) return found.get(sel);
    const attr = /\[data-([a-z-]+)\]$/.exec(sel)?.[1];
    const tags = [...drawn.matchAll(/<(\w+)([^>]*)>/g)].map(([, tag, attrs]) => ({ tag, attrs }));
    const hits = tags.filter(({ tag, attrs }) => {
      if (sel === 'form input, form select, form textarea') return ['input', 'select', 'textarea'].includes(tag) && /\bname="/.test(attrs);
      if (sel === '.rb-feature-status') return attrs.includes('rb-feature-status');
      if (sel === 'details') return tag === 'details';
      if (sel.endsWith(' summary')) return tag === 'summary';
      if (sel.endsWith('select[name="recipe"]')) return tag === 'select' && attrs.includes('name="recipe"');
      return attr && new RegExp(`\\sdata-${attr}(?=[\\s=]|$)`).test(attrs);
    }).map(({ tag, attrs }) => {
      const dataset = {};
      for (const [, k, v] of attrs.matchAll(/data-([a-z-]+)(?:="([^"]*)")?/g)) dataset[camel(k)] = unesc(v ?? '');
      const name = Object.entries(dataset).map(([k, v]) => `${k}=${v}`).join(' ') || tag;
      return { tag, dataset, value: '', open: false, name: /\bname="([^"]+)"/.exec(attrs)?.[1], setAttribute() {}, focus: () => focused.push(name) };
    });
    found.set(sel, hits);
    return hits;
  };
  const el = Object.assign(new EventTarget(), {
    innerHTML: '', contains: () => true,
    querySelector: (sel) => find(sel)[0] ?? null,
    querySelectorAll: (sel) => find(sel),
  });
  const fire = (type, target) => {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    el.dispatchEvent(e);
  };
  return {
    el, focused,
    /** Press the first control with `data-<attr>` that `pick` accepts. */
    press(attr, pick = () => true) {
      const button = find(`[data-${attr}]`).find((b) => pick(b.dataset));
      assert.ok(button, `a control with data-${attr}`);
      fire('click', { closest: (sel) => (sel === `[data-${attr}]` ? button : null) });
    },
    tick(key, checked) {
      const box = { dataset: { key }, checked, closest: () => null };
      fire('change', { closest: (sel) => (sel === 'input[data-key]' ? box : null) });
    },
    submit(kind, values) {
      fire('submit', { dataset: { rbForm: kind }, elements: { namedItem: (n) => ({ value: String(values[n] ?? '') }) } });
    },
  };
}

/** An undoToast that records the offers. */
function toasts() {
  const offers = [];
  const undoToast = (label, actions) => offers.push({ label, ...actions });
  return { offers, undoToast, labels: () => offers.map((o) => o.label) };
}

/** Count an event on document, where modules hear about an undo that came after its page was gone. */
function heard(t, name) {
  const details = [];
  const fn = (e) => details.push(e.detail);
  document.addEventListener(name, fn);
  t.after(() => document.removeEventListener(name, fn));
  return details;
}

// ---------- pure functions ----------

test('undoListChange: what a change took out is back in place, what it put in is gone, later changes stay', () => {
  const before = ['a', 'b', 'c', 'd'];
  assert.deepEqual(undoListChange(['a', 'c', 'd'], before, ['a', 'c', 'd']), before);
  assert.deepEqual(undoListChange(['a', 'd', 'e'], before, ['a', 'c', 'd']), ['a', 'b', 'd', 'e'], 'c removed and e added since');
  assert.deepEqual(undoListChange(['e', 'b'], before, []), ['a', 'b', 'c', 'd', 'e'], 'b was added again since: once, in its old place');
  assert.deepEqual(undoListChange(['x', 'b', 'e'], ['a', 'b'], ['x', 'b']), ['a', 'b', 'e'], 'a replaced by x');
  assert.deepEqual(undoListChange([], [], []), []);
});

test('undoPlanChange: meals return to their day and order; a meal added, moved or removed since is kept', () => {
  const plan = (...items) => normalizePlan(items.map(([recipe, day]) => ({ recipe, day })));
  const pairs = (p) => p.items.map((it) => [it.recipe, it.day]);
  const before = plan(['a', 'mon'], ['b', 'mon'], ['c', 'mon'], ['a', 'fri'], ['d', null]);
  const cleared = plan();
  assert.deepEqual(undoPlanChange(cleared, before, cleared), before);
  assert.deepEqual(pairs(undoPlanChange(plan(['e', 'mon'], ['b', 'sun']), before, cleared)),
    [['a', 'mon'], ['b', 'mon'], ['c', 'mon'], ['e', 'mon'], ['a', 'fri'], ['b', 'sun'], ['d', null]]);
  const withoutB = plan(['a', 'mon'], ['c', 'mon'], ['a', 'fri'], ['d', null]);
  // Since then c moved to Tuesday and d was removed.
  assert.deepEqual(pairs(undoPlanChange(plan(['a', 'mon'], ['c', 'tue'], ['a', 'fri']), before, withoutB)),
    [['a', 'mon'], ['b', 'mon'], ['c', 'tue'], ['a', 'fri']]);
});

test('undoShopRemoval and undoShopImport: same row, duplicates apart, shops recorded since stay', () => {
  const shop = (total) => ({ date: '2026-12-10', total, currency: 'SEK' });
  const [a, b] = [shop('1'), shop('2')];
  assert.deepEqual(undoShopRemoval([b], a, 0), [a, b]);
  assert.deepEqual(undoShopRemoval([a, b, shop('1')], shop('1'), 1), [a, shop('1'), b, shop('1')], 'the same shop recorded again stays');
  assert.deepEqual(undoShopRemoval([], a, 3), [a]);
  assert.deepEqual(undoShopImport([a, a, b, a], 1, [a, b]), [a, a], 'the imported copy goes, the one recorded since stays');
  assert.deepEqual(undoShopImport([a], 1, [b]), [a]);
  const [c, d] = [shop('3'), { ...shop('2'), note: 'Market' }];
  assert.deepEqual(undoShopImport([a, b, c], 1, [a, b]), [c], 'another tab removed the row before the import');
  assert.deepEqual(undoShopImport([c, b, d], 1, [a, b]), [c, d], 'another tab removed one of the imported shops');
});

// ---------- week plan ----------

const recipes = [makeRecipe('alpha', 1, { title: 'Alpha <i>' }), makeRecipe('beta', 2), makeRecipe('gamma', 3)];
const items = (...pairs) => pairs.map(([recipe, day]) => ({ recipe, day }));

test('week plan: Remove moves focus to the next row, and Undo restores the same day and order', () => {
  const storage = memory();
  const start = items(['alpha', 'mon'], ['beta', 'mon'], ['gamma', 'mon']);
  writePlan({ items: start }, { storage });
  const { offers, undoToast, labels } = toasts();
  const p = page();
  const events = [];
  p.el.addEventListener('rb:plan-change', (e) => events.push(e.detail.plan.items.length));
  const week = mountWeek(p.el, { recipes, storage, css: false, undoToast });

  p.press('remove', (d) => d.remove === 'alpha');
  assert.deepEqual(labels(), ['Removed from the week: Alpha <i>'], 'as it is: the toast shows text');
  assert.equal(offers[0].commit, undefined);
  assert.deepEqual(p.focused, ['remove=beta from=mon']);
  week.add('alpha', 'fri'); // within the six seconds
  offers[0].undo();
  assert.deepEqual(week.getPlan().items.map(({ recipe, day }) => ({ recipe, day })), [...start, { recipe: 'alpha', day: 'fri' }]);
  assert.deepEqual(readPlan({ storage }), week.getPlan());
  assert.equal(p.focused.at(-1), 'remove=alpha from=mon');
  assert.deepEqual(events, [2, 3, 4], 'undo fires the same event as an edit');

  p.press('remove', (d) => d.from === 'fri');
  assert.equal(p.focused.at(-1), 'remove=gamma from=mon', 'the last row gives focus to the one before it');
  week.destroy();
});

test('week plan: Clear week can be undone; an empty week offers nothing', () => {
  const storage = memory();
  const start = items(['beta', 'tue'], ['alpha', null], ['not-loaded', null]);
  writePlan({ items: start }, { storage });
  const { offers, undoToast, labels } = toasts();
  const p = page();
  const week = mountWeek(p.el, { recipes, storage, css: false, undoToast });
  p.press('clear');
  assert.deepEqual(labels(), ['Week cleared']);
  assert.equal(p.focused.at(-1), 'select', 'focus is on the recipe picker of the add form');
  addRecipeToWeek('gamma', 'tue', { storage });
  offers[0].undo();
  assert.deepEqual(days(week.getPlan().items), items(['beta', 'tue'], ['gamma', 'tue'], ['alpha', null], ['not-loaded', null]));
  assert.equal(p.focused.at(-1), 'clear=');
  week.setPlan({ items: [] });
  assert.doesNotMatch(p.el.innerHTML, /data-clear/);
  week.destroy();

  // Without the option, and when storage keeps nothing: no Undo.
  const bare = page();
  writePlan({ items: start }, { storage });
  const plain = mountWeek(bare.el, { recipes, storage, css: false });
  bare.press('clear');
  assert.deepEqual(plain.getPlan().items, []);
  plain.destroy();
  const full = { getItem: () => JSON.stringify({ items: start }), setItem() { throw new Error('quota'); } };
  const stuck = page();
  const kept = mountWeek(stuck.el, { recipes, storage: full, css: false, undoToast });
  stuck.press('clear');
  assert.equal(offers.length, 1, 'nothing was cleared, so there is nothing to undo');
  assert.equal(stuck.focused.at(-1), 'clear=');
  kept.destroy();
});

test('week plan: Undo after leaving the page changes what is stored; after coming back it changes that page', (t) => {
  const storage = memory();
  writePlan({ items: items(['alpha', 'mon'], ['beta', 'tue']) }, { storage });
  const { offers, undoToast } = toasts();
  const gone = page();
  const first = mountWeek(gone.el, { recipes, storage, css: false, undoToast });
  gone.press('clear');
  first.destroy();
  const left = gone.focused.length;
  const said = heard(t, 'rb:plan-change');
  addRecipeToWeek('gamma', null, { storage });
  offers[0].undo();
  assert.deepEqual(days(readPlan({ storage }).items), items(['alpha', 'mon'], ['beta', 'tue'], ['gamma', null]));
  assert.equal(said.at(-1).plan.items.length, 3, 'other parts hear about it');
  assert.equal(gone.el.innerHTML, '');
  assert.equal(gone.focused.length, left, 'the page that is gone is left alone');

  const second = mountWeek(gone.el, { recipes, storage, css: false, undoToast });
  gone.press('remove', (d) => d.remove === 'beta');
  second.destroy();
  const back = page();
  const third = mountWeek(back.el, { recipes, storage, css: false, undoToast });
  offers[1].undo();
  assert.match(back.el.innerHTML, /data-remove="beta"/);
  assert.deepEqual(third.getPlan(), readPlan({ storage }));
  assert.equal(third.getPlan().items.length, 3);
  assert.deepEqual(back.focused, ['remove=beta from=tue']);
  third.destroy();
});

// ---------- shopping list ----------

const cook = (id, ...keys) => makeRecipe(id, 4, {
  components: [{ name: 'Main', steps: [], ingredients: keys.map((key) => ({ item: key, key, amount: '1', basis: 'spoken' })) }],
});
const shopRecipes = [cook('stew', 'chicken', 'rice', 'salt', 'lime')];
const shopPlan = { items: [{ recipe: 'stew', day: null }] };

const bought = (storage) => Object.keys(storage.json('rb:shopping-ticks') ?? {}).sort();

test('shopping list: Untick all can be undone, with what was ticked since; nothing ticked offers nothing', (t) => {
  const storage = memory();
  storage.setItem('rb:week-plan', JSON.stringify(shopPlan));
  storage.setItem('rb:shopping-ticks', '{"chicken":["stew|any"],"salt":["stew|any"]}');
  const { offers, undoToast, labels } = toasts();
  const options = { recipes: shopRecipes, storage, css: false, undoToast };
  const p = page();
  const shop = mountShop(p.el, options);
  p.press('untick');
  assert.deepEqual(labels(), ['Ticks cleared']);
  assert.deepEqual(storage.json('rb:shopping-ticks'), {});
  assert.match(p.focused.at(-1), /^key=/, 'focus is on the first item: the button is hidden');
  p.tick('lime', true);
  offers[0].undo();
  assert.deepEqual(bought(storage), ['chicken', 'lime', 'salt']);
  assert.match(p.el.innerHTML, /3 of 4 ticked/);
  assert.equal(p.focused.at(-1), 'untick=');

  // Undo on another page, then on the same page opened again.
  p.press('untick');
  shop.destroy();
  const said = heard(t, 'rb:shopping-check');
  offers[1].undo();
  assert.deepEqual(bought(storage), ['chicken', 'lime', 'salt']);
  assert.deepEqual([...said.at(-1).checked].sort(), ['chicken', 'lime', 'salt']);
  assert.equal(p.el.innerHTML, '');
  const again = page();
  const later = mountShop(again.el, options);
  again.press('untick');
  later.destroy();
  const back = mountShop(again.el, options);
  offers[2].undo();
  assert.match(again.el.innerHTML, /3 of 4 ticked/);
  again.tick('rice', true);
  assert.equal(bought(storage).length, 4, 'the list on the page knows the ticks that are back');

  for (const key of ['chicken', 'salt', 'lime', 'rice']) again.tick(key, false);
  again.press('untick'); // hidden by now; a stale click offers nothing
  assert.equal(offers.length, 3);
  back.destroy();
});

test('pantry: × and Reset can be undone, keeping keys added since', (t) => {
  const storage = memory();
  storage.setItem('rb:week-plan', JSON.stringify(shopPlan));
  writePantry(['salt', 'olive oil', 'sugar'], { storage });
  const { offers, undoToast, labels } = toasts();
  const options = { recipes: shopRecipes, storage, css: false, household: true, undoToast };
  const p = page();
  const shop = mountShop(p.el, options);
  p.press('pantry-remove', (d) => d.pantryRemove === 'olive oil');
  assert.equal(p.focused.at(-1), 'pantryRemove=sugar');
  shop.setPantry([...shop.getPantry(), 'flour']);
  offers[0].undo();
  assert.deepEqual(shop.getPantry(), ['salt', 'olive oil', 'sugar', 'flour']);
  assert.equal(p.focused.at(-1), 'pantryRemove=olive oil');

  p.press('pantry-reset');
  assert.deepEqual(shop.getPantry(), [...DEFAULT_PANTRY]);
  assert.equal(p.focused.at(-1), 'pantryReset=');
  shop.setPantry([...shop.getPantry(), 'rice']);
  offers[1].undo();
  assert.deepEqual(shop.getPantry(), ['salt', 'olive oil', 'sugar', 'flour', 'rice'], 'the default keys Reset added are gone again');
  assert.deepEqual(labels(), ['Removed from the pantry: olive oil', 'Pantry reset']);

  // After leaving the page.
  p.press('pantry-reset');
  shop.destroy();
  const said = heard(t, 'rb:pantry-change');
  offers[2].undo();
  assert.deepEqual(readPantry({ storage }), ['salt', 'olive oil', 'sugar', 'flour', 'rice']);
  assert.equal(said.length, 1);

  // Back on the page; and a Reset that changes nothing offers nothing.
  writePantry(['salt'], { storage });
  const one = mountShop(p.el, options);
  p.press('pantry-remove');
  assert.equal(p.focused.at(-1), 'summary', 'an empty pantry: focus stays on its section');
  one.destroy();
  const two = mountShop(p.el, options);
  offers[3].undo();
  assert.deepEqual(two.getPantry(), ['salt']);
  assert.match(p.el.innerHTML, /data-pantry-remove="salt"/);
  two.setPantry([...DEFAULT_PANTRY].reverse());
  p.press('pantry-reset');
  assert.equal(offers.length, 4);
  two.destroy();
});

// ---------- budget ----------

const shopRow = (total, extra = {}) => ({ date: '2026-12-10', total, currency: 'SEK', ...extra });
const budgetStorage = (...shops) => {
  const storage = memory();
  storage.setItem(BUDGET_KEY, JSON.stringify({ budget: { period: 'week', amount: '500', currency: 'SEK' }, shops }));
  return storage;
};

test('budget: Remove can be undone on the same row, and what is typed in the forms stays', () => {
  const storage = budgetStorage(shopRow('10'), shopRow('10'), shopRow('30', { note: 'market' }));
  const { offers, undoToast, labels } = toasts();
  const p = page();
  const events = [];
  p.el.addEventListener('recipe-bank:budget-change', (e) => events.push(e.detail));
  const budget = mountBudget(p.el, { storage, today: '2026-12-10', undoToast });
  p.press('rb-remove', (d) => d.rbRemove === '2');
  assert.deepEqual(labels(), ['Shop removed: 2026-12-10']);
  assert.equal(p.focused.at(-1), 'rbRemove=1', 'the last row is gone: the one before it');
  p.submit('shop', shopRow('40'));
  const note = () => p.el.querySelectorAll('form input, form select, form textarea').find((f) => f.name === 'note');
  note().value = 'half typed';
  offers[0].undo();
  assert.deepEqual(storage.json(BUDGET_KEY).shops, [shopRow('10'), shopRow('10'), shopRow('30', { note: 'market' }), shopRow('40')]);
  assert.equal(note().value, 'half typed');
  assert.equal(p.focused.at(-1), 'rbRemove=2');
  assert.equal(events.at(-1).summary.spendMinor, 9000);

  for (let i = 0; i < 4; i++) p.press('rb-remove');
  assert.equal(p.focused.at(-1), 'rbShops=', 'no shop left: the heading of the list');
  budget.destroy();
});

test('budget: an import can be undone; one without shops offers nothing', () => {
  const storage = budgetStorage(shopRow('10'));
  const { offers, undoToast, labels } = toasts();
  const p = page();
  const budget = mountBudget(p.el, { storage, today: '2026-12-10', undoToast });
  const header = 'date,total,currency,meals,note\n';
  p.submit('shops-csv', { csv: `${header}2026-12-10,10,SEK,,\n2026-12-09,20,SEK,,\n` });
  assert.equal(p.focused.at(-1), 'summary');
  p.submit('shop', shopRow('40'));
  offers[0].undo();
  assert.deepEqual(storage.json(BUDGET_KEY).shops, [shopRow('10'), shopRow('40')]);
  p.submit('shops-csv', { csv: `${header}2026-12-09,20,SEK,,\n` });
  assert.deepEqual(labels(), ['2 shops imported', '1 shop imported']);
  p.submit('shops-csv', { csv: header });
  p.submit('shops-csv', { csv: 'bad header' });
  assert.equal(offers.length, 2);
  budget.destroy();
});

test('budget: Undo after leaving the page, after coming back, and when storage kept nothing', (t) => {
  const storage = budgetStorage(shopRow('10'), shopRow('20'));
  const { offers, undoToast } = toasts();
  const options = { storage, today: '2026-12-10', undoToast };
  const p = page();
  mountBudget(p.el, options).destroy();
  const first = mountBudget(p.el, options);
  p.press('rb-remove');
  first.destroy();
  const said = heard(t, 'recipe-bank:budget-change');
  offers[0].undo();
  assert.deepEqual(storage.json(BUDGET_KEY), { budget: { period: 'week', amount: '500', currency: 'SEK' }, shops: [shopRow('10'), shopRow('20')] });
  assert.equal(said.at(-1).summary.spendMinor, 3000);
  assert.equal(p.el.innerHTML, '');

  const second = mountBudget(p.el, options);
  p.press('rb-remove');
  second.destroy();
  const third = mountBudget(p.el, options);
  p.submit('shop', shopRow('40'));
  offers[1].undo();
  assert.deepEqual(storage.json(BUDGET_KEY).shops.map((s) => s.total), ['10', '20', '40']);
  assert.match(p.el.innerHTML, /data-rb-remove="2"/);
  third.destroy();

  // A full storage: the removal was for that visit only, so the stored shops never changed.
  const full = { getItem: storage.getItem, setItem() { throw new Error('quota'); } };
  const stuck = mountBudget(p.el, { ...options, storage: full });
  p.press('rb-remove');
  stuck.destroy();
  offers[2].undo();
  assert.equal(storage.json(BUDGET_KEY).shops.length, 3);
});
