import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  DEFAULT_PANTRY, FLAGS, parseMeasure, unitKey, normalizePantry, purchaseList, householdLine, purchaseListText, planCostEstimate,
} from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';
import { emptyPlan } from '../lib/plan.mjs';

const ing = (item, key, amount, basis = amount == null ? 'unstated' : 'spoken') => ({ item, key, amount, basis });
const recipe = (id, serves, ingredients, title = id) => ({ id, title, serves, components: [{ name: 'Main', steps: [], ingredients }] });
const household = (people) => ({ ...defaultProfile(), people: { ...defaultProfile().people, adult: 0, ...people } });
const adults = (n) => household({ adult: n });
const plan = (...items) => ({ items: items.map((x) => (typeof x === 'string' ? { recipe: x, day: null } : x)) });
const items = (p) => p.groups.flatMap((g) => g.items);
const item = (p, key) => items(p).find((it) => it.key === key);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

const alpha = recipe('alpha', '4', [
  ing('Chicken thighs', 'chicken', '800g'),
  ing('Basmati rice', 'rice', '1 1/2 cups'),
  ing('Onion', 'onion', '1 large'),
  ing('Salt', 'salt', 'a pinch'),
  ing('Oil', 'cooking oil', null),
  ing('Garlic', 'garlic', '2–3 cloves'),
  ing('Coconut milk', 'coconut milk', '1 can'),
], 'Alpha');

// ---------- reading amounts ----------

const measures = [
  // [creator's amount, lo, hi, unit, base, size, approx]
  ['800g', 800, 800, 'g', 'g', 1, false],
  ['1.5dl', 1.5, 1.5, 'dl', 'ml', 100, false],
  ['1,5 dl', 1.5, 1.5, 'dl', 'ml', 100, false],
  ['1,000 g', 1000, 1000, 'g', 'g', 1, false],
  ['2 kilos', 2, 2, 'kg', 'g', 1000, false],
  ['2 lb (~907 g)', 2, 2, 'lb', 'oz', 16, false],
  ['½ cup (about 110 g)', 0.5, 0.5, 'cup', 'cup', 1, false],
  ['about 1 cup', 1, 1, 'cup', 'cup', 1, true],
  ['~ 100 ml', 100, 100, 'ml', 'ml', 1, true],
  ['approx. 200 g', 200, 200, 'g', 'g', 1, true],
  ['1 1/2 cups', 1.5, 1.5, 'cup', 'cup', 1, false],
  ['1½ cups', 1.5, 1.5, 'cup', 'cup', 1, false],
  ['1 ½ tsp', 1.5, 1.5, 'tsp', 'tsp', 1, false],
  ['¾ tbsp', 0.75, 0.75, 'tbsp', 'tbsp', 1, false],
  ['3 Tbsp', 3, 3, 'tbsp', 'tbsp', 1, false],
  ['2–3 cloves', 2, 3, 'clove', 'clove', 1, false],
  ['2 to 3 cloves', 2, 3, 'clove', 'clove', 1, false],
  ['1/2–1', 0.5, 1, '', '', 1, false],
  ['7', 7, 7, '', '', 1, false],
  ['Juice of 1/2 lime', 0.5, 0.5, 'lime', 'lime', 1, false],
  ['1 large', 1, 1, 'large', 'large', 1, false],
  ['2 whole garlic bulbs', 2, 2, 'whole garlic bulb', 'whole garlic bulb', 1, false],
  ['1 tsp each', 1, 1, 'tsp', 'tsp', 1, false],
  ['2 heaped tbsp', 2, 2, 'heaped tbsp', 'heaped tbsp', 1, false],
  ['4 bunches', 4, 4, 'bunch', 'bunch', 1, false],
  ['2 tomatoes', 2, 2, 'tomato', 'tomato', 1, false],
  ['20 g (for both)', 20, 20, 'g', 'g', 1, false],
];

test('parseMeasure reads plain amounts: fractions, mixed numbers, unicode, ranges, units', () => {
  for (const [input, lo, hi, unit, base, size, approx] of measures) {
    const m = parseMeasure(input);
    assert.ok(m, input);
    close(m.lo, lo);
    close(m.hi, hi);
    assert.equal(m.unit, unit, input);
    assert.equal(m.base, base, input);
    assert.equal(m.size, size, input);
    assert.equal(m.approx, approx, input);
  }
});

test('parseMeasure refuses words, rates, two measures, pack sizes and broken numbers', () => {
  for (const input of [
    'a good amount', 'a couple', 'enough for 12 subs', '½ a garlic head', '200g / 2dl', '2 x 400g tins', '500g 5% beef mince',
    '1 tsp spoken / 1 tbsp in description', '2 per person', '1/0 cup', '0 g', '3–2 cups', '5%', '1 cup or 2', null, '', '   ', 42,
  ]) {
    assert.equal(parseMeasure(input), null, String(input));
  }
});

test('an -ie word drops only the s, so pies and pie are one line', () => {
  for (const [many, one] of [
    ['pies', 'pie'], ['smoothies', 'smoothie'], ['veggies', 'veggie'], ['chillies', 'chilli'], ['calories', 'calorie'],
  ]) {
    assert.equal(parseMeasure(`2 ${many}`).one, one, many);
    assert.equal(parseMeasure(`1 ${one}`).one, one, one);
  }
  assert.equal(parseMeasure('2 berries').one, 'berry');
  assert.equal(parseMeasure('2 cherries').one, 'cherry');
  const baked = recipe('pies', '2', [ing('Pies', 'pie', '2 pies')]);
  const slice = recipe('slice', '2', [ing('Pie', 'pie', '1 pie')]);
  const p = purchaseList(plan('pies', 'slice'), [baked, slice], adults(2));
  assert.equal(item(p, 'pie').parts.length, 1);
  assert.equal(item(p, 'pie').amount, '3 pies');

  const many = recipe('many', '4', [ing('Chillies', 'chilli', '2 chillies')]);
  const one = recipe('one', '2', [ing('Chilli', 'chilli', '1 chilli')]);
  const hot = purchaseList(plan('many', 'one'), [many, one], adults(2));
  assert.equal(item(hot, 'chilli').parts.length, 1);
  assert.equal(item(hot, 'chilli').amount, '2 chillies');
});

test('cookie and brownie drop only the s; berry and cherry keep y', () => {
  assert.equal(parseMeasure('2 cookies').one, 'cookie');
  assert.equal(parseMeasure('2 cookies').many, 'cookies');
  assert.equal(parseMeasure('1 cookie').one, 'cookie');
  assert.equal(parseMeasure('2 brownies').one, 'brownie');
  assert.equal(parseMeasure('2 berries').one, 'berry');
  assert.equal(parseMeasure('2 cherries').one, 'cherry');
  assert.equal(unitKey('cookies').base, 'cookie');
  assert.equal(unitKey('berries').base, 'berry');

  const baked = recipe('baked', '2', [ing('Cookies', 'cookie', '1 cookie')]);
  const more = recipe('more', '2', [ing('Cookies', 'cookie', '2 cookies')]);
  const p = purchaseList(plan('baked', 'more'), [baked, more], adults(2));
  assert.equal(item(p, 'cookie').parts.length, 1);
  assert.equal(item(p, 'cookie').amount, '3 cookies');
});

