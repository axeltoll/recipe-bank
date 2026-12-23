// Scaled counts, packages, spoons and cups read as a cook measures them: to the nearest quarter, with "about".
// Weights and metric volumes stay exact, and so does every number the shopping list adds up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleAmount, quarters } from '../lib/scale.mjs';
import { purchaseList, purchaseListText } from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const each = (rows) => {
  for (const [amount, factor, want] of rows) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
};
const recipe = (id, serves, amounts) => ({
  id, title: id, serves,
  components: [{ name: 'Main', steps: [], ingredients: amounts.map(([key, amount]) => ({ item: key, key, amount, basis: 'spoken' })) }],
});
// Two adults and one child aged 6-10: 2.6 servings per meal.
const family = { ...defaultProfile(), people: { ...defaultProfile().people, adult: 2, child6to10: 1 } };
const listFor = (...recipes) => purchaseList({ items: recipes.map((r) => ({ recipe: r.id, day: null })) }, recipes, family);
const item = (p, key) => p.groups.flatMap((g) => g.items).find((it) => it.key === key);

test('scaled counts, packages, spoons and cups round to the nearest quarter and say about', () => {
  each([
    ['3 cloves', 0.65, 'about 2 cloves'],
    ['1 can', 0.65, 'about ¾ can'],
    ['2 cans', 0.65, 'about 1¼ cans'],
    ['3 tbsp', 0.65, 'about 2 tbsp'],
    ['1 large', 1.3, 'about 1¼ large'],
    ['7', 0.65, 'about 4½'],
    ['1/3 cup', 0.65, 'about 1/4 cup'],
    ['1.5 cups', 0.65, 'about 1 cup'],
    ['12,5 tsp', 0.65, 'about 8,25 tsp'],
    ['2 x 400g tins', 0.65, 'about 1¼ x 400g tins'],
    ['Juice of ½ lemon', 0.65, 'Juice of about ¼ lemon'],
  ]);
});

test('weights and metric volumes stay as they are', () => {
  each([
    ['800g', 0.65, '520g'],
    ['1.5dl', 0.65, '0.98dl'],
    ['2 lb', 0.65, '1.3 lb'],
    ['16 oz', 0.65, '10.4 oz'],
    ['3 decilitres', 0.65, '1.95 decilitres'],
    ['½ cup (about 110 g)', 0.65, 'about ¼ cup (about 71.5 g)'],
  ]);
});

test('a result that is exact in halves, thirds or quarters gets no about, nor do eighths under one cup or spoon', () => {
  each([
    // Three eighths is a quarter cup and two spoons. "About ½" would be a third too much.
    ['3/4 cup', 0.5, '3/8 cup'],
    ['1/8 cup', 3, '3/8 cup'],
    ['¾ tsp', 0.5, '⅜ tsp'],
    ['1/4 cup', 1.5, '3/8 cup'],
    ['1/2–3/4 cup', 0.5, '1/4–3/8 cup'],
    ['½ cup (about 120ml)', 0.75, '⅜ cup (about 90ml)'],
    // From one cup on, and for anything counted, a quarter is near enough, and nobody cuts ⅜ of a lemon.
    ['1½ cups', 0.75, 'about 1¼ cups'],
    ['juice of ½ lemon', 0.75, 'juice of about ½ lemon'],
    ['½ block', 0.75, 'about ½ block'],
    ['7', 0.125, 'about 1'],
    ['0.75 cup', 0.5, '0.375 cup'],
    ['0,25 tsp', 0.5, '0,125 tsp'],
    ['1 can', 0.5, '½ can'],
    ['1 can', 0.75, '¾ can'],
    ['1/3 cup', 2, '2/3 cup'],
    ['2 cups', 1 / 3, '⅔ cup'],
    ['3 cloves', 2, '6 cloves'],
    ['1.5 cups', 0.5, '0.75 cup'],
  ]);
});

test('well under a quarter the exact amount stays: a quarter would be far too much', () => {
  each([
    ['1/8 cup', 0.65, '0.08 cup'],
    ['1/8 cup', 0.5, '0.06 cup'],
    ['1/4 tsp', 0.5, '1/8 tsp'],
    ['¼ tsp', 0.65, '0.16 tsp'],
    ['1 can', 0.05, '0.05 can'],
    ['1 pinch', 0.01, '0.01 pinch'],
    ['0,3 tsp', 0.5, '0,15 tsp'],
    ['about ¼ tsp', 0.5, 'about ⅛ tsp'],
  ]);
  // Both ends of a range are treated alike, and a range from nothing still starts at nothing.
  assert.deepEqual(quarters(0.19, 0.9), { lo: 0.19, hi: 0.9, about: false });
  assert.deepEqual(quarters(0.2), { lo: 0.25, hi: 0.25, about: true }, 'near enough to a quarter');
  assert.deepEqual(quarters(0, 0.65), { lo: 0, hi: 0.75, about: true });
  assert.deepEqual(quarters(0.26), { lo: 0.25, hi: 0.25, about: true });
});

test('a range rounds both ends, with one about, and becomes one number when they meet', () => {
  each([
    ['2–3 cloves', 0.65, 'about 1¼–2 cloves'],
    ['1/2–1', 0.65, 'about 1/4–3/4'],
    ['10–12 cups', 0.65, 'about 6½–7¾ cups'],
    ['1–1¼ cups', 0.26, 'about ¼ cup'],
    ['2–4 cans', 0.5, '1–2 cans'],
  ]);
  // One end is exactly a third, the other is not: both go to quarters, so the range never runs down.
  assert.deepEqual(quarters(1 / 3, 0.36), { lo: 0.25, hi: 0.25, about: true });
});

