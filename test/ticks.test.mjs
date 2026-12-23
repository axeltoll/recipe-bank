// A tick on the shopping list means "bought for the meals that were planned" (lib/plan.mjs tickedKeys). One test per row
// of the table in public/features/PURCHASE.md, pure, then the same on the real week plan and shopping list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyPlan, addToPlan, removeFromPlan, moveInPlan, normalizePlan, undoPlanChange, mealId, newMealId, mealIdsNeeding,
  normalizeTicks, tickedKeys, setTick, untickMeals, ticksOf, pruneTicks, SPARE_MEALS, mergeTicks,
} from '../lib/plan.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const recipeWith = (id, ...keys) => makeRecipe(id, 1, {
  components: [{ name: 'Main', steps: [], ingredients: keys.map((key) => ({ item: key, key, amount: '1', basis: 'spoken' })) }],
});
const pasta = recipeWith('pasta', 'chicken', 'pasta');
const nuggets = recipeWith('nuggets', 'chicken', 'bread');
const milk = recipeWith('milk', 'banana', 'milk');
const recipes = [pasta, nuggets, milk];

/** Plan a recipe with a meal id we can read in the test. */
const plan = (...meals) => meals.reduce((p, [recipe, day, id]) => addToPlan(p, recipe, day ?? null, () => id), emptyPlan());
const add = (p, recipe, day, id) => addToPlan(p, recipe, day ?? null, () => id);
const boughtChicken = (p, ticks = {}) => setTick(ticks, 'chicken', true, mealIdsNeeding(p, recipes, 'chicken'));
const open = (p, ticks, key = 'chicken') => !tickedKeys(p, recipes, ticks).has(key);

test('row: a meal with that key is added, also the same recipe a second time: the key is open', () => {
  const p = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(p);
  assert.equal(open(p, ticks), false, 'ticked to begin with');
  assert.equal(open(add(p, 'nuggets', 'tue', 'b2'), ticks), true, 'another recipe with chicken');
  assert.equal(open(add(p, 'pasta', 'thu', 'c3'), ticks), true, 'the same recipe again, on another day');
});

test('row: a meal without the key is added, or a meal moves to another day: the key stays ticked', () => {
  const p = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(p);
  assert.equal(open(add(p, 'milk', 'tue', 'b2'), ticks), false);
  assert.equal(open(moveInPlan(p, 'pasta', 'mon', 'fri'), ticks), false);
  assert.equal(open(moveInPlan(p, 'pasta', 'mon', null), ticks), false);
});

test('row: one of two bought meals is removed: the key stays ticked', () => {
  const p = plan(['pasta', 'mon', 'a1'], ['nuggets', 'tue', 'b2']);
  const ticks = boughtChicken(p);
  assert.equal(open(p, ticks), false);
  assert.equal(open(removeFromPlan(p, 'nuggets', 'tue'), ticks), false);
  assert.equal(open(removeFromPlan(p, 'pasta', 'mon'), ticks), false);
});

test('row: bought meal A is removed and meal B with chicken is added: the key is open (the safe side)', () => {
  const p = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(p);
  assert.equal(open(add(removeFromPlan(p, 'pasta', 'mon'), 'nuggets', 'tue', 'b2'), ticks), true);
});

test('row: Clear week, then Undo: ticked again for the old meals, open if a new meal needs it', () => {
  const before = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(before);
  const cleared = emptyPlan();
  assert.equal(tickedKeys(cleared, recipes, ticks).size, 0, 'nothing planned: nothing ticked');
  assert.equal(open(undoPlanChange(cleared, before, cleared), ticks), false, 'Undo straight away');
  const withMilk = add(cleared, 'milk', 'tue', 'b2');
  assert.equal(open(undoPlanChange(withMilk, before, cleared), ticks), false, 'a meal without chicken was planned in between');
  const withNuggets = add(cleared, 'nuggets', 'tue', 'b2');
  assert.equal(open(undoPlanChange(withNuggets, before, cleared), ticks), true, 'one with chicken was');
  assert.deepEqual(undoPlanChange(withNuggets, before, cleared).items.map(mealId).sort(), ['a1', 'b2'], 'the old meal is back with its old id');
});