test('counted units take the singular of search: quiches and quiche, mangoes and mango add up', () => {
  assert.equal(parseMeasure('2 quiches').one, 'quiche');
  assert.equal(parseMeasure('2 quiches').many, 'quiches');
  assert.equal(parseMeasure('2 mousses').one, 'mousse');
  assert.equal(parseMeasure('2 hoagies').one, 'hoagie');
  assert.equal(parseMeasure('2 mangoes').one, 'mango');
  assert.equal(unitKey('cans').base, 'can');
  assert.equal(unitKey('brioches').base, 'brioche');

  const one = recipe('one', '2', [ing('Quiche', 'quiche', '1 quiche'), ing('Mango', 'mango', '1 mango')]);
  const two = recipe('two', '2', [ing('Quiches', 'quiche', '2 quiches'), ing('Mangoes', 'mango', '2 mangoes')]);
  const p = purchaseList(plan('one', 'two'), [one, two], adults(2));
  assert.equal(item(p, 'quiche').parts.length, 1);
  assert.equal(item(p, 'quiche').amount, '3 quiches');
  assert.equal(item(p, 'mango').parts.length, 1);
  assert.match(item(p, 'mango').amount, /^3 mango/);
});

// One recipe for 2, bought for 4 adults: every amount doubles.
const doubled = (amount, key = 'thing') => {
  const p = purchaseList(plan('r'), [recipe('r', '2', [ing('Thing', key, amount)])], adults(4));
  return item(p, key).amount;
};

test('a scaled count keeps the plural the creator wrote: chilies stay chilies, never chilis', () => {
  assert.equal(doubled('2 chilies'), '4 chilies');
  assert.equal(doubled('2 chillies'), '4 chillies');
  assert.equal(doubled('1 chili'), '2 chilies');
  assert.equal(doubled('1 chilli'), '2 chillies');
  assert.equal(doubled('2 mangoes'), '4 mangoes');
  assert.equal(doubled('2 patties'), '4 patties');
  assert.equal(doubled('1 clove'), '2 cloves');
  assert.equal(parseMeasure('2 chilies').one, 'chili');
});

test('a scaled unit that is an abbreviation or already plural never gains an s or es', () => {
  assert.equal(doubled('2 pcs'), '4 pcs');
  assert.equal(doubled('2 pc'), '4 pc');
  assert.equal(doubled('2 qts'), '4 qts');
  assert.equal(doubled('2 pkts'), '4 pkts');
  assert.equal(doubled('1 pkt'), '2 pkt');
  assert.equal(doubled('2 lbs'), '4 lb');
  assert.equal(doubled('2 oz'), '4 oz');
  assert.equal(doubled('200 g'), '400 g');
  assert.equal(doubled('100 ml'), '200 ml');
  assert.equal(doubled('2 tbsp'), '4 tbsp');
  assert.equal(doubled('1 tsp'), '2 tsp');
  assert.equal(doubled('1 kg'), '2 kg');
  // Accented vowels are vowels: "pâté" is a word, not an abbreviation.
  assert.equal(doubled('1 pâté'), '2 pâtés');
  assert.equal(doubled('2 pâtés'), '4 pâtés');
  assert.equal(parseMeasure('2 x 400g'), null);
  // "1 pc" and "2 pcs" are one unit and add up, as before.
  const p = purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Thing', 'thing', '2 pcs')]),
    recipe('b', '2', [ing('Thing', 'thing', '1 pc')]),
  ], adults(2));
  assert.equal(item(p, 'thing').parts.length, 1);
  assert.equal(item(p, 'thing').amount, '3 pcs');
});

test('-ves and -zes counts: knife and knives, spritz and spritzes are one unit with the right plural', () => {
  assert.equal(parseMeasure('2 knives').one, 'knife');
  assert.equal(parseMeasure('2 spritzes').one, 'spritz');
  assert.equal(parseMeasure('2 fizzes').one, 'fizz');
  assert.equal(doubled('1 knife'), '2 knives');
  assert.equal(doubled('1 spritz'), '2 spritzes');
  assert.equal(doubled('1 fizz'), '2 fizzes');
  assert.equal(doubled('1 calf'), '2 calves');
  assert.equal(doubled('1 olive'), '2 olives');
  assert.equal(doubled('1 sieve'), '2 sieves');
  assert.equal(parseMeasure('2 joes').one, 'joe');
  assert.equal(parseMeasure('2 olives').one, 'olive');
  assert.equal(parseMeasure('2 cloves').one, 'clove');
  const p = purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Lemon', 'lemon', '1 spritz')]),
    recipe('b', '2', [ing('Lemon', 'lemon', '2 spritzes')]),
  ], adults(2));
  assert.equal(item(p, 'lemon').parts.length, 1);
  assert.equal(item(p, 'lemon').amount, '3 spritzes');
});

test('unitKey gives the base unit a price or amount adds up in', () => {
  assert.deepEqual(unitKey('kg'), { base: 'g', size: 1000 });
  assert.deepEqual(unitKey('g'), { base: 'g', size: 1 });
  assert.deepEqual(unitKey('dl'), { base: 'ml', size: 100 });
  assert.deepEqual(unitKey('Litres'), { base: 'ml', size: 1000 });
  assert.deepEqual(unitKey('Pounds'), { base: 'oz', size: 16 });
  assert.deepEqual(unitKey('cans'), { base: 'can', size: 1 });
  assert.deepEqual(unitKey('large onions'), { base: 'large onion', size: 1 });
  assert.deepEqual(unitKey(''), { base: '', size: 1 });
  assert.deepEqual(unitKey('each'), { base: '', size: 1 });
  assert.equal(unitKey('400g'), null);
  assert.equal(unitKey('a can'), null);
  assert.equal(unitKey(42), null);
});

test('normalizePantry cleans a list or a typed text', () => {
  assert.deepEqual(normalizePantry('Salt, black  pepper;\nsalt,, '), ['salt', 'black pepper']);
  assert.deepEqual(normalizePantry([1, null, 'x'.repeat(61), ' Oil ', 'oil']), ['oil']);
  assert.deepEqual(normalizePantry(null), []);
  assert.deepEqual(normalizePantry({ salt: true }), []);
  assert.equal(normalizePantry(Array.from({ length: 150 }, (_, i) => `k${i}`)).length, 100);
  assert.deepEqual([...DEFAULT_PANTRY], ['salt', 'black pepper', 'cooking oil']);
  assert.ok(Object.isFrozen(DEFAULT_PANTRY));
});

