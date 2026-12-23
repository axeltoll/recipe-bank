// lib/units.mjs: "2 tbsp" as a screen reader should say it, and the places that use it. The visible text never changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spokenUnits } from '../lib/units.mjs';
import { renderShoppingList, renderPurchaseList } from '../public/features/shopping-list.mjs';
import { shoppingListForPlan } from '../lib/plan.mjs';
import { purchaseList, purchaseListText } from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const ROOT = resolve(import.meta.dirname, '..');

test('every unit in the table has a spoken form, one or many', () => {
  for (const [text, said] of [
    ['2 tbsp', '2 tablespoons'], ['1 tbsp', '1 tablespoon'], ['½ tsp', '½ teaspoon'], ['1/2 tsp', '1/2 teaspoon'],
    ['1½ tbsp', '1½ tablespoons'], ['1 1/2 tbsp', '1 1/2 tablespoons'], ['about ¼ tsp', 'about ¼ teaspoon'],
    ['680g', '680 grams'], ['1 g', '1 gram'], ['1.2 kg', '1.2 kilograms'], ['1,000 g', '1,000 grams'], ['1,000.0 g', '1,000.0 grams'], ['1,250.5 g', '1,250.5 grams'], ['30ml', '30 millilitres'], ['1 l', '1 litre'],
    ['2 L', '2 litres'], ['16 oz', '16 ounces'], ['1 lb', '1 pound'], ['2 lbs', '2 pounds'], ['5 cm', '5 centimetres'],
    ['1 h 30 min', '1 hour 30 minutes'], ['3–4 min', '3–4 minutes'], ['2–3 oz per patty', '2–3 ounces per patty'],
    ['1/2–1 tbsp', '1/2–1 tablespoon'], ['3 tbsp (15g)', '3 tablespoons (15 grams)'], ['a 14-oz can', 'a 14-ounce can'],
    ['2 tbsp. Mix', '2 tablespoons. Mix'], ['2 tbsp. of oil', '2 tablespoons of oil'], ['Add 1 tsp. Then 2 g. Stir', 'Add 1 teaspoon. Then 2 grams. Stir'],
    ['100g/3.5oz', '100 grams/3.5 ounces'], ['400 g / 14 oz', '400 grams / 14 ounces'], ['1⅕ tsp', '1⅕ teaspoons'], ['⅚ tsp', '⅚ teaspoon'],
    ['2 extra-large tbsp', '2 extra-large tablespoons'], ['1 extra-large tsp', '1 extra-large teaspoon'], ['two extra-large tbsp', 'two extra-large tablespoons'],
    ['2 heaped tbsp', '2 heaped tablespoons'], ['1 heaped tbsp', '1 heaped tablespoon'], ['a tbsp', 'a tablespoon'], ['a few tbsp', 'a few tablespoons'],
  ]) assert.equal(spokenUnits(text), said, text);
});

test('text without one of these units stays as it is', () => {
  for (const text of ['', '2 cloves', '1 large', 'a good amount', '2 per person', 'min. heat', 'G', 'vitamin h', '3 eggs', '1 lemon', '2dl', '1 hour', '5 minced', 'amount not given', '2 L-shaped pieces', '2 l-shaped']) {
    assert.equal(spokenUnits(text), text, text);
  }
  assert.equal(spokenUnits(null), '');
});

test('no amount in the bank keeps an abbreviation from the table', async () => {
  for (const f of await readdir(join(ROOT, 'recipes'))) {
    const r = JSON.parse(await readFile(join(ROOT, 'recipes', f), 'utf8'));
    for (const c of r.components) {
      for (const i of c.ingredients) assert.doesNotMatch(spokenUnits(i.amount), /(?<!\p{L})(?:tbsp|tsp|kg|g|ml|oz|lbs?|cm)(?!\p{L})/iu, `${f}: ${i.amount}`);
    }
  }
});

test('a long hostile text is read in a moment: it runs on every step and amount that is drawn', () => {
  const start = performance.now();
  for (const part of ['tsp ', '2 tsp ', '1 ', 'a ', ' ', '1', '1,', '1-', '½', 'two ']) assert.equal(typeof spokenUnits(part.repeat(200_000 / part.length)), 'string');
  assert.ok(performance.now() - start < 3000, 'linear, not quadratic');
  assert.match(spokenUnits('2 tsp '.repeat(1000)), /^(?:2 teaspoons ){1000}$/);
});

const dish = { id: 'dish', title: 'Dish', serves: '4', components: [{ name: 'All', steps: [], ingredients: [
  { item: 'Oil', key: 'olive oil', amount: '2 tbsp', basis: 'spoken' }, { item: 'Egg', key: 'egg', amount: '4', basis: 'spoken' },
] }] };
const plan = { items: [{ recipe: 'dish', day: null }] };
/** What is drawn, and what is read out: the markup without its hidden half. */
const drawn = (html) => html.replace(/<span class="rbf-said">[^<]*<\/span>/g, '');
const read = (html) => html.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');

test('the shopping lists show "2 tbsp" and read "2 tablespoons", once', () => {
  const plain = renderShoppingList(shoppingListForPlan(plan, [dish]));
  assert.match(drawn(plain), />2 tbsp</);
  assert.doesNotMatch(drawn(plain), /tablespoon/);
  assert.match(read(plain), />2 tablespoons</);
  assert.doesNotMatch(read(plain), /tbsp/);
  const bought = purchaseList(plan, [dish], defaultProfile(), { pantry: [] });
  const html = renderPurchaseList(bought);
  assert.match(drawn(html), />2 tbsp → 1 tbsp</);
  assert.match(read(html), />1 tablespoon</);
  assert.doesNotMatch(read(html), /tbsp/);
  assert.match(html, /<span class="rbf-amt rbf-buy">2<\/span>/, 'nothing is added to an amount without a unit');
  assert.doesNotMatch(purchaseListText(bought, { sources: true }), /tablespoon/, 'the copied text is the visible text');
});

test('the recipe page and cook mode hide the abbreviation from a screen reader and give the words', async () => {
  for (const file of ['recipe.js', 'cook.js']) {
    const js = await readFile(join(ROOT, 'public', 'ui', file), 'utf8');
    assert.match(js, /<span aria-hidden="true"><span class="ing-amt-text">\$\{esc\((?:i\.)?amount \?\? 'amount not given'\)\}<\/span><\/span>\s*<span class="sr-only ing-amt-said">\$\{esc\(spokenUnits\((?:i\.)?amount \?\? 'amount not given'\)\)\}<\/span>/, file);
  }
});