test('row: Clear week, then the same recipe planned again: the key is open', () => {
  const before = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(before);
  assert.equal(open(add(emptyPlan(), 'pasta', 'mon', 'z9'), ticks), true);
  // And when Undo then follows, the meal that is planned now is the one that counts, not the old one.
  const again = add(emptyPlan(), 'pasta', 'mon', 'z9');
  assert.equal(open(undoPlanChange(again, before, emptyPlan()), ticks), true);
});

test('row: a recipe edited so that it gains the ingredient: that key is open; another amount: stays ticked', () => {
  const p = plan(['milk', 'mon', 'a1'], ['pasta', 'tue', 'b2']);
  const ticks = boughtChicken(p);
  assert.equal(open(p, ticks), false);
  const withChicken = recipeWith('milk', 'banana', 'milk', 'chicken');
  assert.equal(tickedKeys(p, [withChicken, pasta], ticks).has('chicken'), false, 'the milk recipe needs chicken now: open');
  const sameWithOtherAmount = makeRecipe('pasta', 1, {
    components: [{ name: 'Main', steps: [], ingredients: [{ item: 'chicken', key: 'chicken', amount: '900g', basis: 'spoken' }] }],
  });
  assert.equal(tickedKeys(plan(['pasta', 'tue', 'b2']), [sameWithOtherAmount], boughtChicken(plan(['pasta', 'tue', 'b2']))).has('chicken'), true);
});

test('row: a new week without Clear week: the plan has no date, so the ticks stay', () => {
  const p = plan(['pasta', 'mon', 'a1']);
  const ticks = boughtChicken(p);
  assert.equal(open(normalizePlan(JSON.parse(JSON.stringify(p))), ticks), false, 'the plan read again from storage');
});

test('a key is ticked only when a planned meal needs it; ticking records every meal that needs it', () => {
  const p = plan(['pasta', 'mon', 'a1'], ['nuggets', 'tue', 'b2'], ['milk', 'wed', 'c3']);
  assert.deepEqual(mealIdsNeeding(p, recipes, 'chicken'), ['a1', 'b2']);
  assert.deepEqual(mealIdsNeeding(p, recipes, ' Chicken '), ['a1', 'b2'], 'key as the list compares it');
  assert.deepEqual(boughtChicken(p), { chicken: ['a1', 'b2'] });
  assert.equal(tickedKeys(emptyPlan(), recipes, { chicken: ['a1'] }).size, 0);
  assert.equal(tickedKeys(p, [], { chicken: ['a1', 'b2'] }).size, 0, 'recipes that are not loaded need nothing');
  assert.deepEqual([...tickedKeys(p, recipes, { chicken: ['a1', 'b2'], banana: ['c3'], bread: ['a1'] })].sort(), ['banana', 'chicken']);
});

test('meal ids: made on add, kept on move, `<recipe>|<day>` for a meal planned before ids', () => {
  const p = addToPlan(emptyPlan(), 'pasta', 'mon');
  assert.match(p.items[0].id, /^[a-z0-9]{1,40}$/);
  assert.match(newMealId(), /^[a-z0-9]{1,40}$/);
  assert.notEqual(newMealId(), newMealId());
  assert.equal(moveInPlan(p, 'pasta', 'mon', 'sun').items[0].id, p.items[0].id);
  assert.equal(normalizePlan(JSON.parse(JSON.stringify(p))).items[0].id, p.items[0].id, 'normalizePlan keeps a valid id');
  assert.equal(normalizePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'Not Valid!' }] }).items[0].id, undefined);

  const old = normalizePlan({ items: [{ recipe: 'pasta', day: 'mon' }, { recipe: 'milk', day: null }] });
  assert.deepEqual(old.items.map(mealId), ['pasta|mon', 'milk|any']);
  const moved = moveInPlan(old, 'pasta', 'mon', 'fri');
  assert.equal(moved.items.find((it) => it.recipe === 'pasta').id, 'pasta|mon', 'the old id is written into the meal before it moves');
  assert.deepEqual(normalizePlan(moved).items.map(mealId).sort(), ['milk|any', 'pasta|mon'], 'and survives being stored');
  const ticks = setTick({}, 'chicken', true, mealIdsNeeding(old, recipes, 'chicken'));
  assert.equal(tickedKeys(moved, recipes, ticks).has('chicken'), true, 'bought before the move: still bought');
  assert.equal(tickedKeys(old, recipes, ticks).has('chicken'), true);

  assert.equal(addToPlan(p, 'milk', null, () => p.items[0].id).items.length, 2, 'an id already in the plan is not used again');
  assert.notEqual(addToPlan(p, 'milk', null, () => p.items[0].id).items[1].id, p.items[0].id);
});