// ---------- the purchase list ----------

test('one recipe for two adults: halved from 4 servings, words and unstated amounts flagged', () => {
  const p = purchaseList(plan('alpha'), [alpha], adults(2));
  assert.equal(p.servings, 2);
  assert.equal(p.household, '2 adults');
  assert.equal(p.people, 2);
  assert.equal(p.meals, 1);
  assert.equal(p.recipes.length, 1);
  assert.equal(p.recipes[0].factor, 0.5);
  assert.equal(p.recipes[0].servesCount, 4);
  assert.equal(p.recipes[0].flag, null);
  assert.equal(p.itemCount, 7);
  assert.equal(p.flaggedCount, 2);
  assert.deepEqual(p.leftOut, []);
  assert.deepEqual(p.groups.map((g) => g.aisle), ['produce', 'meat', 'dry', 'sauces', 'staples']);

  assert.equal(item(p, 'chicken').amount, '400 g');
  assert.equal(item(p, 'rice').amount, '¾ cup');
  assert.equal(item(p, 'onion').amount, '½ large');
  assert.equal(item(p, 'garlic').amount, '1–1½ cloves');
  assert.equal(item(p, 'coconut milk').amount, '½ can (buy 1)');

  const chicken = item(p, 'chicken');
  assert.equal(chicken.flagged, false);
  assert.deepEqual(chicken.flags, []);
  assert.deepEqual(chicken.parts, [{ kind: 'total', unit: 'g', lo: 400, hi: 400, approx: false, text: '400 g', sources: [0] }]);
  assert.deepEqual(chicken.sources[0], {
    recipeId: 'alpha', title: 'Alpha', component: 'Main', item: 'Chicken thighs', original: '800g', basis: 'spoken', note: null,
    times: 1, factor: 0.5, estimate: false, status: 'added', amount: '400g', measure: { lo: 800, hi: 800, unit: 'g', approx: false },
  });

  const salt = item(p, 'salt');
  assert.equal(salt.amount, 'a pinch');
  assert.deepEqual(salt.flags, ['words']);
  assert.equal(salt.flagged, true);
  assert.deepEqual(salt.parts, [{ kind: 'text', unit: null, text: 'a pinch', flag: 'words', sources: [0] }]);

  const oil = item(p, 'cooking oil');
  assert.equal(oil.amount, null);
  assert.deepEqual(oil.flags, ['unstated']);
  assert.deepEqual(oil.parts, []);
  assert.equal(oil.sources[0].status, 'unstated');
});

test('a recipe planned twice and a second recipe: same units add up, different units stay apart', () => {
  const beta = recipe('beta', '2', [
    ing('Chicken breast', 'chicken', '1 kg'),
    ing('Rice', 'rice', '200 g'),
    ing('Garlic', 'garlic', '4 cloves'),
  ], 'Beta');
  const p = purchaseList(plan({ recipe: 'alpha', day: 'mon' }, { recipe: 'alpha', day: 'thu' }, { recipe: 'beta', day: 'tue' }), [alpha, beta], adults(2));
  assert.equal(p.meals, 3);
  assert.deepEqual(p.recipes.map((r) => [r.id, r.times, r.factor]), [['alpha', 2, 0.5], ['beta', 1, 1]]);
  assert.deepEqual(p.recipes[0].days, ['mon', 'thu']);

  // 800 g × ½ × 2 + 1 kg = 1.8 kg; shown in kg because a creator used kg.
  const chicken = item(p, 'chicken');
  assert.equal(chicken.amount, '1.8 kg');
  assert.equal(chicken.parts.length, 1);
  close(chicken.parts[0].lo, 1800);
  assert.deepEqual(chicken.parts[0].sources, [0, 1]);
  assert.equal(chicken.sources[0].times, 2);
  assert.equal(chicken.sources[0].amount, '800g', 'half the recipe twice is the creator amount');
  assert.equal(chicken.sources[1].amount, '1 kg');

  // Cups and grams are never merged.
  const rice = item(p, 'rice');
  assert.equal(rice.amount, '1½ cups + 200 g');
  assert.deepEqual(rice.parts.map((x) => x.unit), ['cup', 'g']);

  // A range plus an exact amount: 2–3 + 4 cloves.
  assert.equal(item(p, 'garlic').amount, '6–7 cloves');

  // Words are kept, with how often the recipe is cooked.
  assert.equal(item(p, 'salt').amount, 'a pinch (cooking it 2 times)');
});

test('fractions, mixed numbers, unicode, exact metric units, approximations and kilograms', () => {
  const eps = recipe('eps', '2 servings', [
    ing('Butter', 'butter', '½ cup'),
    ing('Butter', 'butter', '1 1/2 cups'),
    ing('Sugar', 'sugar', '1½ tbsp'),
    ing('Sugar', 'sugar', '¾ tbsp'),
    ing('Milk', 'milk', '1.5dl'),
    ing('Milk', 'milk', '200 ml'),
    ing('Beef', 'beef', '2 lb (~907 g)'),
    ing('Beef', 'beef', '8 oz'),
    ing('Cream', 'heavy cream', 'about 1 cup'),
    ing('Cream', 'heavy cream', '1 cup'),
    ing('Pasta', 'pasta', '600g'),
    ing('Pasta', 'pasta', '500 g'),
    ing('Stock', 'chicken stock', '1,5 dl'),
    ing('Stock', 'chicken stock', '1 l'),
  ]);
  const p = purchaseList(plan('eps'), [eps], adults(2));
  assert.equal(p.recipes[0].factor, 1);
  assert.equal(item(p, 'butter').amount, '2 cups');
  assert.equal(item(p, 'sugar').amount, '2¼ tbsp');
  assert.equal(item(p, 'milk').amount, '3.5 dl');
  assert.equal(item(p, 'beef').amount, '2.5 lb');
  assert.equal(item(p, 'heavy cream').amount, 'about 2 cups');
  assert.equal(item(p, 'pasta').amount, '1.1 kg');
  assert.equal(item(p, 'chicken stock').amount, '1.15 l');
  close(item(p, 'chicken stock').parts[0].lo, 1150);
  // At ×1 every source keeps the creator's exact text.
  assert.deepEqual(item(p, 'butter').sources.map((s) => s.amount), ['½ cup', '1 1/2 cups']);
  assert.equal(p.flaggedCount, 0);
});

