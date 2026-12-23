// Your number: how many adult portions a recipe feeds, for a recipe whose `serves` gives no plain number.
// Pure logic in lib/purchase.mjs; the form in the shopping list is tested in test/estimates-ui.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  purchaseList, purchaseListText, needsServesEstimate, parseEstimate, formatEstimate, normalizeEstimates, setEstimate,
  MAX_ESTIMATE, MAX_ESTIMATES, undoEstimate, scalableAmounts, estimateChangesLittle, pruneEstimates, householdFactor,
} from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const recipe = (id, serves, ingredients) => ({ id, title: id[0].toUpperCase() + id.slice(1), serves, components: [{ name: 'Main', steps: [], ingredients }] });
const nuggets = recipe('nuggets', 'about 12 nuggets', [ing('Chicken breast', 'chicken', '680g')]);
const pasta = recipe('pasta', '4', [ing('Pasta', 'pasta', '500g')]);
const wraps = recipe('wraps', null, [ing('Tortillas', 'tortilla', '4')]);
const adults = (n) => ({ ...defaultProfile(), people: { ...defaultProfile().people, adult: n } });
const plan = (...ids) => ({ items: ids.map((id) => ({ recipe: id, day: null })) });
const item = (p, key) => p.groups.flatMap((g) => g.items).find((it) => it.key === key);

test('which recipes need a number: items, nothing or a rate, never a plain serving count', () => {
  assert.equal(needsServesEstimate(nuggets), true);
  assert.equal(needsServesEstimate(wraps), true);
  assert.equal(needsServesEstimate({ serves: '7 burritos' }), true);
  assert.equal(needsServesEstimate({ serves: '2 thighs per person' }), true);
  assert.equal(needsServesEstimate(pasta), false);
  assert.equal(needsServesEstimate({ serves: '10 bowls' }), false);
  assert.equal(needsServesEstimate(null), false);
});

test('a typed number is above 0 and at most 100, with a point or a comma, or nothing', () => {
  for (const [typed, expected] of [['4', 4], [' 3 ', 3], ['2.5', 2.5], ['2,5', 2.5], [7, 7], [1.333, 1.33], ['100', 100], ['0.5', 0.5]]) {
    assert.equal(parseEstimate(typed), expected, String(typed));
  }
  for (const typed of ['', '0', '-1', 'lots', '1e3', '101', '4 people', '2,5,1', '1,000', '.5', 0, -2, 0.001, NaN, Infinity, 101, null, undefined, {}, []]) {
    assert.equal(parseEstimate(typed), null, String(typed));
  }
  assert.equal(MAX_ESTIMATE, 100);
  assert.equal(formatEstimate(2.5), '2.5');
  assert.equal(formatEstimate(7), '7');
  assert.equal(formatEstimate(1.333), '1.33');
});

test('stored numbers are checked on the way in: junk, bad ids and prototype keys are dropped', () => {
  assert.deepEqual(normalizeEstimates(null), {});
  assert.deepEqual(normalizeEstimates('7'), {});
  assert.deepEqual(normalizeEstimates(['x']), {});
  const stored = JSON.parse('{"nuggets":6,"bad id":2,"__proto__":3,"constructor":4,"prototype":5,"wraps":"2,5","zero":0,"big":1000,"Upper":2,"text":"lots"}');
  const clean = normalizeEstimates(stored);
  assert.deepEqual(clean, { nuggets: 6, wraps: 2.5 });
  assert.equal(Object.getPrototypeOf(clean), Object.prototype, 'no prototype was replaced');
  assert.equal(({}).polluted, undefined);
  const many = Object.fromEntries(Array.from({ length: MAX_ESTIMATES + 10 }, (_, i) => [`r${i}`, 2]));
  assert.equal(Object.keys(normalizeEstimates(many)).length, MAX_ESTIMATES);
  // Full: a new number is refused, also for an id of digits, which JavaScript lists before all others.
  const full = Object.fromEntries(Array.from({ length: MAX_ESTIMATES }, (_, i) => [`kept-${i}`, 2]));
  assert.deepEqual(setEstimate(full, '123', 4), full, 'no kept number gives way');
  assert.deepEqual(undoEstimate(full, 'nuggets', 4), full, 'an Undo that finds no room changes nothing');
  assert.equal(setEstimate(full, 'kept-7', 4)['kept-7'], 4, 'a kept number can still change');
});