test('ticks: junk is dropped, unticking deletes the list, prune keeps what is asked for, Undo merges', () => {
  assert.deepEqual(normalizeTicks(null), {});
  assert.deepEqual(normalizeTicks(['chicken']), {});
  assert.deepEqual(normalizeTicks({ chicken: ['a1', 7, 'Bad Id', 'a1'], rice: [], salt: 'a1', ' Lime ': ['b2'] }), { chicken: ['a1'], lime: ['b2'] });
  assert.deepEqual(Object.keys(normalizeTicks(JSON.parse('{"__proto__":["a1"]}'))), ['__proto__'], 'kept as a plain key, the prototype is untouched');
  assert.equal(Object.getPrototypeOf(normalizeTicks(JSON.parse('{"__proto__":["a1"]}'))), Object.prototype, 'the prototype is still Object.prototype');
  const t = { chicken: ['a1', 'b2'], rice: ['a1'] };
  assert.deepEqual(setTick(t, 'chicken', false), { rice: ['a1'] }, 'by hand: the whole list goes');
  assert.deepEqual(setTick(t, 'rice', true, ['c3']), { chicken: ['a1', 'b2'], rice: ['a1', 'c3'] });
  assert.deepEqual(pruneTicks(t, new Set(['b2'])), { chicken: ['b2'] });
  assert.deepEqual(untickMeals(t, ['a1'], 'chicken'), { chicken: ['b2'], rice: ['a1'] }, 'one key, only for these meals');
  assert.deepEqual(untickMeals(t, ['a1']), { chicken: ['b2'] }, 'every key, only for these meals');
  assert.deepEqual(ticksOf(t, ['a1', 'z9']), { chicken: ['a1'], rice: ['a1'] }, 'what untickMeals takes away');
  assert.deepEqual(ticksOf(t, ['z9']), {});
  assert.deepEqual(normalizeTicks({ Chicken: ['a1'], ' chicken': ['b2', 'a1'] }), { chicken: ['a1', 'b2'] }, 'two spellings of one key are joined');
  assert.deepEqual(mergeTicks({ lime: ['c3'], rice: ['z9'] }, t), { lime: ['c3'], rice: ['a1', 'z9'], chicken: ['a1', 'b2'] });
  assert.deepEqual(t, { chicken: ['a1', 'b2'], rice: ['a1'] }, 'nothing is changed in place');
});

// ---------- the real week plan and shopping list ----------

const { mount: mountShop, CHECKED_KEY, LEGACY_CHECKED_KEY } = await import('../public/features/shopping-list.mjs');
const { addRecipeToWeek, writePlan } = await import('../public/features/week-plan.mjs');
globalThis.document = new EventTarget();
globalThis.window = new EventTarget();

const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => { m.delete(k); },
    json: (k) => JSON.parse(m.get(k) ?? 'null'),
  };
};
// A mount point that, like a node on the page, lets the module events reach the document.
const element = () => {
  const el = Object.assign(new EventTarget(), { innerHTML: '', querySelector: () => null, setAttribute() {}, focus() {} });
  const dispatch = el.dispatchEvent.bind(el);
  el.dispatchEvent = (e) => {
    const ok = dispatch(e);
    if (/^(rb|recipe-bank):/.test(e.type)) globalThis.document.dispatchEvent(new CustomEvent(e.type, { detail: e.detail }));
    return ok;
  };
  return el;
};
const isTicked = (el, key) => new RegExp(`data-key="${key}" checked`).test(el.innerHTML);
const tickBox = (el, key, checked = true) => {
  const e = new Event('change');
  Object.defineProperty(e, 'target', { value: { closest: () => ({ dataset: { key }, checked, closest: () => null }) } });
  el.dispatchEvent(e);
};
const shopOf = (storage, el = element()) => ({ el, shop: mountShop(el, { recipes, storage, css: false }) });