test('a recipe with serves null is flagged and shown as written, next to scaled amounts', () => {
  const gamma = recipe('gamma', null, [ing('Pork mince', 'pork', '500g'), ing('Chicken', 'chicken', '2 per person'), ing('Salt', 'salt', null)]);
  const p = purchaseList(plan('alpha', 'gamma'), [alpha, gamma], adults(2));
  const g = p.recipes.find((r) => r.id === 'gamma');
  assert.equal(g.flag, 'serves-unstated');
  assert.equal(g.factor, null);
  assert.equal(FLAGS[g.flag], 'servings not stated, shown as written');

  const pork = item(p, 'pork');
  assert.equal(pork.amount, '500g');
  assert.deepEqual(pork.flags, ['serves-unstated']);
  assert.deepEqual(pork.parts, [{ kind: 'text', unit: null, text: '500g', flag: 'serves-unstated', sources: [0] }]);

  const chicken = item(p, 'chicken');
  assert.equal(chicken.amount, '400 g + 2 per person');
  assert.deepEqual(chicken.flags, ['serves-unstated']);
  // An unstated amount stays "unstated", whatever the recipe serves.
  assert.deepEqual(item(p, 'salt').sources.map((s) => s.status), ['words', 'unstated']);
});

test('serves that counts items, or is not a plain number, is not treated as servings', () => {
  const nuggets = recipe('nuggets', 'about 12 nuggets', [ing('Chicken', 'chicken', '680 g')]);
  const rate = recipe('rate', '2 thighs per person', [ing('Thighs', 'chicken', '2 per person')]);
  const bowls = recipe('bowls', '10 bowls', [ing('Chicken', 'chicken', '1600g')]);
  const p = purchaseList(plan('nuggets', 'rate', 'bowls'), [nuggets, rate, bowls], adults(2));
  assert.deepEqual(p.recipes.map((r) => [r.id, r.flag, r.factor]), [['nuggets', 'serves-items', null], ['rate', 'serves-unclear', null], ['bowls', null, 0.2]]);
  const chicken = item(p, 'chicken');
  assert.equal(chicken.amount, '320 g + 680 g + 2 per person');
  assert.deepEqual(chicken.flags, ['serves-items', 'serves-unclear']);

  // The user's own answer for a recipe can be passed in; it is never guessed.
  const q = purchaseList(plan('nuggets'), [nuggets], adults(2), { servesOverride: { nuggets: 4, other: 2 } });
  assert.equal(q.recipes[0].factor, 0.5);
  assert.equal(item(q, 'chicken').amount, '340 g');
  for (const bad of [0, -1, 'x', null]) {
    assert.equal(purchaseList(plan('nuggets'), [nuggets], adults(2), { servesOverride: { nuggets: bad } }).recipes[0].flag, 'serves-items', String(bad));
  }
});

test('a factor that rounds back to the same text still adds the amount', () => {
  const cups = recipe('cups', '6', [
    ing('Milk', 'milk', '1 cup'),
    ing('Salt', 'salt', '1 tsp'),
    ing('Herbs', 'herb', 'a good amount'),
  ]);
  const people = { ...defaultProfile().people, adult: 7, child6to10: 1 };
  const profile = { ...defaultProfile(), people, portionSize: 'light' };
  const p = purchaseList(plan('cups'), [cups], profile);
  assert.equal(p.servings, 6.1);
  assert.equal(item(p, 'milk').sources[0].status, 'added');
  assert.equal(item(p, 'salt').sources[0].status, 'added');
  assert.equal(item(p, 'herb').sources[0].status, 'words');
  assert.equal(item(p, 'milk').parts[0].kind, 'total');
  assert.equal(item(p, 'salt').parts[0].kind, 'total');
});

test('a pack written "oz." stays one can when a plain can is on the same list', () => {
  const sized = recipe('sized', '4', [ing('Tomatoes', 'tomato', '1 15 oz. can')]);
  const plain = recipe('plain', '2', [ing('Tomatoes', 'tomato', '1 can')]);
  const p = purchaseList(plan('sized', 'plain'), [sized, plain], adults(6));
  assert.equal(p.servings, 6);
  assert.equal(item(p, 'tomato').amount, '3 cans + 1½ 15 oz. cans');
});

test('a pack weight in the scaled text stays the pack weight', () => {
  const tins = recipe('tins', '4', [
    ing('Chopped tomatoes', 'tomato', '2 (400g) cans'),
    ing('Chickpeas', 'chickpea', '2 cans (400g each)'),
    ing('Tuna', 'tuna', '2 x 400g (14 oz)'),
    ing('Coconut milk', 'coconut milk', '1 400g can'),
  ]);
  const p = purchaseList(plan('tins'), [tins], adults(2));
  const source = (key) => item(p, key).sources[0].amount;
  assert.equal(p.recipes[0].factor, 0.5);
  assert.equal(source('tomato'), '1 (400g) can');
  assert.equal(source('chickpea'), '1 can (400g each)');
  assert.equal(source('tuna'), '1 x 400g (14 oz)');
  assert.equal(source('coconut milk'), '½ 400g can');
  assert.equal(item(p, 'tomato').amount, '1 can');
  assert.equal(item(p, 'chickpea').amount, '1 can');
  assert.equal(item(p, 'tuna').parts[0].kind, 'text');
  assert.equal(item(p, 'coconut milk').parts[0].kind, 'text');
});

test('words, rates, unreadable numbers and amounts scaled but kept apart', () => {
  const delta = recipe('delta', '4', [
    ing('Parsley', 'parsley', 'a few sprigs'),
    ing('Queso', 'queso', '1/0 cup'),
    ing('Buns', 'burger bun', '1 per burger'),
    ing('Stock', 'chicken stock', '200g / 2dl'),
    ing('Tomatoes', 'tomato', '2 x 400g tins'),
    ing('Garlic', 'garlic', '½ a garlic head'),
  ]);
  const p = purchaseList(plan('delta'), [delta], adults(2));
  const status = (key) => item(p, key).sources[0].status;
  assert.equal(status('parsley'), 'words');
  assert.equal(status('queso'), 'unparsed');
  assert.equal(status('burger bun'), 'per-unit');
  assert.equal(status('chicken stock'), 'scaled');
  assert.equal(status('tomato'), 'scaled');
  assert.equal(status('garlic'), 'words');
  assert.equal(item(p, 'queso').amount, '1/0 cup');
  assert.equal(item(p, 'burger bun').amount, '1 per burger');
  assert.equal(item(p, 'chicken stock').amount, '100g / 1dl');
  assert.equal(item(p, 'chicken stock').flagged, false);
  assert.deepEqual(item(p, 'chicken stock').parts, [{ kind: 'text', unit: null, text: '100g / 1dl', flag: null, sources: [0] }]);
  assert.equal(item(p, 'tomato').amount, '1 x 400g tin');
  assert.equal(p.flaggedCount, 4);
});

test('an empty plan, unknown recipes and a missing profile', () => {
  for (const p of [purchaseList(emptyPlan(), [alpha], adults(2)), purchaseList(null, null, null), purchaseList(plan('ghost'), [alpha], adults(2))]) {
    assert.deepEqual(p.groups, []);
    assert.deepEqual(p.recipes, []);
    assert.deepEqual(p.leftOut, []);
    assert.equal(p.meals, 0);
    assert.equal(p.itemCount, 0);
    assert.equal(p.flaggedCount, 0);
  }
  // No profile: the household module's default (two adults).
  assert.equal(purchaseList(null, null, null).servings, 2);
  assert.equal(purchaseList(null, null, null).household, '2 adults');
});