test('setEstimate returns a new object; an empty or invalid value removes the entry', () => {
  const start = { wraps: 3 };
  const e = setEstimate(start, 'nuggets', '6');
  assert.deepEqual(e, { wraps: 3, nuggets: 6 });
  assert.deepEqual(start, { wraps: 3 }, 'the input is untouched');
  assert.deepEqual(setEstimate(e, 'nuggets', ''), { wraps: 3 });
  assert.deepEqual(setEstimate(e, 'nuggets', null), { wraps: 3 });
  assert.deepEqual(setEstimate(e, 'nuggets', 'nonsense'), { wraps: 3 }, 'junk clears instead of keeping a stale number');
  assert.deepEqual(setEstimate(e, 'wraps', '2,5'), { wraps: 2.5, nuggets: 6 });
  for (const id of ['__proto__', 'constructor', 'prototype', 'Bad Id', '', null]) assert.deepEqual(setEstimate(e, id, 2), e, String(id));
  assert.equal(({}).polluted, undefined);
});

test('a recipe with a number scales and says so; one that states servings keeps the creator\'s number', () => {
  const before = JSON.stringify(nuggets);
  const unscaled = purchaseList(plan('nuggets'), [nuggets], adults(2));
  assert.equal(unscaled.recipes[0].flag, 'serves-items');
  assert.equal(unscaled.recipes[0].estimate, false);
  assert.equal(item(unscaled, 'chicken').amount, '680g');

  const p = purchaseList(plan('nuggets', 'pasta'), [nuggets, pasta], adults(2), { servesOverride: { nuggets: 4, pasta: 8 } });
  const [n, pa] = p.recipes;
  assert.deepEqual([n.id, n.servesCount, n.factor, n.flag, n.estimate], ['nuggets', 4, 0.5, null, true]);
  assert.deepEqual([pa.id, pa.servesCount, pa.factor, pa.estimate], ['pasta', 4, 0.5, false], 'the creator\'s "4" beats a stored 8');
  assert.equal(item(p, 'chicken').amount, '340 g');
  assert.equal(item(p, 'chicken').flagged, false);
  assert.equal(purchaseListText(p).split('\n').find((l) => l.startsWith('Meals:')), 'Meals: Nuggets (feeds 4, your number); Pasta');
  assert.equal(JSON.stringify(nuggets), before, 'nothing is written into the recipe');
});

test('words, rates and missing amounts stay as written, with the check', () => {
  const mixed = recipe('mixed', '7 burritos', [
    ing('Cheese', 'cheese', 'a good amount'),
    ing('Rolls', 'roll', '1 per roll'),
    ing('Sauce', 'hot sauce', '20 g per roll'),
    ing('Salsa', 'salsa', null),
    ing('Beef', 'beef', '700g'),
  ]);
  const p = purchaseList(plan('mixed'), [mixed], adults(2), { servesOverride: { mixed: 7 } });
  assert.equal(item(p, 'beef').amount, '200 g');
  for (const [key, flag] of [['cheese', 'words'], ['roll', 'per-unit'], ['hot sauce', 'per-unit'], ['salsa', 'unstated']]) {
    assert.equal(item(p, key).flagged, true, key);
    assert.deepEqual(item(p, key).flags, [flag], key);
  }
  assert.equal(item(p, 'roll').amount, '1 per roll');
  assert.equal(item(p, 'hot sauce').amount, '20 g per roll');
  assert.equal(item(p, 'salsa').amount, null);
});