test('Add to week with no list on the page: the list that is opened afterwards has the key open', () => {
  const storage = memory();
  addRecipeToWeek('pasta', 'mon', { storage, target: null });
  const first = shopOf(storage);
  tickBox(first.el, 'chicken');
  assert.deepEqual(Object.keys(storage.json(CHECKED_KEY)), ['chicken']);
  first.shop.destroy();
  addRecipeToWeek('milk', 'tue', { storage, target: null });
  const second = shopOf(storage);
  assert.equal(isTicked(second.el, 'chicken'), true, 'a meal without chicken: still ticked');
  second.shop.destroy();
  addRecipeToWeek('nuggets', 'wed', { storage, target: null });
  const third = shopOf(storage);
  assert.equal(isTicked(third.el, 'chicken'), false, 'a meal with chicken');
  assert.match(third.el.innerHTML, /data-key="bread"/);
  third.shop.destroy();
});

test('a list on the page follows a plan that changes, and another tab that ticks', () => {
  const storage = memory();
  addRecipeToWeek('pasta', 'mon', { storage, target: null });
  const { el, shop } = shopOf(storage);
  tickBox(el, 'chicken');
  assert.deepEqual(Object.keys(storage.json(CHECKED_KEY)), ['chicken']);
  addRecipeToWeek('nuggets', 'tue', { storage });
  assert.equal(isTicked(el, 'chicken'), false, 'the plan-change event redraws it open');
  // Another tab buys it for both meals.
  const ids = storage.json('rb:week-plan').items.map((it) => it.id);
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ids }));
  globalThis.window.dispatchEvent(Object.assign(new Event('storage'), { key: CHECKED_KEY }));
  assert.equal(isTicked(el, 'chicken'), true);
  // This tab ticks bread; it re-reads storage first, so the other tab's tick is not lost.
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ids, pasta: ids.slice(0, 1) }));
  tickBox(el, 'bread');
  assert.deepEqual(Object.keys(storage.json(CHECKED_KEY)).sort(), ['bread', 'chicken', 'pasta']);
  // Unticking by hand deletes the key's whole list.
  tickBox(el, 'chicken', false);
  assert.equal(storage.json(CHECKED_KEY).chicken, undefined);
  shop.destroy();
});

test('Clear week with Undo on the real plan and list: ticked again; planned again instead: open', async () => {
  const { mount: mountWeek } = await import('../public/features/week-plan.mjs');
  const storage = memory();
  const offers = [];
  const undoToast = (label, { undo }) => offers.push({ label, undo });
  const weekEl = Object.assign(element(), { querySelector: () => ({ focus() {} }), querySelectorAll: () => [] });
  const clickClear = () => {
    const e = new Event('click');
    Object.defineProperty(e, 'target', { value: { closest: (sel) => (sel === '[data-clear]' ? {} : null) } });
    weekEl.dispatchEvent(e);
  };
  addRecipeToWeek('pasta', 'mon', { storage, target: null });
  const week = mountWeek(weekEl, { recipes, storage, css: false, undoToast });
  const { el, shop } = shopOf(storage);
  tickBox(el, 'chicken');
  clickClear();
  assert.equal(offers.at(-1).label, 'Week cleared');
  assert.equal(el.innerHTML, '', 'nothing planned: no list');
  offers.at(-1).undo();
  assert.equal(isTicked(el, 'chicken'), true, 'one Undo brings the meal and its tick back');
  clickClear();
  week.add('pasta', 'mon');
  assert.equal(isTicked(el, 'chicken'), false, 'the same recipe planned again after Clear week: open');
  week.destroy();
  shop.destroy();
});

test('a tick made between Clear week and its Undo keeps the cleared week\'s ticks, also one this page never saw', async () => {
  const { mount: mountWeek } = await import('../public/features/week-plan.mjs');
  const storage = memory();
  const offers = [];
  const weekEl = Object.assign(element(), { querySelector: () => ({ focus() {} }), querySelectorAll: () => [] });
  addRecipeToWeek('pasta', 'mon', { storage, target: null }); // planned before the week column mounts, as in the test above
  const week = mountWeek(weekEl, { recipes, storage, css: false, undoToast: (label, { undo }) => offers.push({ label, undo }) });
  const { el, shop } = shopOf(storage);
  tickBox(el, 'chicken');
  const clearEvent = new Event('click');
  Object.defineProperty(clearEvent, 'target', { value: { closest: (sel) => (sel === '[data-clear]' ? {} : null) } });
  weekEl.dispatchEvent(clearEvent);
  const clearUndo = offers.findLast((o) => o.label === 'Week cleared').undo;
  week.add('milk', 'tue');
  storage.setItem(CHECKED_KEY, JSON.stringify({ ...storage.json(CHECKED_KEY), rice: ['q7z9'] })); // a meal that is in no plan
  tickBox(el, 'banana');
  assert.deepEqual(storage.json(CHECKED_KEY).rice, ['q7z9'], 'it may be another tab\'s meal, or a cleared one whose Undo is still open');
  assert.ok(storage.json(CHECKED_KEY).chicken, 'the cleared week\'s meal was seen in this visit: its ticks are kept');
  clearUndo();
  assert.equal(isTicked(el, 'chicken'), true, 'Undo of Clear week finds its ticks');
  week.destroy();
  shop.destroy();
});