test('a household of one toddler gets a twentieth of a recipe for four', () => {
  const p = purchaseList(plan('alpha'), [alpha], household({ toddler: 1 }));
  assert.equal(p.servings, 0.2);
  assert.equal(p.household, '1 toddler under 2');
  assert.equal(p.people, 1);
  close(p.recipes[0].factor, 0.05);
  assert.equal(item(p, 'chicken').amount, '40 g');
  assert.equal(item(p, 'coconut milk').amount, '0.05 can (buy 1)');
  assert.equal(item(p, 'garlic').amount, '0.1–0.15 clove');
  assert.equal(householdLine(p), 'For 1 toddler under 2 (0.2 servings per meal)');
});

test('a mixed household: 2 adults and a child aged 6-10 is 2.6 servings', () => {
  const p = purchaseList(plan('alpha'), [alpha], household({ adult: 2, child6to10: 1 }));
  assert.equal(p.servings, 2.6);
  assert.equal(p.people, 3);
  assert.equal(householdLine(p), 'For 2 adults, 1 child aged 6-10 (2.6 servings per meal)');
  assert.equal(item(p, 'chicken').amount, '520 g'); // 800 g × 2.6 / 4
  assert.equal(householdLine(purchaseList(null, null, adults(1))), 'For 1 adult (1 serving per meal)');
});

test('the pantry leaves keys out and says which', () => {
  const p = purchaseList(plan('alpha'), [alpha], adults(2), { pantry: DEFAULT_PANTRY });
  assert.deepEqual(p.leftOut, ['cooking oil', 'salt']);
  assert.equal(item(p, 'salt'), undefined);
  assert.equal(p.groups.some((g) => g.aisle === 'staples'), false);
  assert.equal(p.itemCount, 5);
  assert.equal(p.flaggedCount, 0);
  const typed = purchaseList(plan('alpha'), [alpha], adults(2), { pantry: ' Garlic , ONION' });
  assert.deepEqual(typed.leftOut, ['garlic', 'onion']);
});

test('the pantry takes the plural a person types for a singular key, and the other way round', async () => {
  const recipes = await Promise.all(['cheeseburger-roll-ups', 'ham-mozzarella-cottage-cheese-wrap', 'pesto-chicken-subs', 'sheet-pan-chicken-kebab-wraps']
    .map(async (id) => JSON.parse(await readFile(new URL(`../recipes/${id}.json`, import.meta.url), 'utf8'))));
  const week = plan(...recipes.map((r) => r.id));
  const p = purchaseList(week, recipes, adults(2), { pantry: 'Eggs, onions, tomatoes, pickle, olive oils' });
  assert.deepEqual(p.leftOut, ['egg', 'olive oil', 'onion', 'pickles', 'tomato']);
  for (const key of p.leftOut) assert.equal(item(p, key), undefined, key);
  assert.ok(item(p, 'red onion') && item(p, 'sun-dried tomato'), 'only the same thing, not everything that ends in it');
});

test('the pantry takes "sloppy joes" for the key sloppy joe', () => {
  const r = recipe('r', '2', [ing('Sloppy joe mix', 'sloppy joe', '1 packet'), ing('Garlic', 'garlic', '1 clove')]);
  const p = purchaseList(plan('r'), [r], adults(2), { pantry: 'sloppy joes' });
  assert.deepEqual(p.leftOut, ['sloppy joe']);
  assert.ok(item(p, 'garlic'));
});

test('the pantry uses the plural rule of search: mangoes, brioches, chilies, quiche', () => {
  const r = recipe('r', '2', [
    ing('Mango', 'mango', '1'), ing('Brioche buns', 'brioche', '2'), ing('Red chilies', 'chili', '2'),
    ing('Mini quiches', 'quiches', '4'), ing('Hoagie rolls', 'hoagie', '2'), ing('Garlic', 'garlic', '1 clove'),
  ]);
  const p = purchaseList(plan('r'), [r], adults(2), { pantry: 'mangoes, brioches, chilies, quiche, hoagies' });
  assert.deepEqual([...p.leftOut].sort(), ['brioche', 'chili', 'hoagie', 'mango', 'quiches']);
  assert.ok(item(p, 'garlic'));
});

test('purchaseListText: grouped by aisle, flags spelled out, ticked items and pantry left out', () => {
  const p = purchaseList(plan('alpha'), [alpha], adults(2), { pantry: DEFAULT_PANTRY });
  assert.equal(purchaseListText(p), [
    'Purchase list',
    'For 2 adults (2 servings per meal)',
    'Meals: Alpha',
    '',
    'Fruit and veg:',
    '- garlic: 1–1½ cloves',
    '- onion: ½ large',
    '',
    'Meat and fish:',
    '- chicken: 400 g (Chicken thighs)',
    '',
    'Pasta, rice and baking:',
    '- rice: ¾ cup (Basmati rice)',
    '',
    'Oils, sauces and tins:',
    '- coconut milk: ½ can (buy 1)',
    '',
    'Left out, you have these: cooking oil, salt',
  ].join('\n'));
  const ticked = purchaseListText(p, { checked: new Set(['chicken']), title: 'Shop' });
  assert.match(ticked, /^Shop\n/);
  assert.doesNotMatch(ticked, /Meat and fish|chicken/);

  const all = purchaseListText(purchaseList(plan({ recipe: 'alpha', day: 'mon' }, { recipe: 'alpha', day: 'tue' }), [alpha], adults(2)), { sources: true });
  assert.match(all, /Meals: Alpha \(×2\)/);
  assert.match(all, /- salt: a pinch \(cooking it 2 times\) \(check: given in words, shown as written\)/);
  assert.match(all, /- cooking oil: amount not given \(check: amount not given\)/);
  assert.match(all, /- chicken: 800 g\n {4}Chicken thighs: 800g \(cooking it 2 times\), Alpha/);
  assert.doesNotMatch(all, /Left out/);
});

test('planCostEstimate uses the budget’s recorded spend per meal', () => {
  const p = purchaseList(plan({ recipe: 'alpha', day: 'mon' }, { recipe: 'alpha', day: 'tue' }, 'alpha'), [alpha], household({ adult: 2, child6to10: 1 }));
  assert.equal(p.meals, 3);
  assert.deepEqual(planCostEstimate(p, { currency: 'SEK', perMealMinor: 4550 }), {
    currency: 'SEK', perMealMinor: 4550, meals: 3, totalMinor: 13650, perPersonMinor: 4550,
  });
  assert.equal(planCostEstimate(p, { currency: 'SEK', perMealMinor: null }), null);
  assert.equal(planCostEstimate(p, null), null);
  assert.equal(planCostEstimate(p, { perMealMinor: 1.5 }), null);
  assert.equal(planCostEstimate(purchaseList(emptyPlan(), [alpha], adults(2)), { perMealMinor: 100 }), null);
  assert.equal(planCostEstimate({ meals: 1, people: 0 }, { perMealMinor: 100 }).perPersonMinor, null);
});