test('a hedge the creator gave is not repeated', () => {
  each([
    ['about 1 cup', 0.65, 'about ¾ cup'],
    ['~3 cloves', 0.65, '~2 cloves'],
    ['roughly 1 can', 0.65, 'roughly ¾ can'],
    ['15g (about 1 tbsp)', 0.65, '9.75g (about ¾ tbsp)'],
    ['3 cloves or so', 0.65, '2 cloves or so'],
    // A limit is not a hedge.
    ['max 3 cloves', 0.65, 'max about 2 cloves'],
  ]);
});

test("the creator's unscaled words never change", () => {
  each([['1/8 cup', 1, '1/8 cup'], ['1.95 cloves', 1, '1.95 cloves'], ['a good amount', 0.65, 'a good amount'], ['2 per person', 0.65, '2 per person']]);
});

test('the household list adds exact values and rounds only what it shows', () => {
  const p = listFor(recipe('one', '4', [['garlic', '3 cloves'], ['beans', '1 can'], ['beef', '800g']]),
    recipe('two', '4', [['garlic', '3 cloves'], ['corn', '7'], ['chilli', 'about 3 cloves']]));
  // 1.95 + 1.95 = 3.9, shown as 4; two rounded amounts would say the same here, so look at the numbers too.
  assert.equal(item(p, 'garlic').amount, 'about 4 cloves');
  assert.ok(Math.abs(item(p, 'garlic').parts[0].lo - 3.9) < 1e-9);
  assert.equal(item(p, 'garlic').sources[0].amount, 'about 2 cloves');
  assert.equal(item(p, 'beans').amount, 'about ¾ can (buy 1)');
  assert.equal(item(p, 'corn').amount, 'about 4½ (buy 5)');
  assert.equal(item(p, 'chilli').amount, 'about 2 cloves');
  assert.equal(item(p, 'beef').amount, '520 g');
  assert.match(purchaseListText(p), /- garlic: about 4 cloves\n/);
  // Three times 1.1 is 3.3: rounding first would give 3.
  const thrice = ['a', 'b', 'c'].map((id) => recipe(id, '26', [['oil', '11 tbsp']]));
  assert.equal(item(listFor(...thrice), 'oil').amount, 'about 3¼ tbsp');
});

test('an amount far longer than any creator writes stays as it is, and costs no time', () => {
  const start = performance.now();
  for (const part of ['1 (', '1 ', '½', '1-', '1/2 ', '/ ', '1 large ']) {
    const text = part.repeat(100_000);
    const { amount, scaled, reason } = scaleAmount(text, 0.65);
    assert.ok(amount === text && !scaled && reason === 'words', part);
    assert.equal(item(listFor(recipe('r', '4', [['beans', text]])), 'beans').flagged, true, part);
  }
  assert.ok(performance.now() - start < 2000);
  assert.equal(scaleAmount(`2 cans, ${'drained '.repeat(20)}`, 2).scaled, true, 'a long note is still an amount');
  // The largest recipe a pack may hold, full of them, costs no time either.
  const many = Date.now();
  for (let i = 0; i < 1900; i += 1) scaleAmount('1 ('.repeat(80), 0.65);
  assert.ok(Date.now() - many < 1000);
  assert.equal(scaleAmount(`2 cans, ${'x'.repeat(193)}`, 2).reason, 'words', 'the limit is 200 characters');
});

test('buy N follows the number shown', () => {
  // An unscaled 1⅛ is shown as it is, so the second can is asked for.
  assert.equal(item(listFor(recipe('r', '2.6', [['beans', '1⅛ cans']])), 'beans').amount, '1⅛ cans (buy 2)');
  const can = (amount) => item(listFor(recipe('r', '4', [['beans', amount]])), 'beans').amount;
  assert.equal(can('0.7 can'), 'about ½ can (buy 1)');
  assert.equal(can('1.6 cans'), 'about 1 can');
  assert.equal(can('3 cans'), 'about 2 cans');
});

test('the household list keeps three eighths of a cup too', () => {
  const p = listFor(recipe('r', '5.2', [['milk', '3/4 cup'], ['lemon', '3/4']]));
  assert.equal(item(p, 'milk').amount, '⅜ cup');
  assert.equal(item(p, 'lemon').amount, 'about ½ (buy 1)');
});

test('a sum of amounts that were not scaled is not rounded', () => {
  const three = ['a', 'b', 'c'].map((id) => recipe(id, '2.6', [['oil', '0.4 cup']]));
  assert.equal(item(listFor(...three), 'oil').amount, '1.2 cups'); // rounded, it would say about 1¼
});

test('a volume, weight or length is exact on the shopping list too, as on the recipe page', () => {
  for (const [amount, want] of [
    ['12 fl oz', '7.8 fl oz'], ['12 fluid ounces', '7.8 fl oz'], ['500 mg', '325 mg'], ['750 mg', '488 mg'], ['7 cm', '4.55 cm'],
  ]) {
    assert.equal(item(listFor(recipe('r', '4', [['milk', amount]])), 'milk').amount, want, amount);
  }
  assert.equal(scaleAmount('12 fl oz', 0.65).amount, '7.8 fl oz');
  assert.equal(item(listFor(recipe('r', '4', [['fish', '1 400 g can']])), 'fish').amount.startsWith('about ¾'), true, 'a pack is still counted');
});

test('a scaled number keeps the thousands comma it was written with, also after a decimal', () => {
  each([
    ['1,500.5 cups', 2, '3,001 cups'],
    ['1,000.2 cups', 1.5, 'about 1,500.25 cups'],
    ['1,500 cups', 2, '3,000 cups'],
    ['1,5 dl', 2, '3 dl'],
  ]);
});