test('Beefy 5-Layer Burritos: 2 adults and 2 children of 6 to 10, feeds 7', async () => {
  const burritos = JSON.parse(await readFile(join(ROOT, 'recipes', 'beefy-5-layer-burritos.json'), 'utf8'));
  assert.equal(needsServesEstimate(burritos), true, '"7 burritos" counts items');
  const profile = { ...defaultProfile(), people: { ...defaultProfile().people, adult: 2, child6to10: 2 } };

  const without = purchaseList(plan(burritos.id), [burritos], profile);
  assert.equal(without.servings, 3.2);
  assert.equal(without.recipes[0].flag, 'serves-items');
  assert.equal(item(without, 'tortilla').amount, '7', 'without a number the creator\'s amount stays');

  const p = purchaseList(plan(burritos.id), [burritos], profile, { servesOverride: setEstimate({}, burritos.id, '7') });
  assert.equal(p.recipes[0].estimate, true);
  assert.equal(p.recipes[0].servesCount, 7);
  assert.equal(item(p, 'minced beef').amount, '0.91 lb');
  assert.equal(item(p, 'tortilla').amount, 'about 3¼ (buy 4)');
  assert.equal(item(p, 'refried beans').amount, 'about ½ can (buy 1)');
  assert.equal(item(p, 'greek yoghurt').amount, '128 g', 'no hint on grams');
  const text = purchaseListText(p);
  assert.match(text, /^Meals: High-Protein Beefy 5-Layer Burritos \(feeds 7, your number\)$/m);
  assert.match(text, /^- tortilla: about 3¼ \(buy 4\)/m);
});

test('the estimate key is documented where the browser storage is listed', async () => {
  const design = await readFile(join(ROOT, 'docs', 'design', 'DESIGN.md'), 'utf8');
  assert.match(design, /`rb:serves-estimates`/);
});

test('undoEstimate puts a forgotten number back, unless a number was typed for that recipe since', () => {
  const now = { wraps: 3 };
  assert.deepEqual(undoEstimate(now, 'nuggets', 6), { wraps: 3, nuggets: 6 });
  assert.deepEqual(now, { wraps: 3 }, 'the input is untouched');
  assert.deepEqual(undoEstimate({ wraps: 3, nuggets: 8 }, 'nuggets', 6), { wraps: 3, nuggets: 8 }, 'the number typed since stays');
  assert.deepEqual(undoEstimate({ wraps: 3 }, 'nuggets', 'lots'), { wraps: 3 }, 'nothing valid to put back');
  assert.deepEqual(undoEstimate({ wraps: 3 }, '__proto__', 6), { wraps: 3 });
  assert.equal(({}).polluted, undefined);
  assert.deepEqual(undoEstimate(JSON.parse('{"bad id":2,"wraps":"x"}'), 'nuggets', 6), { nuggets: 6 }, 'junk is dropped on the way');
});

test('how much a number would change: amounts that scale, and when that is little', () => {
  const lines = (...amounts) => recipe('r', null, amounts.map((a, i) => ing(`Item ${i}`, `key${i}`, a)));
  assert.deepEqual(scalableAmounts(lines('200g', '1 can', 'a pinch', null, '1 per roll', '2-3 cloves')), { scalable: 3, total: 6 });
  assert.deepEqual(scalableAmounts(null), { scalable: 0, total: 0 });
  assert.deepEqual(scalableAmounts({ components: 'x' }), { scalable: 0, total: 0 });
  // Little: fewer than 4 amounts scale and fewer than half of them.
  assert.equal(estimateChangesLittle(lines('200g', null, null, null, null)), true, '1 of 5');
  assert.equal(estimateChangesLittle(lines(null, 'a squeeze', 'some')), true, '0 of 3');
  assert.equal(estimateChangesLittle(lines('200g', '1 can', '2 tbsp')), false, 'all 3 scale');
  assert.equal(estimateChangesLittle(lines('200g', '1 can', '2 tbsp', '4', ...Array(10).fill(null))), false, '4 scale');
  assert.equal(estimateChangesLittle(lines('200g', '1 can', null, null)), false, 'half of them scale');
});

test('the recipes the plan names: pho and cold-pan chicken change little, the burritos do not', async () => {
  const read = async (id) => JSON.parse(await readFile(join(ROOT, 'recipes', `${id}.json`), 'utf8'));
  for (const id of ['lazy-girl-pho', 'cold-pan-chicken']) {
    const r = await read(id);
    assert.equal(needsServesEstimate(r), true, id);
    assert.equal(scalableAmounts(r).scalable, 1, id);
    assert.equal(estimateChangesLittle(r), true, id);
  }
  const burritos = await read('beefy-5-layer-burritos');
  assert.ok(scalableAmounts(burritos).scalable >= 4);
  assert.equal(estimateChangesLittle(burritos), false);
});