test('real recipes: every amount is added, scaled apart or flagged, never garbled', async () => {
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  const recipes = [];
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.json'))) recipes.push(JSON.parse(await readFile(join(dir, f), 'utf8')));
  const known = new Set(['added', 'scaled', ...Object.keys(FLAGS)]);
  for (const profile of [defaultProfile(), household({ toddler: 1 }), household({ adult: 5, teen: 3 })]) {
    const p = purchaseList(plan(...recipes.map((r) => r.id)), recipes, profile, { pantry: DEFAULT_PANTRY });
    assert.equal(p.recipes.length, recipes.length);
    let added = 0;
    for (const it of items(p)) {
      assert.doesNotMatch(it.amount ?? '', /NaN|undefined|Infinity|null/, it.key);
      if (!it.flagged) assert.ok(it.amount, `${it.key} has an amount or a flag`);
      for (const part of it.parts) if (part.kind === 'total') assert.ok(part.lo > 0 && part.hi >= part.lo, it.key);
      for (const s of it.sources) {
        assert.ok(known.has(s.status), `${it.key}: ${s.status}`);
        if (s.status === 'added') added++;
      }
    }
    assert.ok(added >= 6, `only ${added} amounts added up`);
  }

  // Two recipes that state servings: the feta bake serves 4, the tandoori bowls make 10 bowls.
  const p = purchaseList(plan('feta-chicken-pasta-bake', 'tandoori-butter-chicken-bowls'), recipes, defaultProfile());
  assert.equal(item(p, 'chicken').amount, '620 g'); // 600 g × 2/4 + 1600 g × 2/10
  assert.equal(item(p, 'tomato').amount, '250 g');
  assert.deepEqual(item(p, 'tomato').flags, []); // the bowls' tinned tomatoes are a line of their own
  assert.deepEqual(item(p, 'tinned tomato').flags, ['unstated']);
  assert.equal(item(p, 'garlic').amount, '½ a garlic head');
  assert.deepEqual(item(p, 'garlic').flags, ['words', 'unstated']);
});

// #31: a total of 1005 g is 1.01 kg, not 1 kg (Number(1.005.toFixed(2)) is 1).
test('a metric total rounds on its written digits', () => {
  const p = purchaseList(plan('heavy'), [recipe('heavy', '2', [ing('Flour', 'flour', '1 kg'), ing('Flour', 'flour', '5 g')])], adults(2));
  assert.equal(item(p, 'flour').amount, '1.01 kg');
});

// #31: "of" after the unit names the ingredient, so "2 tbsp of oil" is 2 tbsp and adds up.
test('an amount with "of" after its unit is read and added up', () => {
  assert.deepEqual(parseMeasure('2 tbsp of oil'), parseMeasure('2 tbsp'));
  assert.equal(parseMeasure('3 cloves of garlic').unit, 'clove');
  assert.equal(parseMeasure('2 of the eggs'), null);
  const p = purchaseList(plan('oily'), [recipe('oily', '2', [ing('Oil', 'oil', '2 tbsp of oil'), ing('Oil', 'oil', '1 tbsp')])], adults(2));
  assert.equal(item(p, 'oil').amount, '3 tbsp');
  assert.deepEqual(item(p, 'oil').flags, []);
});

// Review of #47: words after "of" are read only when they are a plain ingredient name, so a second amount behind
// them is never dropped from the total.
test('an amount with a second amount, a pack size or nothing after "of" is not read', () => {
  for (const text of [
    '2 tbsp of oil + 1 tbsp for pan',
    '1 tsp of salt spoken / 1 tbsp in description',
    '1 cup of flour or 2 cups',
    '2 cans of 400g tomatoes',
    '2 tbsp of',
    '1 tbsp of oil for frying',
  ]) assert.equal(parseMeasure(text), null, text);
  assert.equal(unitKey('tbsp of @@@ 999'), null);
  assert.equal(parseMeasure('2 tbsp of the oil').unit, 'tbsp');
  const p = purchaseList(plan('oily'), [recipe('oily', '2', [ing('Oil', 'oil', '2 tbsp of oil + 1 tbsp for pan'), ing('Oil', 'oil', '1 tbsp')])], adults(2));
  assert.notEqual(item(p, 'oil').amount, '3 tbsp');
});

// #16: one lead-in reader (readLead in lib/scale.mjs) for scaleAmount and parseMeasure.
test('scaleAmount and parseMeasure read the same lead-in words', async () => {
  const { scaleAmount } = await import('../lib/scale.mjs');
  for (const [text, lo, unit] of [['max 2 tbsp', 2, 'tbsp'], ['min. 2 cups', 2, 'cup'], ['approx 2 cups', 2, 'cup'], ['at least 3 cloves', 3, 'clove']]) {
    assert.equal(scaleAmount(text, 2).reason, 'scaled', text);
    const m = parseMeasure(text);
    assert.ok(m, text);
    assert.equal(m.lo, lo, text);
    assert.equal(m.unit, unit, text);
    assert.equal(m.approx, true, text);
  }
  const p = purchaseList(plan('capped'), [recipe('capped', '2', [ing('Oil', 'oil', 'max 2 tbsp'), ing('Oil', 'oil', '1 tbsp')])], adults(2));
  assert.equal(item(p, 'oil').amount, 'about 3 tbsp');
});

// #31 guard: an amount whose scaled text rounds back to the same words ("1 cup" at ×1.0101) is still scaled
// and still part of the total.
test('an amount that rounds back to the same text is still added up', () => {
  const p = purchaseList(plan('a', 'b'), [recipe('a', '99', [ing('Rice', 'rice', '1 cup')]), recipe('b', '99', [ing('Rice', 'rice', '2 cups')])], adults(100));
  assert.equal(p.servings, 100);
  assert.equal(item(p, 'rice').amount, 'about 3 cups');
  assert.deepEqual(item(p, 'rice').flags, []);
  assert.deepEqual(item(p, 'rice').sources.map((s) => s.status), ['added', 'added']);
});

// Nit of #58: an article after "of" must still be followed by a name.
test('parseMeasure: "of" followed only by articles is not a plain measure', () => {
  for (const text of ['2 tbsp of the', '2 tbsp of a', '1 cup of the a']) assert.equal(parseMeasure(text), null, text);
  assert.equal(parseMeasure('2 tbsp of the oil').unit, 'tbsp');
  assert.equal(parseMeasure('1 cup of a good stock').unit, 'cup');
});

// #42: a number with two or more thousands commas is one number, as it is in lib/scale.mjs.
test('parseMeasure reads a number with several thousands commas', () => {
  assert.equal(parseMeasure('about 1,000,000g').lo, 1_000_000);
  assert.equal(parseMeasure('1,000,000 g').hi, 1_000_000);
  assert.equal(parseMeasure('1,000–1,500 g').hi, 1500);
});