test('prune: ids of no known meal stay until there are too many, then the oldest go', () => {
  const made = (i) => `m${String(i).padStart(4, '0')}`; // like a made id: text order is age
  const many = Array.from({ length: SPARE_MEALS + 2 }, (_, i) => made(i));
  const t = { chicken: ['pasta|mon', ...many], rice: ['a1', made(0)] };
  const next = pruneTicks(t, new Set(['a1']), SPARE_MEALS);
  assert.equal(next.chicken.length, SPARE_MEALS);
  assert.equal(next.chicken.at(-1), made(SPARE_MEALS + 1), 'the newest stays');
  assert.equal(next.chicken.includes('pasta|mon'), false, 'an id without a time counts as the oldest');
  assert.deepEqual(next.rice, ['a1'], 'a planned meal always stays');
  assert.deepEqual(pruneTicks({ chicken: ['b2', 'pasta|mon'] }, new Set(), SPARE_MEALS), { chicken: ['b2', 'pasta|mon'] });
});

test('a tick here keeps what another tab ticked for a meal this page has not heard of yet', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'tabone1' }] }, { storage });
  const { el, shop } = shopOf(storage);
  // The other tab plans nuggets and ticks; its storage events have not reached this page.
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'tabone1' }, { recipe: 'nuggets', day: 'tue', id: 'tabtwo2' }] }, { storage, target: null });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['tabone1', 'tabtwo2'], bread: ['tabtwo2'] }));
  tickBox(el, 'pasta');
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['tabone1', 'tabtwo2'], bread: ['tabtwo2'], pasta: ['tabone1'] });
  shop.destroy();
});

test('a list mounted with a fixed plan unticks only for its own meals, one by one and with Untick all', () => {
  const click = () => { const e = new Event('click'); Object.defineProperty(e, 'target', { value: { closest: (sel) => (sel === '[data-untick]' ? {} : null) } }); return e; };
  const storage = memory();
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'fixweek1' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['fixweek1'] }));
  const el = element();
  const fixed = mountShop(el, { recipes, storage, css: false, plan: { items: [{ recipe: 'nuggets', day: null }] } });
  tickBox(el, 'chicken');
  assert.deepEqual(storage.json(CHECKED_KEY).chicken, ['fixweek1', 'nuggets|any']);
  tickBox(el, 'chicken', false);
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['fixweek1'] }, 'one box');
  tickBox(el, 'chicken');
  tickBox(el, 'bread');
  el.querySelector = () => null;
  el.dispatchEvent(click());
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['fixweek1'] }, 'Untick all');
  fixed.destroy();
});

/** A press on Untick all, also when the button is hidden (a stale click). */
const pressUntick = (el) => {
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: (sel) => (sel === '[data-untick]' ? {} : null) } });
  el.dispatchEvent(click);
};
/** The stored week as another tab leaves it: written, then the storage event. */
const planElsewhere = (storage, ...items) => {
  writePlan({ items }, { storage });
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'rb:week-plan' }));
};
/** A mounted list that keeps what it offers to undo. */
const offering = (storage, options = {}) => {
  const el = element();
  el.querySelector = () => null;
  const offers = [];
  const shop = mountShop(el, { recipes, storage, css: false, undoToast: (label, { undo }) => offers.push(undo), ...options });
  return { el, offers, shop };
};

test('Untick all in a list with a fixed plan: Undo brings back only what it took, and nothing ticked offers nothing', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'wk1' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['wk1'] }));
  const { el, offers, shop } = offering(storage, { plan: { items: [{ recipe: 'nuggets', day: null }] } });
  pressUntick(el);
  assert.equal(offers.length, 0, 'nothing of this list was ticked');
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['wk1'] });
  tickBox(el, 'chicken');
  pressUntick(el);
  assert.equal(offers.length, 1);
  storage.setItem(CHECKED_KEY, '{}'); // the week's own list unticks it meanwhile
  offers[0]();
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['nuggets|any'] }, 'the week stays unticked');
  shop.destroy();
});