test('every amount scaled with your number is marked: the source, the item, and the copied text', () => {
  const pasta = recipe('pasta', '4', [ing('Beef', 'beef', '400g'), ing('Pasta', 'pasta', '500g')]);
  const wraps = recipe('wraps', '7 wraps', [ing('Beef', 'beef', '700g'), ing('Tortillas', 'tortilla', '7'), ing('Salsa', 'salsa', 'a good amount')]);
  const p = purchaseList(plan('pasta', 'wraps'), [pasta, wraps], adults(2), { servesOverride: { wraps: 7 } });
  const beef = item(p, 'beef');
  assert.equal(beef.amount, '400 g', 'merged: 200 g from each');
  assert.equal(beef.estimate, true, 'the total includes an amount scaled with your number');
  assert.deepEqual(beef.sources.map((s) => [s.recipeId, s.estimate]), [['pasta', false], ['wraps', true]]);
  assert.equal(item(p, 'pasta').estimate, false);
  assert.equal(item(p, 'tortilla').estimate, true);
  assert.equal(item(p, 'salsa').estimate, false, 'words are the creator\'s own, not scaled: no mark');
  assert.equal(item(p, 'salsa').sources[0].estimate, false);

  const text = purchaseListText(p);
  assert.match(text, /^- beef: 400 g \(uses your number\)$/m);
  assert.match(text, /^- pasta: 250 g$/m);
  assert.match(text, /^- tortilla: 2 \(uses your number\)$/m);
  const withSources = purchaseListText(p, { sources: true });
  assert.match(withSources, /^- beef: 400 g \(uses your number\)$/m);
  assert.match(withSources, /^ {4}400g, Pasta$/m);
  assert.match(withSources, /^ {4}700g, Wraps \(your number\)$/m);
  assert.match(withSources, /^ {4}7, Wraps \(your number\)$/m);
  assert.match(withSources, /^ {4}a good amount, Wraps$/m, 'words: no mark');

  // Without a number nothing is marked.
  const plain = purchaseList(plan('pasta'), [pasta], adults(2));
  assert.doesNotMatch(purchaseListText(plain, { sources: true }), /your number/);
  assert.equal(item(plain, 'beef').estimate, false);
});

test('pruneEstimates keeps only the numbers of recipes that are in the bank', () => {
  assert.deepEqual(pruneEstimates({ wraps: 3, gone: 2, nuggets: 6 }, ['wraps', 'nuggets', 'pasta']), { wraps: 3, nuggets: 6 });
  assert.deepEqual(pruneEstimates(JSON.parse('{"__proto__":2,"wraps":"x","nuggets":4}'), ['nuggets']), { nuggets: 4 });
  assert.deepEqual(pruneEstimates({ wraps: 3 }, null), {});
});

test('householdFactor: the creator\'s number wins, then the reader\'s own, else nothing to scale by', () => {
  assert.deepEqual(householdFactor(pasta, 2, { pasta: 10 }), { factor: 0.5, estimate: null });
  assert.deepEqual(householdFactor(wraps, 2, { wraps: 8 }), { factor: 0.25, estimate: 8 });
  assert.deepEqual(householdFactor(nuggets, 3, { nuggets: '1,5' }), { factor: 2, estimate: 1.5 }, 'items, not servings');
  assert.equal(householdFactor(wraps, 2, {}), null);
  for (const junk of [null, 'x', [], { wraps: 'lots' }, { wraps: 0 }, { wraps: 1e9 }]) assert.equal(householdFactor(wraps, 2, junk), null, JSON.stringify(junk));
  assert.equal(householdFactor({ ...wraps, id: 'constructor' }, 2, {}), null, 'no number comes from the prototype');
  assert.equal(householdFactor(wraps, 0, { wraps: 8 }), null);
});