// Office review of #79: "1,500.5" is one number in purchase amounts too; "1,5 dl" stays a decimal comma.
test('parseMeasure reads thousands commas with a decimal point as one number', () => {
  assert.equal(parseMeasure('1,500.5 g').lo, 1500.5);
  assert.equal(parseMeasure('1,500.5 g').unit, 'g');
  assert.equal(parseMeasure('1,5 dl').lo, 1.5);
});

const butter = (amountA, amountB) => [
  recipe('a', '2', [ing('Light butter', 'butter', amountA)], 'Recipe A'),
  recipe('b', '2', [ing('Extra butter', 'butter', amountB)], 'Recipe B'),
];

test('purchaseListText: the household list names each product that has an amount, then the ones without', () => {
  const pasta = recipe('pasta', '4', [ing('Chicken breasts', 'chicken', '600g')], 'Feta & Chicken Pasta Bake');
  const bowls = recipe('bowls', '4', [ing('Boneless chicken thighs, cut into cubes', 'chicken', '640g')], 'Tandoori Bowls');
  const text = purchaseListText(purchaseList(plan('pasta', 'bowls'), [pasta, bowls], adults(2)));
  assert.match(text, /^- chicken: 620 g\n {4}Chicken breasts: 300 g\n {4}Boneless chicken thighs, cut into cubes: 320 g$/m);

  const some = purchaseListText(purchaseList(plan('a', 'b'), butter('100g', null), adults(2)));
  assert.match(some, /^- butter: 100 g \(check: amount not given\)\n {4}Light butter: 100 g\n {4}amount not given: Extra butter$/m);
  const split = purchaseListText(purchaseList(plan('a'), [
    recipe('a', '2', [ing('Light butter', 'butter', '100g'), ing('Extra butter', 'butter', null), ing('Salted butter', 'butter', null)], 'Recipe A'),
  ], adults(2)));
  assert.match(split, /^ {4}amount not given: Extra butter; Salted butter$/m);
});

test('purchaseListText: one product, or none with an amount, is one line with the names behind it', () => {
  const same = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Light butter', 'butter', '50g')], 'Recipe A'),
    recipe('b', '2', [ing('Light butter', 'butter', '50g')], 'Recipe B'),
  ], adults(2)));
  assert.match(same, /^- butter: 100 g \(Light butter\)$/m);
  assert.doesNotMatch(same, /^ {4}/m);

  const none = purchaseListText(purchaseList(plan('a', 'b'), butter(null, null), adults(2)));
  assert.match(none, /^- butter: amount not given \(Light butter; Extra butter\) \(check: amount not given\)$/m);

  const plain = purchaseListText(purchaseList(plan('a'), [recipe('a', '2', [ing('Onions', 'onion', '2')], 'Recipe A')], adults(2)));
  assert.match(plain, /^- onion: 2$/m);
  const key = purchaseListText(purchaseList(plan('a'), [recipe('a', '2', [ing('Garlic', 'garlic', '2 cloves')], 'Recipe A')], adults(2)));
  assert.match(key, /^- garlic: 2 cloves$/m);
});

test('purchaseListText: items that add nothing to the key are one product, whatever their case, accents or plural', () => {
  const onions = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Onion', 'onion', '1')], 'Recipe A'),
    recipe('b', '2', [ing('Onions', 'onion', '2')], 'Recipe B'),
  ], adults(2)));
  assert.match(onions, /^- onion: 3$/m);
  assert.doesNotMatch(onions, /^ {4}/m);

  const cream = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Crème fraîche', 'creme fraiche', '100g')], 'Recipe A'),
    recipe('b', '2', [ing('Creme fraiche', 'creme fraiche', null)], 'Recipe B'),
  ], adults(2)));
  assert.match(cream, /^- creme fraiche: 100 g \(check: amount not given\)$/m);
  assert.doesNotMatch(cream, /^ {4}/m);

  const breasts = purchaseListText(purchaseList(plan('a', 'b', 'c'), [
    recipe('a', '2', [ing('Chicken breasts', 'chicken', '300g')], 'Recipe A'),
    recipe('b', '2', [ing('chicken breast', 'chicken', '200g')], 'Recipe B'),
    recipe('c', '2', [ing('Chicken thighs', 'chicken', '100g')], 'Recipe C'),
  ], adults(2)));
  assert.match(breasts, /^- chicken: 600 g\n {4}Chicken breasts: 500 g\n {4}Chicken thighs: 100 g$/m);
});

test('purchaseListText: with several products, the one scaled with the reader\'s number says so', () => {
  const p = purchaseList(plan('a', 'b'), [
    recipe('a', '4', [ing('Chicken breasts', 'chicken', '600g')], 'Pasta'),
    recipe('b', 'about 12 nuggets', [ing('Chicken thighs', 'chicken', '680g')], 'Nuggets'),
  ], adults(2), { servesOverride: { b: 4 } });
  assert.match(purchaseListText(p), /^- chicken: 640 g \(uses your number\)\n {4}Chicken breasts: 300 g\n {4}Chicken thighs: 340 g \(your number\)$/m);
});

test('purchaseListText: a product with some amounts not given says so on its own line', () => {
  const text = purchaseListText(purchaseList(plan('a', 'b', 'c'), [
    recipe('a', '2', [ing('Light butter', 'butter', '100g')], 'Recipe A'),
    recipe('b', '2', [ing('Light butter', 'butter', null)], 'Recipe B'),
    recipe('c', '2', [ing('Extra butter', 'butter', '50g')], 'Recipe C'),
  ], adults(2)));
  assert.match(text, /^- butter: 150 g \(check: amount not given\)\n {4}Light butter: 100 g \+ amount not given\n {4}Extra butter: 50 g$/m);
  const one = purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Light butter', 'butter', '100g')], 'Recipe A'),
    recipe('b', '2', [ing('Light butter', 'butter', null)], 'Recipe B'),
  ], adults(2));
  assert.equal(one.groups.flatMap((g) => g.items)[0].products[0].partly, true, 'also when it is the only product');
});

test('purchaseListText: a plural is one product by the same rule as search (leaves and leaf)', () => {
  const plain = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Bay leaf', 'bay leaf', '1')], 'Recipe A'),
    recipe('b', '2', [ing('Bay leaves', 'bay leaf', '2')], 'Recipe B'),
  ], adults(2)));
  assert.match(plain, /^- bay leaf: 3$/m);
  assert.doesNotMatch(plain, /^ {4}/m);

  const named = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Dried bay leaves', 'bay leaf', '2')], 'Recipe A'),
    recipe('b', '2', [ing('dried bay leaf', 'bay leaf', '1')], 'Recipe B'),
  ], adults(2)));
  assert.match(named, /^- bay leaf: 3 \(Dried bay leaves\)$/m);
  assert.doesNotMatch(named, /^ {4}/m);
});