test('Untick all in the week\'s list keeps the ticks of a cleared week and of another tab\'s meal', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'milk', day: 'tue', id: 'b2' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['a1'], banana: ['b2'] })); // a1: a cleared week, its Undo still open
  const { el, offers, shop } = offering(storage);
  pressUntick(el);
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['a1'] });
  planElsewhere(storage, { recipe: 'milk', day: 'tue', id: 'b2' }, { recipe: 'pasta', day: 'mon', id: 'a1' });
  assert.equal(isTicked(el, 'chicken'), true, 'Undo of Clear week: ticked again');
  assert.equal(isTicked(el, 'banana'), false);
  offers[0]();
  assert.deepEqual(storage.json(CHECKED_KEY), { banana: ['b2'], chicken: ['a1'] });
  shop.destroy();
});

test('a stale click on Untick all with nothing ticked changes nothing and offers nothing', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'z9' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['a1'] }));
  const { el, offers, shop } = offering(storage);
  pressUntick(el);
  assert.equal(offers.length, 0);
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['a1'] });
  // Bought for one of two meals: the key shows open, so there is nothing to untick either.
  planElsewhere(storage, { recipe: 'pasta', day: 'mon', id: 'a1' }, { recipe: 'nuggets', day: 'tue', id: 'z9' });
  assert.match(el.innerHTML, /data-key="bread"/, 'the second meal is on the list');
  assert.equal(isTicked(el, 'chicken'), false);
  pressUntick(el);
  assert.equal(offers.length, 0);
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['a1'] });
  shop.destroy();
});

test('unticking one box in the week\'s list keeps the ticks of a cleared week and of another tab\'s meal', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'nuggets', day: 'tue', id: 'b2' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['a1', 'b2'] })); // a1: a cleared week, its Undo still open
  const { el, shop } = offering(storage);
  assert.equal(isTicked(el, 'chicken'), true);
  tickBox(el, 'chicken', false);
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['a1'] });
  planElsewhere(storage, { recipe: 'nuggets', day: 'tue', id: 'b2' });
  assert.equal(isTicked(el, 'chicken'), false);
  planElsewhere(storage, { recipe: 'pasta', day: 'mon', id: 'a1' });
  assert.equal(isTicked(el, 'chicken'), true, 'Undo of Clear week: ticked again');
  shop.destroy();
});

test('a stale click on Untick all does nothing when the only ticked line is hidden by the pantry', () => {
  const storage = memory();
  writePlan({ items: [{ recipe: 'stew', day: 'mon', id: 'a1' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ salt: ['a1'] }));
  const { el, offers, shop } = offering(storage, { recipes: [recipeWith('stew', 'chicken', 'salt')], household: true, pantry: ['salt'] });
  assert.match(el.innerHTML, /data-key="chicken"/);
  assert.doesNotMatch(el.innerHTML, /data-key="salt"/);
  pressUntick(el);
  assert.equal(offers.length, 0);
  assert.deepEqual(storage.json(CHECKED_KEY), { salt: ['a1'] });
  // With a visible line ticked it works, and Undo brings both back.
  tickBox(el, 'chicken');
  pressUntick(el);
  assert.equal(offers.length, 1);
  assert.deepEqual(storage.json(CHECKED_KEY), {});
  offers[0]();
  assert.deepEqual(storage.json(CHECKED_KEY), { salt: ['a1'], chicken: ['a1'] });
  shop.destroy();
});

test('a tick that could not be kept does not leave its box checked', () => {
  const storage = memory();
  const long = 'x'.repeat(250); // a meal planned before ids; its `<recipe>|<day>` is too long for a meal id
  writePlan({ items: [{ recipe: long, day: 'mon' }] }, { storage });
  const { el, shop } = offering(storage, { recipes: [recipeWith(long, 'chicken')] });
  const box = { dataset: { key: 'chicken' }, checked: true, closest: (sel) => (sel === 'input[data-key]' ? box : null) };
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: box });
  el.dispatchEvent(change);
  assert.equal(isTicked(el, 'chicken'), false);
  assert.equal(box.checked, false, 'the box shows what the list says');
  shop.destroy();
});