test('purchaseListText: a plain item next to a named one is named too', () => {
  const none = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Butter', 'butter', null)], 'Recipe A'),
    recipe('b', '2', [ing('Light butter', 'butter', null)], 'Recipe B'),
  ], adults(2)));
  assert.match(none, /^- butter: amount not given \(Butter; Light butter\) \(check: amount not given\)$/m);
  const some = purchaseListText(purchaseList(plan('a', 'b'), [
    recipe('a', '2', [ing('Butter', 'butter', '50g')], 'Recipe A'),
    recipe('b', '2', [ing('Light butter', 'butter', '50g')], 'Recipe B'),
  ], adults(2)));
  assert.match(some, /^- butter: 100 g\n {4}Butter: 50 g\n {4}Light butter: 50 g$/m);
});

test('purchaseListText: a ticked key stays out, with its product lines', () => {
  const p = purchaseList(plan('a', 'b'), butter('100g', '50g'), adults(2));
  assert.match(purchaseListText(p), /^ {4}Light butter: 100 g\n {4}Extra butter: 50 g$/m);
  assert.doesNotMatch(purchaseListText(p, { checked: new Set(['butter']) }), /butter/i);
});

test('over every real recipe, no household line repeats its product inside its own amount', async () => {
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  const recipes = [];
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.json'))) recipes.push(JSON.parse(await readFile(join(dir, f), 'utf8')));
  const p = purchaseList(plan(...recipes.map((r) => r.id)), recipes, adults(2));
  const lines = purchaseListText(p).split('\n');
  let named = 0;
  for (const it of items(p)) {
    for (const prod of it.products) {
      if (!prod.product) continue;
      named += 1;
      const own = lines.filter((t) => t.includes(prod.product));
      assert.ok(own.length >= 1, `${it.key}: ${prod.product}`);
      for (const t of own) assert.ok(!t.includes(`${prod.product}: ${prod.product}`), t);
    }
  }
  assert.ok(named > 100, `only ${named} named products`);
});

// ---------- "buy N": whole things you cannot buy in parts ----------

test('a count or package that is not whole says how many to buy, after all meals are added up', () => {
  const a = recipe('a', '4', [ing('Beans', 'refried beans', '1 can'), ing('Eggs', 'egg', '3'), ing('Wraps', 'tortilla', '3 tortillas'), ing('Mince', 'mince', '2 lb')]);
  const p = purchaseList(plan('a'), [a], adults(2));
  assert.equal(item(p, 'refried beans').amount, '½ can (buy 1)');
  assert.equal(item(p, 'egg').amount, '1½ (buy 2)');
  assert.equal(item(p, 'tortilla').amount, '1½ tortillas (buy 2)');
  assert.equal(item(p, 'mince').amount, '1 lb', 'weights never get a hint');
  assert.equal(item(p, 'refried beans').parts[0].text, '½ can (buy 1)');
  assert.match(purchaseListText(p), /^- refried beans: ½ can \(buy 1\)/m);
});

test('buy N is rounded up from the exact total and the exact number stays', () => {
  const eggs = recipe('eggs', '10', [ing('Eggs', 'egg', '7'), ing('Jar', 'salsa', '1 jar'), ing('Cartons', 'milk', '1 carton'), ing('Bottle', 'oil', '1 bottle')]);
  const p = purchaseList(plan('eggs'), [eggs], adults(5));
  assert.equal(item(p, 'egg').amount, '3½ (buy 4)');
  assert.equal(item(p, 'salsa').amount, '½ jar (buy 1)');
  assert.equal(item(p, 'milk').amount, '½ carton (buy 1)');
  assert.equal(item(p, 'oil').amount, '½ bottle (buy 1)');
});

test('two halves make a whole: no hint, and no hint on grams, millilitres, pounds, cups or spoons', () => {
  const half = (id) => recipe(id, '4', [ing('Beans', 'refried beans', '1 can'), ing('Flour', 'flour', '200g'), ing('Milk', 'milk', '1 cup'), ing('Oil', 'olive oil', '1 tbsp'), ing('Stock', 'stock', '300 ml')]);
  const p = purchaseList(plan('one', 'two'), [half('one'), half('two')], adults(2));
  assert.equal(item(p, 'refried beans').amount, '1 can');
  const small = purchaseList(plan('one'), [half('one')], adults(1));
  for (const key of ['flour', 'milk', 'olive oil', 'stock']) assert.doesNotMatch(item(small, key).amount, /buy/, key);
  assert.equal(item(small, 'milk').amount, '¼ cup');
  assert.equal(item(small, 'refried beans').amount, '¼ can (buy 1)');
});

test('a whole total over several meals has no hint, a part left over has', () => {
  const a = recipe('a', '4', [ing('Beans', 'refried beans', '1 can')]);
  const p = purchaseList(plan({ recipe: 'a', day: 'mon' }, { recipe: 'a', day: 'tue' }, { recipe: 'a', day: 'wed' }), [a], adults(2));
  assert.equal(item(p, 'refried beans').amount, '1½ cans (buy 2)');
});

test('buy N goes by the number as shown: a total that reads whole has no hint, and N is never below what is shown', () => {
  // 1.01 can reads "1 can": "(buy 2)" beside it would contradict it. 1.99 cans reads "2 cans": no hint either.
  const just = recipe('just', '1', [ing('Beans', 'refried beans', '1.01 can'), ing('Tomatoes', 'tomato', '1.99 cans'), ing('Eggs', 'egg', '2.99')]);
  const p = purchaseList(plan('just'), [just], adults(1));
  assert.equal(item(p, 'refried beans').amount, '1 can');
  assert.equal(item(p, 'tomato').amount, '2 cans');
  assert.equal(item(p, 'egg').amount, '3');
  // Not close to whole: the hint stays, rounded up from what is shown.
  const part = recipe('part', '1', [ing('Beans', 'refried beans', '1.1 can'), ing('Eggs', 'egg', '2.5')]);
  const q = purchaseList(plan('part'), [part], adults(1));
  assert.equal(item(q, 'refried beans').amount, '1.1 cans (buy 2)');
  assert.equal(item(q, 'egg').amount, '2½ (buy 3)');
});

test('a household share of a heaped spoon or a level cup keeps eighths, as on the recipe page', () => {
  const r = recipe('spoons', '4', [ing('Cumin', 'cumin', '3/4 heaped tsp'), ing('Oats', 'oats', '3/4 level cup'), ing('Zinc', 'zinc', '11 milligrams')]);
  const p = purchaseList(plan('spoons'), [r], adults(2));
  const text = JSON.stringify(p); // the list and the pantry
  assert.match(text, /"⅜ heaped tsp/);
  assert.match(text, /"⅜ level cup/);
  assert.match(text, /"5\.5 milligrams/);
});