test('a meal planned before ids can be ticked whatever its recipe id looks like', () => {
  const old = { items: [{ recipe: 'pasta bake', day: 'mon' }] };
  const bank = [recipeWith('pasta bake', 'chicken')];
  const t = setTick({}, 'chicken', true, mealIdsNeeding(old, bank, 'chicken'));
  assert.deepEqual(t, { chicken: ['pasta bake|mon'] });
  assert.ok(tickedKeys(old, bank, t).has('chicken'));
});

test('a list mounted with a fixed plan does not prune the real week\'s ticks', () => {
  const storage = memory();
  // The real week, written by "another page": its meal id has never been drawn by a list here.
  writePlan({ items: [{ recipe: 'pasta', day: 'mon', id: 'fx1' }] }, { storage });
  storage.setItem(CHECKED_KEY, JSON.stringify({ chicken: ['fx1'] }));
  const el = element();
  const fixed = mountShop(el, { recipes, storage, css: false, plan: { items: [{ recipe: 'milk', day: null }] } });
  tickBox(el, 'banana');
  assert.deepEqual(storage.json(CHECKED_KEY).chicken, ['fx1'], 'the week\'s tick is still there');
  assert.deepEqual(storage.json(CHECKED_KEY).banana, ['milk|any']);
  fixed.destroy();
});

test('Undo of "Untick all" when nothing comes back ticked: focus goes to the first box, not to a hidden button', () => {
  const storage = memory();
  addRecipeToWeek('pasta', 'mon', { storage, target: null });
  const focused = [];
  const el = element();
  el.querySelector = (sel) => (['[data-untick]', 'input[data-key]'].includes(sel)
    ? { get hidden() { return /data-untick hidden/.test(el.innerHTML); }, set hidden(_) {}, focus: () => focused.push(sel) } : null);
  const offers = [];
  const shop = mountShop(el, { recipes, storage, css: false, undoToast: (label, { undo }) => offers.push({ label, undo }) });
  tickBox(el, 'chicken');
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: (sel) => (sel === '[data-untick]' ? {} : null) } });
  el.dispatchEvent(click);
  addRecipeToWeek('nuggets', 'tue', { storage }); // a second meal with chicken: it shows open, Undo brings back only the first
  focused.length = 0;
  offers.findLast((o) => o.label === 'Ticks cleared').undo();
  assert.equal(isTicked(el, 'chicken'), false);
  assert.match(el.innerHTML, /data-untick hidden/);
  assert.deepEqual(focused, ['input[data-key]']);
  shop.destroy();
});

test('the old list of ticked keys is removed once and ticks start empty; a plan written without ids is read as it was', () => {
  const storage = memory();
  storage.setItem(LEGACY_CHECKED_KEY, '["chicken"]');
  writePlan({ items: [{ recipe: 'pasta', day: 'mon' }] }, { storage });
  const first = shopOf(storage);
  assert.equal(storage.getItem(LEGACY_CHECKED_KEY), null);
  assert.equal(isTicked(first.el, 'chicken'), false);
  tickBox(first.el, 'chicken');
  assert.deepEqual(storage.json(CHECKED_KEY), { chicken: ['pasta|mon'] }, 'a meal without an id counts as <recipe>|<day>');
  first.shop.destroy();
  storage.setItem(LEGACY_CHECKED_KEY, '["rice"]'); // an old tab that wrote it again is not read, only removed on the next mount
  const second = shopOf(storage);
  assert.equal(isTicked(second.el, 'chicken'), true);
  second.shop.destroy();
  assert.equal(LEGACY_CHECKED_KEY, 'rb:shopping-checked');
  assert.equal(CHECKED_KEY, 'rb:shopping-ticks');
});

test('a key named like an object property is only a key', () => {
  for (const key of ['__proto__', 'constructor']) {
    const t = setTick({}, key, true, ['m1']);
    assert.deepEqual(Object.entries(t), [[key, ['m1']]], key);
    assert.deepEqual(Object.entries(mergeTicks({}, t)), [[key, ['m1']]], key);
  }
  assert.equal(Object.prototype.m1, undefined);
  assert.equal(Object.getPrototypeOf(setTick({}, '__proto__', true, ['m1'])), Object.prototype);
});
