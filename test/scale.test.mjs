import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  parseNumber, formatDecimal, formatFraction, scaleAmount, scaleIngredient, scaleRecipe, parseServes, factorFor, formatFactor, readLead,
  servingCount,
} from '../lib/scale.mjs';
import { amountHtml, renderScale } from '../public/features/scale.mjs';

test('parseNumber reads every way a number is written in a recipe', () => {
  assert.deepEqual(parseNumber('3'), { value: 3, style: 'int', comma: false });
  assert.deepEqual(parseNumber('1.5'), { value: 1.5, style: 'decimal', comma: false });
  assert.deepEqual(parseNumber('1,5'), { value: 1.5, style: 'decimal', comma: true });
  assert.deepEqual(parseNumber('1,000'), { value: 1000, style: 'int', comma: false });
  assert.deepEqual(parseNumber('1/2'), { value: 0.5, style: 'fraction', comma: false });
  assert.deepEqual(parseNumber('1 1/2'), { value: 1.5, style: 'fraction', comma: false });
  assert.deepEqual(parseNumber('½'), { value: 0.5, style: 'unicode', comma: false });
  assert.deepEqual(parseNumber('1½'), { value: 1.5, style: 'unicode', comma: false });
  assert.deepEqual(parseNumber('2 ¾'), { value: 2.75, style: 'unicode', comma: false });
  assert.equal(parseNumber('1/0'), null);
  assert.equal(parseNumber('abc'), null);
});

test('formatFraction and formatDecimal', () => {
  assert.equal(formatFraction(1.5), '1½');
  assert.equal(formatFraction(1.5, { ascii: true }), '1 1/2');
  assert.equal(formatFraction(0.25), '¼');
  assert.equal(formatFraction(0.75, { ascii: true }), '3/4');
  assert.equal(formatFraction(1 / 3), '⅓');
  assert.equal(formatFraction(7 / 3), '2⅓');
  assert.equal(formatFraction(0.875), '⅞');
  assert.equal(formatFraction(3 * (1 / 3)), '1');
  assert.equal(formatFraction(0.9999), '1');
  assert.equal(formatFraction(2), '2');
  assert.equal(formatFraction(2.4), '2.4'); // no close kitchen fraction
  assert.equal(formatFraction(0.01), '0.01');
  assert.equal(formatDecimal(266.666), '267');
  assert.equal(formatDecimal(21.666), '21.7');
  assert.equal(formatDecimal(2.25, { comma: true }), '2,25');
  assert.equal(formatDecimal(3.1), '3.1');
  assert.equal(formatDecimal(0.004), '0.004');
});

const scales = [
  // [creator's amount, factor, scaled]
  ['800g', 2, '1600g'],
  ['800g', 1 / 3, '267g'],
  ['15g', 1 / 3, '5g'],
  ['65g', 1 / 3, '21.7g'],
  ['1.5dl', 2, '3dl'],
  ['1.5dl', 1 / 3, '0.5dl'],
  ['1,5 dl', 1.5, '2,25 dl'],
  ['1,000 g', 2, '2,000 g'],
  ['2 tbsp', 0.5, '1 tbsp'],
  ['2 tbsp', 0.25, '½ tbsp'],
  ['2 tbsp', 1 / 3, '⅔ tbsp'],
  ['3 tbsp', 1 / 3, '1 tbsp'],
  ['3', 0.5, '1½'],
  ['7', 1 / 3, '2⅓'],
  ['1', 0.1, '0.1'],
  ['Juice of 1/2 lime', 2, 'Juice of 1 lime'],
  ['Juice of 1/2 lime', 4, 'Juice of 2 limes'],
  ['200g / 2dl', 2, '400g / 4dl'],
  ['about 1 cup', 2, 'about 2 cups'],
  ['approx. 200 g', 1.5, 'approx. 300 g'],
  ['approximately 2 cups', 0.5, 'approximately 1 cup'],
  ['~ 100 ml', 2, '~ 200 ml'],
  ['½ cup (about 110 g)', 2, '1 cup (about 220 g)'],
  ['½ cup (about 110 g)', 4, '2 cups (about 440 g)'],
  ['1½ cups', 0.5, '¾ cup'],
  ['1 ½ tsp', 2, '3 tsp'],
  ['1 1/2 cups', 2, '3 cups'],
  ['1 1/2 cups', 0.5, '3/4 cup'],
  ['½ tsp', 3, '1½ tsp'],
  ['1/2–1', 2, '1–2'],
  ['1/2–1', 0.5, '1/4–1/2'],
  ['½–1 tsp', 0.5, '¼–½ tsp'],
  ['2-3', 1.5, '3-4½'],
  ['2 to 3 cloves', 2, '4 to 6 cloves'],
  ['1 can', 2, '2 cans'],
  ['1 Can', 3, '3 Cans'],
  ['2 packets', 0.5, '1 packet'],
  ['1 large onion', 2, '2 large onions'],
  ['3 large eggs', 0.5, '1½ large eggs'],
  ['2 eggs', 0.5, '1 egg'],
  ['1 egg', 0.5, '½ egg'],
  ['1 medium', 2, '2 medium'],
  ['2 whole garlic bulbs', 2, '4 whole garlic bulbs'],
  ['2 lb (~907 g)', 2, '4 lb (~1814 g)'],
  ['2 tbsp (30 ml)', 0.5, '1 tbsp (15 ml)'],
  ['1 tsp spoken / 1 tbsp in description', 2, '2 tsp spoken / 2 tbsp in description'],
  ['20 g (for both)', 2, '40 g (for both)'],
  ['1 tsp each', 2, '2 tsp each'],
  ['2 x 400g tins', 2, '4 x 400g tins'],
  ['2 × 400 g', 3, '6 × 400 g'],
  ['500g 5% beef mince', 2, '1000g 5% beef mince'],
];

test('scales plain numbers and units, keeping the rest of the text', () => {
  for (const [input, factor, expected] of scales) {
    const r = scaleAmount(input, factor);
    assert.equal(r.amount, expected, `${input} × ${factor}`);
    assert.equal(r.scaled, true, input);
    assert.equal(r.reason, 'scaled', input);
    assert.equal(r.original, input);
  }
});

const kept = [
  ['a good amount', 'words'],
  ['A handful', 'words'],
  ['a couple', 'words'],
  ['some', 'words'],
  ['enough for 12 subs', 'words'],
  ['½ a garlic head', 'words'],
  ['5%', 'words'],
  ['1/0 cup', 'words'],
  ['2 per person', 'per-unit'],
  ['20 g per roll', 'per-unit'],
  ['2–3 oz per patty; 2 patties per burger', 'per-unit'],
  ['1 apiece', 'per-unit'],
  [null, 'unstated'],
  ['   ', 'unstated'],
];

test('a count next to a pack size scales only the count', () => {
  // The weight is the size of one pack, so halving the recipe does not halve the tin.
  assert.equal(scaleAmount('1 400g can', 0.5).amount, '½ 400g can');
  assert.equal(scaleAmount('1 400g can', 2).amount, '2 400g cans');
  assert.equal(scaleAmount('2 (400g) cans', 0.5).amount, '1 (400g) can');
  assert.equal(scaleAmount('1 (14 oz) can', 2).amount, '2 (14 oz) cans');
  assert.equal(scaleAmount('2 cans (400g each)', 0.5).amount, '1 can (400g each)');
  assert.equal(scaleAmount('2 x 400g (14 oz)', 0.5).amount, '1 x 400g (14 oz)');
  // A measure and its bracketed equivalent still both scale, and a slash pack stays whole.
  assert.equal(scaleAmount('2 x 400g/14oz', 0.5).amount, '1 x 400g/14oz');
  assert.equal(scaleAmount('½ cup (about 110 g)', 0.5).amount, '¼ cup (about 55 g)');
  assert.equal(scaleAmount('2 tbsp (30 ml)', 0.5).amount, '1 tbsp (15 ml)');
});

test('a bracket scales unless it is a pack size', () => {
  const rows = [
    ['3 eggs (about 150 g)', '6 eggs (about 300 g)'],
    ['4 chicken thighs (about 600 g)', '8 chicken thighs (about 1200 g)'],
    ['8 ounces (225 g)', '16 ounces (450 g)'],
    ['8 fl oz (240 ml)', '16 fl oz (480 ml)'],
    ['2 heaped tbsp (40 g)', '4 heaped tbsp (80 g)'],
    ['1 scant cup (about 100 g)', '2 scant cups (about 200 g)'],
    ['2 sticks (1 cup) butter', '4 sticks (2 cups) butter'],
    ['1 lemon (2 tbsp juice)', '2 lemons (4 tbsp juice)'],
    ['1 pint (568 ml)', '2 pint (1136 ml)'],
    ['2 x 400g tins (about 3 cups)', '4 x 400g tins (about 6 cups)'],
  ];
  for (const [input, expected] of rows) {
    assert.equal(scaleAmount(input, 2).amount, expected, input);
  }
  // Straight after the count, or after a container: the bracket is the pack size and stays.
  assert.equal(scaleAmount('2-3 (200g) fillets', 2).amount, '4-6 (200g) fillets');
  assert.equal(scaleAmount('2 cans (400g)', 2).amount, '4 cans (400g)');
  assert.equal(scaleAmount('1 jar (500 g)', 2).amount, '2 jars (500 g)');
});

test('a kept bracket does not take the plural of the container count', () => {
  // Cups and spoons scale (they are the whole amount). A clove inside the bracket stays as written.
  assert.equal(scaleAmount('2 jars (about 2 cloves)', 0.5).amount, '1 jar (about 2 cloves)');
  assert.equal(scaleAmount('1 jar (about 1 clove) salsa', 2).amount, '2 jars (about 1 clove) salsa');
});

test('every number in one pack bracket stays with the first', () => {
  assert.equal(scaleAmount('1 can (14 oz / 400 g)', 2).amount, '2 cans (14 oz / 400 g)');
  assert.equal(scaleAmount('2 (14 oz / 400 g) cans', 2).amount, '4 (14 oz / 400 g) cans');
  assert.equal(scaleAmount('1 pack (2 x 200g) halloumi', 2).amount, '2 packs (2 x 200g) halloumi');
  // Two numbers in a bracket that is not a pack still both scale.
  assert.equal(scaleAmount('2 tbsp (30 ml / 1 oz)', 2).amount, '4 tbsp (60 ml / 2 oz)');
});

test('a total, or a cup or spoon, scales even after a container', () => {
  const doubled = [
    ['2 cans (800g total)', '4 cans (1600g total)'],
    ['2 packs (16 oz total)', '4 packs (32 oz total)'],
    ['2 cans (800 g in total)', '4 cans (1600 g in total)'],
    ['2 cans (800g altogether)', '4 cans (1600g altogether)'],
    ['2 cans (800g combined)', '4 cans (1600g combined)'],
    ['2 cans (800g in all)', '4 cans (1600g in all)'],
    ['2 jars (about 2 cups)', '4 jars (about 4 cups)'],
    ['2 tins (about 3 cups)', '4 tins (about 6 cups)'],
    ['2 tubs (2 cups) ricotta', '4 tubs (4 cups) ricotta'],
    ['1 can (1½ cups)', '2 cans (3 cups)'],
    ['1 jar (about 1 cup) salsa', '2 jars (about 2 cups) salsa'],
    ['2 cans (1 tsp)', '4 cans (2 tsp)'],
    ['2 jars (1 tbsp)', '4 jars (2 tbsp)'],
  ];
  for (const [input, expected] of doubled) {
    assert.equal(scaleAmount(input, 2).amount, expected, input);
  }
  assert.equal(scaleAmount('2 jars (about 2 cups)', 0.5).amount, '1 jar (about 1 cup)');
  assert.equal(scaleAmount('1 can (1½ cups) coconut milk', 0.5).amount, '½ can (¾ cup) coconut milk');
  assert.equal(scaleAmount('1 bag (about 6 cups) spinach', 6.1 / 6).amount, 'about 1 bag (about 6 cups) spinach');
  // "each" is still one container, so the cup stays.
  assert.equal(scaleAmount('2 cans (1 cup each)', 2).amount, '4 cans (1 cup each)');
});

test('an adjective before a bracket still leaves the can size alone', () => {
  const rows = [
    ['1 large (28 oz) can', '2 large (28 oz) cans'],
    ['1 small (8 oz) can tomato sauce', '2 small (8 oz) cans tomato sauce'],
    ['1 big (400g) tin', '2 big (400g) tins'],
  ];
  for (const [input, expected] of rows) {
    assert.equal(scaleAmount(input, 2).amount, expected, input);
  }
  // A weight after an adjective is the ingredient itself when no container follows.
  assert.equal(scaleAmount('2 large (about 300g) potatoes', 2).amount, '4 large (about 600g) potatoes');
});

test('a pack size written "oz." stays the size of one can', () => {
  // The period is part of the unit, so the weight is not a second measure.
  assert.equal(scaleAmount('1 15 oz. can', 2).amount, '2 15 oz. cans');
  assert.equal(scaleAmount('1 15 oz. can', 0.5).amount, '½ 15 oz. can');
  const household = scaleAmount('1 15 oz. can', 6.1 / 6);
  assert.equal(household.amount, 'about 1 15 oz. can');
  assert.equal(household.scaled, true);
});

test('a bare pack size keeps its weight when the unit is spelled out', () => {
  const rows = [
    ['1 14-ounce can', '2 14-ounce cans'],
    ['1 14 ounce can', '2 14 ounce cans'],
    ['1 28-oz can', '2 28-oz cans'],
    ['1 250g tub', '2 250g tubs'],
    ['1 330ml bottle', '2 330ml bottles'],
    ['1 large 800g tin', '2 large 800g tins'],
  ];
  for (const [input, expected] of rows) {
    assert.equal(scaleAmount(input, 2).amount, expected, input);
  }
});

test('the count word agrees with the number as shown, after rounding', () => {
  assert.equal(scaleAmount('1½ cups', 0.67).amount, 'about 1 cup'); // 1.005 is shown as 1
  assert.equal(scaleAmount('2 cans', 0.505).amount, 'about 1 can');
  assert.equal(scaleAmount('1 cup', 1.01).amount, 'about 1 cup');
  assert.equal(scaleAmount('1 cup', 1.5).amount, '1½ cups');
  assert.equal(scaleAmount('2 cans', 0.5).amount, '1 can');
});

test('leaves words, rates and missing amounts exactly as they were', () => {
  for (const [input, reason] of kept) {
    const r = scaleAmount(input, 2);
    assert.equal(r.reason, reason, String(input));
    assert.equal(r.scaled, false, String(input));
    assert.equal(r.amount, reason === 'unstated' ? null : input, String(input));
  }
});

test('a number that rounds back to the same text was still scaled', () => {
  for (const amount of ['about 1 cup', 'about 1 tsp']) {
    const r = scaleAmount(amount, 6.1 / 6);
    assert.equal(r.amount, amount, amount);
    assert.equal(r.reason, 'scaled', amount);
    assert.equal(r.scaled, true, amount);
  }
  assert.equal(scaleAmount('a good amount', 6.1 / 6).reason, 'words');
});

test('factor 1 changes nothing; a bad factor throws', () => {
  assert.deepEqual(scaleAmount('800g', 1), { amount: '800g', original: '800g', scaled: false, reason: 'same' });
  for (const f of [0, -1, NaN, Infinity, '2', null]) assert.throws(() => scaleAmount('800g', f), RangeError, String(f));
});

test('scaleIngredient and scaleRecipe mark what changed', () => {
  const s = scaleIngredient({ item: 'Chicken', key: 'chicken', amount: '800g', basis: 'spoken' }, 1.5);
  assert.deepEqual(s, {
    item: 'Chicken', key: 'chicken', amount: '1200g', basis: 'spoken', scaled: true, originalAmount: '800g', scaleReason: 'scaled',
  });
  // An amount on an unstated ingredient is never shown, scaled or not.
  assert.equal(scaleIngredient({ item: 'Salt', key: 'salt', amount: '1 tsp', basis: 'unstated' }, 2).amount, null);

  const recipe = {
    id: 'r', title: 'R', serves: '4', nutrition: { per: 'serving', calories: 500 },
    components: [{ name: 'Main', steps: [{ text: 'Cook.', t: 3 }], ingredients: [
      { item: 'Chicken', key: 'chicken', amount: '800g', basis: 'spoken' },
      { item: 'Salt', key: 'salt', amount: 'a pinch', basis: 'spoken' },
      { item: 'Rice', key: 'rice', amount: '2 per person', basis: 'spoken' },
      { item: 'Oil', key: 'cooking oil', amount: null, basis: 'unstated' },
    ] }],
  };
  const out = scaleRecipe(recipe, 2);
  assert.deepEqual(out.scale, { factor: 2, scaled: 1, kept: 2, unstated: 1 });
  assert.deepEqual(out.components[0].ingredients.map((i) => i.amount), ['1600g', 'a pinch', '2 per person', null]);
  assert.deepEqual(out.components[0].steps, recipe.components[0].steps);
  assert.deepEqual(out.nutrition, recipe.nutrition);
  assert.equal(recipe.components[0].ingredients[0].amount, '800g', 'the input is not mutated');
  assert.deepEqual(scaleRecipe(recipe, 1).scale, { factor: 1, scaled: 0, kept: 0, unstated: 1 });
});

test('servingCount: a count of items is no serving count, whatever letters or × the item is written with', () => {
  for (const items of ['4 œufs', '4 łyżki', '1 × loaf', '4 large œufs']) assert.equal(servingCount(items), null, items);
  for (const servings of ['4', '4 servings', '4 × servings', '4 large portions']) assert.equal(servingCount(servings), 4, servings);
});

test('parseServes only trusts a single plain number', () => {
  assert.deepEqual(parseServes('4'), { count: 4, unit: null });
  assert.deepEqual(parseServes('10 bowls'), { count: 10, unit: 'bowls' });
  assert.deepEqual(parseServes('about 12 nuggets'), { count: 12, unit: 'nuggets' });
  assert.deepEqual(parseServes('2 wraps (the description lists 2 flatbreads)'), { count: 2, unit: 'wraps' });
  assert.deepEqual(parseServes('serves 4'), { count: 4, unit: null });
  assert.deepEqual(parseServes('4 œufs'), { count: 4, unit: 'œufs' }, 'a letter outside À-ÿ');
  assert.deepEqual(parseServes('1 × loaf'), { count: 1, unit: 'loaf' }, '× is not a letter');
  assert.equal(parseServes('2 thighs per person'), null);
  assert.equal(parseServes('Approximately 2 large sandwiches or 4 smaller sandwiches'), null);
  assert.equal(parseServes('12 bars in the description; 5 bars in the spoken tutorial (unresolved)'), null);
  assert.equal(parseServes('4-6'), null);
  assert.equal(parseServes('0'), null);
  assert.equal(parseServes('not stated'), null);
  assert.equal(parseServes(null), null);
});

test('factorFor and formatFactor', () => {
  assert.equal(factorFor({ serves: '4' }, 6), 1.5);
  assert.equal(factorFor({ serves: '10 bowls' }, 5), 0.5);
  assert.equal(factorFor({ serves: '2 thighs per person' }, 4), null);
  assert.equal(factorFor({ serves: '4' }, 0), null);
  assert.equal(factorFor({ serves: '4' }, 'x'), null);
  assert.equal(formatFactor(2), '×2');
  assert.equal(formatFactor(0.5), '×½');
  assert.equal(formatFactor(1.5), '×1½');
});

test('every real amount either scales or is kept word for word', async () => {
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  let scaledCount = 0;
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
    const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
    for (const factor of [0.5, 2, 3]) {
      const out = scaleRecipe(r, factor);
      out.components.forEach((c, ci) => c.ingredients.forEach((ing, ii) => {
        const before = r.components[ci].ingredients[ii];
        const where = `${f} ${before.item} "${before.amount}" × ${factor}`;
        if (ing.scaled) {
          assert.notEqual(ing.amount, before.amount, where);
          assert.match(ing.amount, /\d|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/, where);
          scaledCount++;
        } else {
          assert.equal(ing.amount, before.basis === 'unstated' ? null : before.amount, where);
        }
      }));
    }
  }
  assert.ok(scaledCount > 100, `only ${scaledCount} amounts scaled`);
});

test('a weight beside a cup in a pack bracket is still one pack', () => {
  assert.equal(scaleAmount('2 (8 oz / 1 cup) blocks', 2).amount, '4 (8 oz / 1 cup) blocks');
  assert.equal(scaleAmount('1 can (14 oz / 1¾ cups)', 2).amount, '2 cans (14 oz / 1¾ cups)');
  assert.equal(scaleAmount('1 jar (500 ml / 2 cups)', 3).amount, '3 jars (500 ml / 2 cups)');
  // A cup with no weight beside it is still the whole amount.
  assert.equal(scaleAmount('2 jars (about 2 cups)', 2).amount, '4 jars (about 4 cups)');
});

test('a bracket that counts the same containers again scales its count, not the size', () => {
  assert.equal(scaleAmount('2 tins (2 x 400 g)', 0.5).amount, '1 tin (1 x 400 g)');
  assert.equal(scaleAmount('2 tins (400g x 2)', 2).amount, '4 tins (400g x 4)');
  // A different count is what one container holds (also '1 pack (2 x 200g) halloumi', in the pack bracket test).
  assert.equal(scaleAmount('3 tins (2 x 400 g)', 2).amount, '6 tins (2 x 400 g)');
});

test('only a plain whole count is counted again inside a bracket', () => {
  for (const [amount, expected] of [
    ['1/2 pack (2 x 200g)', '1 pack (2 x 200g)'],
    ['1 1/2 packs (2 x 200g)', '3 packs (2 x 200g)'],
    ['1-2 packs (2 x 200g)', '2-4 packs (2 x 200g)'],
    ['1.2 packs (2 x 200g)', 'about 2.5 packs (2 x 200g)'],
  ]) assert.equal(scaleAmount(amount, 2).amount, expected, amount);
});

test('a cup in a bracket straight after the count, or in a contents note, is the size of one', () => {
  assert.equal(scaleAmount('2 (1 cup) jars', 2).amount, '4 (1 cup) jars');
  assert.equal(scaleAmount('1 pack (2 x 1 cup)', 2).amount, '2 packs (2 x 1 cup)');
  // After the container, a cup on its own is still the whole amount: '2 jars (about 2 cups)', checked above.
});

// #31: decimals round on the written digits, not on the binary value (1.005 is stored as 1.00499…).
test('formatDecimal rounds half up on the written digits', () => {
  assert.equal(formatDecimal(1.005), '1.01');
  assert.equal(formatDecimal(1.045), '1.05');
  assert.equal(formatDecimal(10.05), '10.1');
  assert.equal(formatDecimal(1.005, { comma: true }), '1,01');
  assert.equal(formatDecimal(1.004), '1');
  assert.equal(formatDecimal(0.004), '0.004');
});

// #16: the lead-in reader both modules share.
test('readLead splits hedges and "juice of" off the front', () => {
  assert.deepEqual(readLead('about 2 cups'), { lead: 'about ', rest: '2 cups', approx: true });
  assert.deepEqual(readLead('max. ~2 tbsp'), { lead: 'max. ~', rest: '2 tbsp', approx: true });
  assert.deepEqual(readLead('Juice of 1/2 lime'), { lead: 'Juice of ', rest: '1/2 lime', approx: false });
  assert.deepEqual(readLead('2 cups'), { lead: '', rest: '2 cups', approx: false });
  assert.deepEqual(readLead('a good amount'), { lead: '', rest: 'a good amount', approx: false });
});

// #17: the container word after an "x" pack size agrees with the count.
test('the count word after an x pack size agrees with the count', () => {
  for (const [text, factor, want] of [
    ['2 x 400g tins', 0.5, '1 x 400g tin'],
    ['1 x 400g tin', 2, '2 x 400g tins'],
    ['2 x 400 g tins', 0.5, '1 x 400 g tin'],
    ['2 x 14-ounce cans', 0.5, '1 x 14-ounce can'],
    ['2 x 400g/14oz tins', 0.5, '1 x 400g/14oz tin'],
    ['1 x 400g (14 oz) tin', 2, '2 x 400g (14 oz) tins'],
    ['2 x 400g tins (about 3 cups)', 0.5, '1 x 400g tin (about 1½ cups)'],
    // Not a size: the unit belongs to the measure, not to the count.
    ['2 x 1 cup', 2, '4 x 1 cup'],
    // Size first: already handled, must not change.
    ['400g x 2', 2, '400g x 4'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #31: the scaled recipe is a copy all the way down, so editing it leaves the input alone.
test('changing the result of scaleRecipe does not change the input recipe', () => {
  const recipe = {
    id: 'r', title: 'R', serves: '2', nutrition: { per: 'serving', calories: 500 }, tags: ['quick'],
    components: [{ name: 'Main', steps: [{ text: 'Cook.', t: 3 }], ingredients: [{ item: 'Rice', key: 'rice', amount: '1 cup', basis: 'spoken' }] }],
  };
  const out = scaleRecipe(recipe, 2);
  out.components[0].steps[0].text = 'Changed.';
  out.components[0].steps.push({ text: 'Extra.' });
  out.nutrition.calories = 1;
  out.tags.push('changed');
  assert.deepEqual(recipe.components[0].steps, [{ text: 'Cook.', t: 3 }]);
  assert.equal(recipe.nutrition.calories, 500);
  assert.deepEqual(recipe.tags, ['quick']);
  assert.equal(out.components[0].ingredients[0].amount, '2 cups');
});

// Review of #47: a number that is not finite keeps its own text.
test('formatDecimal keeps Infinity as Infinity', () => {
  assert.equal(formatDecimal(Infinity), 'Infinity');
});

// Nits of #56/#58: a dual-unit size before its count keeps both units ("400g/14oz x 2"), as it does after the count.
test('a dual-unit pack size before an x count stays; only the count scales', () => {
  for (const [text, factor, want] of [
    ['400g/14oz x 2', 2, '400g/14oz x 4'],
    ['400 g / 14 oz x 2', 2, '400 g / 14 oz x 4'],
    ['2 x 400g/14oz', 2, '4 x 400g/14oz'],
    ['400g/14oz', 2, '800g/28oz'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// A Unicode fraction on the size side of a contents note reads like its ASCII spelling.
test('a contents note with a Unicode fraction is read like the same note with an ASCII fraction', () => {
  for (const [text, want] of [
    ['1 pack (2 x 1/2 cup)', '2 packs (2 x 1/2 cup)'],
    ['1 pack (2 x ½ cup)', '2 packs (2 x ½ cup)'],
    ['1 pack (1/2 cup x 2)', '2 packs (1/2 cup x 2)'],
    ['1 pack (½ cup x 2)', '2 packs (½ cup x 2)'],
    ['2 tins (2 x 1/2 cup)', '4 tins (4 x 1/2 cup)'],
    ['2 tins (2 x ½ cup)', '4 tins (4 x ½ cup)'],
  ]) assert.equal(scaleAmount(text, 2).amount, want, text);
});

// Size words between an x pack's size and its container do not stop the container agreeing with the count.
test('the container after an x pack size agrees with the count through size adjectives', () => {
  for (const [text, factor, want] of [
    ['2 x 400g tins', 0.5, '1 x 400g tin'],
    ['2 x 400g large tins', 0.5, '1 x 400g large tin'],
    ['1 x 400g large tin', 2, '2 x 400g large tins'],
    ['2 x 1 cup', 0.5, '1 x 1 cup'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// The size word that decides servings or items is the one after the count, not an earlier one.
test('servingCount reads the size word after the count', () => {
  assert.equal(servingCount('Large pot makes 4 large servings'), 4);
  assert.equal(servingCount('Makes a big meal — 4 big burritos'), null);
  assert.equal(servingCount('4 generous servings (large pot)'), 4);
});

// #41: tub, bottle, carton and package are count words too.
test('tub, bottle, carton and package take a plural after the count, and lose it at one', () => {
  for (const [text, factor, want] of [
    ['1 250g tub', 2, '2 250g tubs'],
    ['2 250g tubs', 0.5, '1 250g tub'],
    ['1 330ml bottle', 2, '2 330ml bottles'],
    ['1 bottle (330ml)', 2, '2 bottles (330ml)'],
    ['1 1l carton', 2, '2 1l cartons'],
    ['2 cartons', 0.5, '1 carton'],
    ['1 500g package', 2, '2 500g packages'],
    ['1 package (16 oz)', 2, '2 packages (16 oz)'],
    ['2 packages (16 oz)', 0.5, '1 package (16 oz)'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42: a bracket that gives both the size of each one and the total scales the total and keeps the size.
test('a bracket with each and total keeps the size of each and scales the total', () => {
  for (const [text, factor, want] of [
    ['1 can (400g each, 800g total)', 2, '2 cans (400g each, 1600g total)'],
    ['2 cans (400g each, 800g total)', 0.5, '1 can (400g each, 400g total)'],
    ['2 cans (800g total, 400g each)', 0.5, '1 can (400g total, 400g each)'],
    ['2 cans (400g each; 800g in all)', 2, '4 cans (400g each; 1600g in all)'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42: both halves of a dual-unit pack size after a count are the size of one pack.
test('a dual-unit pack size after a count stays; only the count scales', () => {
  for (const [text, factor, want] of [
    ['1 400g/14oz can', 2, '2 400g/14oz cans'],
    ['1 400 g / 14 oz can', 2, '2 400 g / 14 oz cans'],
    ['2 400g/14oz cans', 0.5, '1 400g/14oz can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42: with no count, the weight is the amount (as "400g/14oz" is) and scales; the word after it does not agree
// with that weight, so "400g can" doubled is "800g can", not "800g cans".
test('a size with no count scales as a measure and leaves the container word as written', () => {
  for (const [text, factor, want] of [
    ['400g can', 2, '800g can'],
    ['400g tin', 2, '800g tin'],
    ['400g tins', 0.5, '200g tins'],
    ['14-ounce can', 2, '28-ounce can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42: "1⁄2 cup" (fraction slash) that rounds back to the same amount keeps the creator's text, so the row is not
// marked as changed.
test('an amount that rounds back to itself keeps the creator\'s own characters', () => {
  const r = scaleAmount('about 1\u20442 cup', 6.1 / 6);
  assert.equal(r.amount, 'about 1\u20442 cup');
  assert.equal(r.scaled, true);
  const ing = { item: 'Milk', key: 'milk', amount: 'about 1\u20442 cup', basis: 'on-screen' };
  assert.doesNotMatch(amountHtml(scaleIngredient(ing, 6.1 / 6), 6.1 / 6), /rbf-scaled/);
  const recipe = { id: 'p', title: 'P', serves: '6', components: [{ name: 'M', steps: [], ingredients: [ing] }] };
  assert.doesNotMatch(renderScale(recipe, 6.1 / 6), /rbf-scaled/);
});

// Office review of #61: agree() skips size words the same way leadingPack() does: several of them, with a period.
test('the count word agrees through several size words, as the container after an x pack size does', () => {
  for (const [text, factor, want] of [
    ['2 x 400g whole large tins', 0.5, '1 x 400g whole large tin'],
    ['2 x 400g whole large. tins', 0.5, '1 x 400g whole large. tin'],
    ['1 whole large onion', 2, '2 whole large onions'],
    ['2 large whole onions', 0.5, '1 large whole onion'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #61: a range in either half of a dual-unit size before an x count is still the size of one pack.
test('a dual-unit size with a range keeps its size before an x count; only the count scales', () => {
  for (const [text, factor, want] of [
    ['400-450g/14oz x 2', 2, '400-450g/14oz x 4'],
    ['400-450g x 2', 2, '400-450g x 4'],
    ['400g/14-15oz x 2', 2, '400g/14-15oz x 4'],
    ['1 400-450g/14oz can', 2, '2 400-450g/14oz cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #61: a weight with no count leaves the word after it as written, size words or not.
test('a weight with no count before size words and a count word leaves the word as written', () => {
  for (const [text, factor, want] of [
    ['100g large onion', 2, '200g large onion'],
    ['100g onion', 2, '200g onion'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #69: a comma or semicolon with no space after it still splits a bracket into parts. Only a comma
// with a digit on both sides belongs to a number ("1,000", "1,5").
test('a bracket splits at a comma or semicolon with no space, but not inside a number', () => {
  for (const [text, factor, want] of [
    ['1 can (400g each,800g total)', 2, '2 cans (400g each,1600g total)'],
    ['1 can (400g each;800g in all)', 2, '2 cans (400g each;1600g in all)'],
    ['1 can (1,000g each)', 2, '2 cans (1,000g each)'],
    ['2 cans (400g each,1,000g total)', 0.5, '1 can (400g each,500g total)'],
    ['2 cans (1,000g each, 2,000g total)', 0.5, '1 can (1,000g each, 1,000g total)'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #69: a hyphenated size in either half of a dual unit is still the size of one pack.
test('a dual-unit pack size with a hyphenated half stays; only the count scales', () => {
  for (const [text, factor, want] of [
    ['1 14-ounce/400g can', 2, '2 14-ounce/400g cans'],
    ['1 400g/14-ounce can', 2, '2 400g/14-ounce cans'],
    ['2 14-ounce/400g cans', 0.5, '1 14-ounce/400g can'],
    ['14-ounce/400g x 2', 2, '14-ounce/400g x 4'],
    ['400g/14-ounce x 2', 2, '400g/14-ounce x 4'],
    ['2 x 14-ounce/400g cans', 0.5, '1 x 14-ounce/400g can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #69: with an each and a total in the bracket before the container, the container agrees with the
// count.
test('the container after a bracket with each and total agrees with the count', () => {
  for (const [text, factor, want] of [
    ['2 (800g total, 400g each) cans', 0.5, '1 (400g total, 400g each) can'],
    ['2 (400g each, 800g total) cans', 0.5, '1 (400g each, 400g total) can'],
    ['1 (400g each, 800g total) can', 2, '2 (400g each, 1600g total) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42: a number with two or more thousands commas is one number, and the scaled number keeps the creator's grouping.
test('a number with thousands commas scales as one number and keeps its commas', () => {
  for (const [text, factor, want] of [
    ['about 1,000,000g', 2, 'about 2,000,000g'],
    ['1,000,000 g', 0.5, '500,000 g'],
    ['1,000 g', 2, '2,000 g'],
    ['1,000 g', 0.5, '500 g'],
    ['1,000–1,500 g', 2, '2,000–3,000 g'],
    ['1000 g', 2, '2000 g'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74: after a total in the bracket, only a container word straight after the bracket agrees with
// the count before it. An ingredient word there stays as written.
test('after a bracketed total, only a container word agrees with the count', () => {
  for (const [text, factor, want] of [
    ['1 bag (500g total) tortilla chips', 2, '2 bags (1000g total) tortilla chips'],
    ['2 bags (1000g total) tortilla chips', 0.5, '1 bag (500g total) tortilla chips'],
    ['2 (400g each, 800g total) cans', 0.5, '1 (400g each, 400g total) can'],
    ['1 (400g each, 800g total) can', 2, '2 (400g each, 1600g total) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74: a size is not a count, also when a bracketed total follows it.
test('a size before a bracketed total does not inflect the container', () => {
  for (const [text, factor, want] of [
    ['400g (400g total) can', 2, '800g (800g total) can'],
    ['800g (800g total) cans', 0.5, '400g (400g total) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74: a hyphenated size ("14-ounce") works like "14 ounce" and "14oz" in an "x" pack with its other
// unit in brackets, and in a bracket that counts the containers again.
test('a hyphenated size in an x pack keeps its bracketed other unit', () => {
  for (const [text, factor, want] of [
    ['2 x 14-ounce (400g) cans', 0.5, '1 x 14-ounce (400g) can'],
    ['2 x 14 ounce (400g) cans', 0.5, '1 x 14 ounce (400g) can'],
    ['2 x 14oz (400g) cans', 0.5, '1 x 14oz (400g) can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

test('a hyphenated size in a bracket that counts the containers again', () => {
  for (const [text, factor, want] of [
    ['2 tins (14-ounce x 2)', 0.5, '1 tin (14-ounce x 1)'],
    ['2 tins (14 ounce x 2)', 0.5, '1 tin (14 ounce x 1)'],
    ['2 tins (14oz x 2)', 0.5, '1 tin (14oz x 1)'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74, the same for a bracket with each: when a container comes before the bracket, the count is
// that container's, so only a container word straight after the bracket agrees with it. With no container before
// the bracket, the word after it is what is counted and still agrees.
test('after a bracket with each behind a container, only a container word agrees with the count', () => {
  for (const [text, factor, want] of [
    ['1 bag (500g each) tortilla chips', 2, '2 bags (500g each) tortilla chips'],
    ['2 bags (500g each) tortillas', 0.5, '1 bag (500g each) tortillas'],
    ['2 cans (400g each) tins', 0.5, '1 can (400g each) tin'],
    ['2 (50g) eggs', 0.5, '1 (50g) egg'],
    ['1 large (28 oz) can', 2, '2 large (28 oz) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #79: a scaled number that carries a fraction gets no thousands commas, so it reads back as one
// number ("1000½", not "1,000½").
test('a scaled number with a fraction gets no thousands commas and reads back', () => {
  for (const [text, factor, want] of [
    ['2,001 cups', 0.5, '1000½ cups'],
    ['2,001 cups', 0.25, '500¼ cups'],
    ['2,002 cups', 0.5, '1,001 cups'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
  assert.equal(parseNumber('1000½').value, 1000.5);
  assert.equal(scaleAmount(scaleAmount('2,001 cups', 0.5).amount, 2).amount, '2001 cups');
});

// Office review of #79: a decimal point after thousands commas belongs to the number ("1,500.5" is 1500.5). A decimal
// comma ("1,5 dl") is still a decimal comma.
test('a number with thousands commas and a decimal point is one number', () => {
  assert.deepEqual(parseNumber('1,500.5'), { value: 1500.5, style: 'decimal', comma: false });
  for (const [text, factor, want] of [
    ['1,500.5 g', 2, '3,001 g'],
    ['1,500.5 g', 0.5, '750 g'],
    ['about 1,000.25 ml', 3, 'about 3,001 ml'],
    ['1,5 dl', 2, '3 dl'],
    ['1,5 dl', 1.5, '2,25 dl'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office re-review of #74: the container after a total agrees with the count that opens the amount, never with a
// number scaled inside the bracket.
test('the container after a total agrees with the lead count, not with a clause inside the bracket', () => {
  for (const [text, factor, want] of [
    ['4 (2 cups, 800g total) cans', 0.5, '2 (1 cup, 400g total) cans'],
    ['3 (2 cups, 900g total) cans', 0.5, '1½ (1 cup, 450g total) cans'],
    ['2 (3 cups, 800g total) cans', 0.5, '1 (1½ cups, 400g total) can'],
    ['4 (2 cups; 800g total) cans', 0.5, '2 (1 cup; 400g total) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office re-review of #74: after a total or each bracket, a container agrees only when it ends the amount or "of"
// follows it, and size words may come before it. A container word that is part of the food stays as written.
test('after a total or each bracket, only a container that ends the amount or takes "of" agrees', () => {
  for (const [text, factor, want] of [
    ['1 bag (500g total) block chocolate', 2, '2 bags (1000g total) block chocolate'],
    ['1 pack (500g total) tin foil', 2, '2 packs (1000g total) tin foil'],
    ['1 bag (500g each) block chocolate', 2, '2 bags (500g each) block chocolate'],
    ['1 bag (500g each) tin foil', 2, '2 bags (500g each) tin foil'],
    ['2 (400g each, 800g total) large cans', 0.5, '1 (400g each, 400g total) large can'],
    ['2 cans (400g each) large tins', 0.5, '1 can (400g each) large tin'],
    ['2 (400g each, 800g total) cans of tomatoes', 0.5, '1 (400g each, 400g total) can of tomatoes'],
    ['2 cans (400g each) tins of tomatoes', 0.5, '1 can (400g each) tin of tomatoes'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// The amount also ends at a comma, semicolon or full stop after the container ("tins, drained").
test('a container after a bracket agrees when a comma or semicolon ends the amount', () => {
  for (const [text, factor, want] of [
    ['2 cans (400g each) tins, drained', 0.5, '1 can (400g each) tin, drained'],
    ['2 (400g each, 800g total) cans; drained', 0.5, '1 (400g each, 400g total) can; drained'],
    ['1 pack (500g total) tin foil, cut', 2, '2 packs (1000g total) tin foil, cut'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74 (third round): the words after a bracket with a total are decided once for the bracket, so a
// clause after the total that owns the `)` still lets the container agree with the count that opens the amount.
test('with the total first in the bracket, the container after it still agrees with the lead count', () => {
  for (const [text, factor, want] of [
    ['2 (800g total, 2 cups) cans', 0.5, '1 (400g total, 1 cup) can'],
    ['1 (800g total, 2 cups) can', 2, '2 (1600g total, 4 cups) cans'],
    ['2 (400g total, 14 oz) cans', 0.5, '1 (200g total, 7 oz) can'],
    ['2 (800g total, about 2 cups) cans', 0.5, '1 (400g total, about 1 cup) can'],
    ['1 bag (500g total, 2 cups) tortilla chips', 2, '2 bags (1000g total, 4 cups) tortilla chips'],
    ['2 (800g total, 5% fat) cans', 0.5, '1 (400g total, 5% fat) can'],
    ['4 (2 cups, 800g total) cans', 0.5, '2 (1 cup, 400g total) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74 (third round): a bracket straight after the count that counts the same containers again
// ("2 (400g x 2) cans") lets the container after it agree with the count.
test('the container after a recount bracket agrees with the count', () => {
  for (const [text, factor, want] of [
    ['2 (14-ounce x 2) tins', 0.5, '1 (14-ounce x 1) tin'],
    ['2 (400g x 2) cans', 0.5, '1 (400g x 1) can'],
    ['1 (400g x 1) can', 3, '3 (400g x 3) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #74 (third round): a full stop after the count word does not stop it agreeing.
test('a count word followed by a full stop still agrees', () => {
  for (const [text, factor, want] of [
    ['2 (400g total) cans.', 0.5, '1 (200g total) can.'],
    ['2 cans.', 0.5, '1 can.'],
    ['1 can.', 2, '2 cans.'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42, last notes: "each" in one part of a bracket keeps only that part. The other parts scale as they would without
// it: a total scales, and so does a measure beside a total, wherever the each part sits.
test('a measure in a bracket with each and a total scales; only the part with each stays', () => {
  for (const [text, factor, want] of [
    ['2 (2 cups, 400g each, 800g total) cans', 0.5, '1 (1 cup, 400g each, 400g total) can'],
    ['2 (400g each, 2 cups, 800g total) cans', 0.5, '1 (400g each, 1 cup, 400g total) can'],
    ['2 (400g each, 800g total, 2 cups) cans', 0.5, '1 (400g each, 400g total, 1 cup) can'],
    ['2 cans (2 cups; 400g each; 800g total)', 0.5, '1 can (1 cup; 400g each; 400g total)'],
    // With no total, the bracket straight after the count is still the size of each can, as "2 (2 cups, 400g) cans" is.
    ['2 (2 cups, 400g each) cans', 0.5, '1 (2 cups, 400g each) can'],
    ['2 (400g each, 2 cups) cans', 0.5, '1 (400g each, 2 cups) can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42, last notes: a bracket right after a size that scaled gives that size in another unit, so it scales with it, and
// the container word after it stays as written (a size is not a count). A pack size behind a count still stays, and so
// does its bracketed other unit.
test('a bracketed other unit of a scaled size scales with it; a pack size behind a count stays', () => {
  for (const [text, factor, want] of [
    ['1 lb (450g) can', 2, '2 lb (900g) can'],
    ['1 kg (2 lb) bag', 2, '2 kg (4 lb) bag'],
    ['400g (14 oz) can', 2, '800g (28 oz) can'],
    ['14-ounce (400g) can', 2, '28-ounce (800g) can'],
    ['2 lb (900g) cans', 0.5, '1 lb (450g) cans'],
    // "each" still makes it the size of one container: 1 kg of 500 g bags.
    ['1 kg (500g each) bags', 2, '2 kg (500g each) bags'],
    ['1 (400g) can', 2, '2 (400g) cans'],
    ['1 can (400g)', 2, '2 cans (400g)'],
    ['1 large (28 oz) can', 2, '2 large (28 oz) cans'],
    ['2 x 14-ounce (400g) cans', 2, '4 x 14-ounce (400g) cans'],
    ['2 x 400g (14 oz) cans', 0.5, '1 x 400g (14 oz) can'],
    ['1 400g (14 oz) can', 2, '2 400g (14 oz) cans'],
    ['2 14-ounce (400g) cans', 0.5, '1 14-ounce (400g) can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// #42, last notes: a container word that ends the amount after a total or each bracket agrees with the count, also
// when it could be a food ("block", "tin"). Kept on purpose: the text alone can't tell "1 pack (500g total) tin" (a tin)
// from a food called "tin", and a container word that ends the amount is far more often a container named again
// ("2 cans (400g each) tins"). A container word followed by more of the food ("tin foil", "block chocolate") stays.
test('a container word that ends the amount after a total agrees with the count, even if it could be a food', () => {
  for (const [text, factor, want] of [
    ['1 pack (500g total) tin', 2, '2 packs (1000g total) tins'],
    ['1 bag (500g total) block', 2, '2 bags (1000g total) blocks'],
    ['2 bags (1000g total) blocks', 0.5, '1 bag (500g total) block'],
    ['1 pack (500g total) tin foil', 2, '2 packs (1000g total) tin foil'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #82: a size behind a count is a pack size only when a container follows its bracket. Then the
// whole bracket stays with it, whatever its unit. With anything else after the bracket, the size and its bracket
// both scale, and a note in the bracket changes nothing.
test('a size and its bracket stay together: a pack only when a container follows the bracket', () => {
  for (const [text, factor, want] of [
    ['1 400g (14 oz) chicken', 2, '2 800g (28 oz) chicken'],
    ['2 14-ounce (400g) chicken breasts', 2, '4 28-ounce (800g) chicken breasts'],
    ['1 400g (14 oz) chopped tomatoes', 2, '2 800g (28 oz) chopped tomatoes'],
    ['1 250g (about 1 cup) spinach', 2, '2 500g (about 2 cups) spinach'],
    ['1 250g (about 1 cup)', 2, '2 500g (about 2 cups)'],
    ['1 200g (finely chopped) onion', 2, '2 400g (finely chopped) onion'],
    ['1 400g (14 oz) can', 2, '2 400g (14 oz) cans'],
    ['1 400g (about 2 cups) can', 2, '2 400g (about 2 cups) cans'],
    ['1 400g (14 oz) large can', 2, '2 400g (14 oz) large cans'],
    ['1 large 800g (28 oz) tin', 2, '2 large 800g (28 oz) tins'],
    ['1 400g (drained) can', 2, '2 400g (drained) cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office review of #82: "fl oz" is a size like "ounces", so its bracketed other unit scales with it and the container
// word after it stays as written.
test('a bracket after fl oz scales with it like a bracket after ounces', () => {
  for (const [text, factor, want] of [
    ['8 ounces (225 g) can', 2, '16 ounces (450 g) can'],
    ['8 fl oz (240 ml) can', 2, '16 fl oz (480 ml) can'],
    ['8 fl. oz (240 ml) can', 2, '16 fl. oz (480 ml) can'],
    ['8 fl oz (240 ml)', 2, '16 fl oz (480 ml)'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Office reviews of #82: one rule for every form of a pack size behind a count (single, spaced, hyphenated, after a
// size word, dual unit with or without spaces, "fl oz", "fluid oz", "fluid ounces", "fl oz" in a dual unit), with or
// without a size word between the size and its bracket, and the same forms in an "x" pack ("2 x <size> (…)") and
// before an "x" count ("<size> x 2"). With a container after the bracket, the pack size and its whole bracket stay,
// whatever the bracket holds, and the container agrees with the count. With no container after it (nothing, or a food
// word), the result is what it was before this rule for the same amount written without the size word and with "fl oz"
// or "fluid ounces" as "oz" or "ounces" (earlier, those two-word units and size words were read on some paths only),
// with those words put back.
test('every form of a pack size keeps its whole bracket when a container follows; otherwise as before', () => {
  for (const [text, factor, want] of [
    ['1 400g (14 oz) can', 2, '2 400g (14 oz) cans'],
    ['1 400g (14 oz)', 2, '2 800g (28 oz)'],
    ['1 400g (14 oz) chicken', 2, '2 800g (28 oz) chicken'],
    ['2 400g (14 oz) cans', 0.5, '1 400g (14 oz) can'],
    ['2 400g (14 oz)', 0.5, '1 200g (7 oz)'],
    ['2 400g (14 oz) chicken', 0.5, '1 200g (7 oz) chicken'],
    ['1 400g (about 2 cups) can', 2, '2 400g (about 2 cups) cans'],
    ['1 400g (about 2 cups)', 2, '2 800g (about 4 cups)'],
    ['1 400g (about 2 cups) chicken', 2, '2 800g (about 4 cups) chicken'],
    ['2 400g (about 2 cups) cans', 0.5, '1 400g (about 2 cups) can'],
    ['2 400g (about 2 cups)', 0.5, '1 200g (about 1 cup)'],
    ['2 400g (about 2 cups) chicken', 0.5, '1 200g (about 1 cup) chicken'],
    ['1 400g (2 tbsp) can', 2, '2 400g (2 tbsp) cans'],
    ['1 400g (2 tbsp)', 2, '2 800g (4 tbsp)'],
    ['1 400g (2 tbsp) chicken', 2, '2 800g (4 tbsp) chicken'],
    ['2 400g (2 tbsp) cans', 0.5, '1 400g (2 tbsp) can'],
    ['2 400g (2 tbsp)', 0.5, '1 200g (1 tbsp)'],
    ['2 400g (2 tbsp) chicken', 0.5, '1 200g (1 tbsp) chicken'],
    ['1 400g (drained) can', 2, '2 400g (drained) cans'],
    ['1 400g (drained)', 2, '2 800g (drained)'],
    ['1 400g (drained) chicken', 2, '2 800g (drained) chicken'],
    ['2 400g (drained) cans', 0.5, '1 400g (drained) can'],
    ['2 400g (drained)', 0.5, '1 200g (drained)'],
    ['2 400g (drained) chicken', 0.5, '1 200g (drained) chicken'],
    ['1 400g large (14 oz) can', 2, '2 400g large (14 oz) cans'],
    ['1 400g large (14 oz)', 2, '2 800g large (28 oz)'],
    ['1 400g large (14 oz) chicken', 2, '2 800g large (28 oz) chicken'],
    ['2 400g large (14 oz) cans', 0.5, '1 400g large (14 oz) can'],
    ['2 400g large (14 oz)', 0.5, '1 200g large (7 oz)'],
    ['2 400g large (14 oz) chicken', 0.5, '1 200g large (7 oz) chicken'],
    ['1 400g large (about 2 cups) can', 2, '2 400g large (about 2 cups) cans'],
    ['1 400g large (about 2 cups)', 2, '2 800g large (about 4 cups)'],
    ['1 400g large (about 2 cups) chicken', 2, '2 800g large (about 4 cups) chicken'],
    ['2 400g large (about 2 cups) cans', 0.5, '1 400g large (about 2 cups) can'],
    ['2 400g large (about 2 cups)', 0.5, '1 200g large (about 1 cup)'],
    ['2 400g large (about 2 cups) chicken', 0.5, '1 200g large (about 1 cup) chicken'],
    ['1 400g large (2 tbsp) can', 2, '2 400g large (2 tbsp) cans'],
    ['1 400g large (2 tbsp)', 2, '2 800g large (4 tbsp)'],
    ['1 400g large (2 tbsp) chicken', 2, '2 800g large (4 tbsp) chicken'],
    ['2 400g large (2 tbsp) cans', 0.5, '1 400g large (2 tbsp) can'],
    ['2 400g large (2 tbsp)', 0.5, '1 200g large (1 tbsp)'],
    ['2 400g large (2 tbsp) chicken', 0.5, '1 200g large (1 tbsp) chicken'],
    ['1 400g large (drained) can', 2, '2 400g large (drained) cans'],
    ['1 400g large (drained)', 2, '2 800g large (drained)'],
    ['1 400g large (drained) chicken', 2, '2 800g large (drained) chicken'],
    ['2 400g large (drained) cans', 0.5, '1 400g large (drained) can'],
    ['2 400g large (drained)', 0.5, '1 200g large (drained)'],
    ['2 400g large (drained) chicken', 0.5, '1 200g large (drained) chicken'],
    ['1 400 g (14 oz) can', 2, '2 400 g (14 oz) cans'],
    ['1 400 g (14 oz)', 2, '2 800 g (28 oz)'],
    ['1 400 g (14 oz) chicken', 2, '2 800 g (28 oz) chicken'],
    ['2 400 g (14 oz) cans', 0.5, '1 400 g (14 oz) can'],
    ['2 400 g (14 oz)', 0.5, '1 200 g (7 oz)'],
    ['2 400 g (14 oz) chicken', 0.5, '1 200 g (7 oz) chicken'],
    ['1 400 g (about 2 cups) can', 2, '2 400 g (about 2 cups) cans'],
    ['1 400 g (about 2 cups)', 2, '2 800 g (about 4 cups)'],
    ['1 400 g (about 2 cups) chicken', 2, '2 800 g (about 4 cups) chicken'],
    ['2 400 g (about 2 cups) cans', 0.5, '1 400 g (about 2 cups) can'],
    ['2 400 g (about 2 cups)', 0.5, '1 200 g (about 1 cup)'],
    ['2 400 g (about 2 cups) chicken', 0.5, '1 200 g (about 1 cup) chicken'],
    ['1 400 g (2 tbsp) can', 2, '2 400 g (2 tbsp) cans'],
    ['1 400 g (2 tbsp)', 2, '2 800 g (4 tbsp)'],
    ['1 400 g (2 tbsp) chicken', 2, '2 800 g (4 tbsp) chicken'],
    ['2 400 g (2 tbsp) cans', 0.5, '1 400 g (2 tbsp) can'],
    ['2 400 g (2 tbsp)', 0.5, '1 200 g (1 tbsp)'],
    ['2 400 g (2 tbsp) chicken', 0.5, '1 200 g (1 tbsp) chicken'],
    ['1 400 g (drained) can', 2, '2 400 g (drained) cans'],
    ['1 400 g (drained)', 2, '2 800 g (drained)'],
    ['1 400 g (drained) chicken', 2, '2 800 g (drained) chicken'],
    ['2 400 g (drained) cans', 0.5, '1 400 g (drained) can'],
    ['2 400 g (drained)', 0.5, '1 200 g (drained)'],
    ['2 400 g (drained) chicken', 0.5, '1 200 g (drained) chicken'],
    ['1 400 g large (14 oz) can', 2, '2 400 g large (14 oz) cans'],
    ['1 400 g large (14 oz)', 2, '2 800 g large (28 oz)'],
    ['1 400 g large (14 oz) chicken', 2, '2 800 g large (28 oz) chicken'],
    ['2 400 g large (14 oz) cans', 0.5, '1 400 g large (14 oz) can'],
    ['2 400 g large (14 oz)', 0.5, '1 200 g large (7 oz)'],
    ['2 400 g large (14 oz) chicken', 0.5, '1 200 g large (7 oz) chicken'],
    ['1 400 g large (about 2 cups) can', 2, '2 400 g large (about 2 cups) cans'],
    ['1 400 g large (about 2 cups)', 2, '2 800 g large (about 4 cups)'],
    ['1 400 g large (about 2 cups) chicken', 2, '2 800 g large (about 4 cups) chicken'],
    ['2 400 g large (about 2 cups) cans', 0.5, '1 400 g large (about 2 cups) can'],
    ['2 400 g large (about 2 cups)', 0.5, '1 200 g large (about 1 cup)'],
    ['2 400 g large (about 2 cups) chicken', 0.5, '1 200 g large (about 1 cup) chicken'],
    ['1 400 g large (2 tbsp) can', 2, '2 400 g large (2 tbsp) cans'],
    ['1 400 g large (2 tbsp)', 2, '2 800 g large (4 tbsp)'],
    ['1 400 g large (2 tbsp) chicken', 2, '2 800 g large (4 tbsp) chicken'],
    ['2 400 g large (2 tbsp) cans', 0.5, '1 400 g large (2 tbsp) can'],
    ['2 400 g large (2 tbsp)', 0.5, '1 200 g large (1 tbsp)'],
    ['2 400 g large (2 tbsp) chicken', 0.5, '1 200 g large (1 tbsp) chicken'],
    ['1 400 g large (drained) can', 2, '2 400 g large (drained) cans'],
    ['1 400 g large (drained)', 2, '2 800 g large (drained)'],
    ['1 400 g large (drained) chicken', 2, '2 800 g large (drained) chicken'],
    ['2 400 g large (drained) cans', 0.5, '1 400 g large (drained) can'],
    ['2 400 g large (drained)', 0.5, '1 200 g large (drained)'],
    ['2 400 g large (drained) chicken', 0.5, '1 200 g large (drained) chicken'],
    ['1 14-ounce (400g) can', 2, '2 14-ounce (400g) cans'],
    ['1 14-ounce (400g)', 2, '2 28-ounce (800g)'],
    ['1 14-ounce (400g) chicken', 2, '2 28-ounce (800g) chicken'],
    ['2 14-ounce (400g) cans', 0.5, '1 14-ounce (400g) can'],
    ['2 14-ounce (400g)', 0.5, '1 7-ounce (200g)'],
    ['2 14-ounce (400g) chicken', 0.5, '1 7-ounce (200g) chicken'],
    ['1 14-ounce (about 2 cups) can', 2, '2 14-ounce (about 2 cups) cans'],
    ['1 14-ounce (about 2 cups)', 2, '2 28-ounce (about 4 cups)'],
    ['1 14-ounce (about 2 cups) chicken', 2, '2 28-ounce (about 4 cups) chicken'],
    ['2 14-ounce (about 2 cups) cans', 0.5, '1 14-ounce (about 2 cups) can'],
    ['2 14-ounce (about 2 cups)', 0.5, '1 7-ounce (about 1 cup)'],
    ['2 14-ounce (about 2 cups) chicken', 0.5, '1 7-ounce (about 1 cup) chicken'],
    ['1 14-ounce (2 tbsp) can', 2, '2 14-ounce (2 tbsp) cans'],
    ['1 14-ounce (2 tbsp)', 2, '2 28-ounce (4 tbsp)'],
    ['1 14-ounce (2 tbsp) chicken', 2, '2 28-ounce (4 tbsp) chicken'],
    ['2 14-ounce (2 tbsp) cans', 0.5, '1 14-ounce (2 tbsp) can'],
    ['2 14-ounce (2 tbsp)', 0.5, '1 7-ounce (1 tbsp)'],
    ['2 14-ounce (2 tbsp) chicken', 0.5, '1 7-ounce (1 tbsp) chicken'],
    ['1 14-ounce (drained) can', 2, '2 14-ounce (drained) cans'],
    ['1 14-ounce (drained)', 2, '2 28-ounce (drained)'],
    ['1 14-ounce (drained) chicken', 2, '2 28-ounce (drained) chicken'],
    ['2 14-ounce (drained) cans', 0.5, '1 14-ounce (drained) can'],
    ['2 14-ounce (drained)', 0.5, '1 7-ounce (drained)'],
    ['2 14-ounce (drained) chicken', 0.5, '1 7-ounce (drained) chicken'],
    ['1 14-ounce large (400g) can', 2, '2 14-ounce large (400g) cans'],
    ['1 14-ounce large (400g)', 2, '2 28-ounce large (800g)'],
    ['1 14-ounce large (400g) chicken', 2, '2 28-ounce large (800g) chicken'],
    ['2 14-ounce large (400g) cans', 0.5, '1 14-ounce large (400g) can'],
    ['2 14-ounce large (400g)', 0.5, '1 7-ounce large (200g)'],
    ['2 14-ounce large (400g) chicken', 0.5, '1 7-ounce large (200g) chicken'],
    ['1 14-ounce large (about 2 cups) can', 2, '2 14-ounce large (about 2 cups) cans'],
    ['1 14-ounce large (about 2 cups)', 2, '2 28-ounce large (about 4 cups)'],
    ['1 14-ounce large (about 2 cups) chicken', 2, '2 28-ounce large (about 4 cups) chicken'],
    ['2 14-ounce large (about 2 cups) cans', 0.5, '1 14-ounce large (about 2 cups) can'],
    ['2 14-ounce large (about 2 cups)', 0.5, '1 7-ounce large (about 1 cup)'],
    ['2 14-ounce large (about 2 cups) chicken', 0.5, '1 7-ounce large (about 1 cup) chicken'],
    ['1 14-ounce large (2 tbsp) can', 2, '2 14-ounce large (2 tbsp) cans'],
    ['1 14-ounce large (2 tbsp)', 2, '2 28-ounce large (4 tbsp)'],
    ['1 14-ounce large (2 tbsp) chicken', 2, '2 28-ounce large (4 tbsp) chicken'],
    ['2 14-ounce large (2 tbsp) cans', 0.5, '1 14-ounce large (2 tbsp) can'],
    ['2 14-ounce large (2 tbsp)', 0.5, '1 7-ounce large (1 tbsp)'],
    ['2 14-ounce large (2 tbsp) chicken', 0.5, '1 7-ounce large (1 tbsp) chicken'],
    ['1 14-ounce large (drained) can', 2, '2 14-ounce large (drained) cans'],
    ['1 14-ounce large (drained)', 2, '2 28-ounce large (drained)'],
    ['1 14-ounce large (drained) chicken', 2, '2 28-ounce large (drained) chicken'],
    ['2 14-ounce large (drained) cans', 0.5, '1 14-ounce large (drained) can'],
    ['2 14-ounce large (drained)', 0.5, '1 7-ounce large (drained)'],
    ['2 14-ounce large (drained) chicken', 0.5, '1 7-ounce large (drained) chicken'],
    ['1 14 oz (400g) can', 2, '2 14 oz (400g) cans'],
    ['1 14 oz (400g)', 2, '2 28 oz (800g)'],
    ['1 14 oz (400g) chicken', 2, '2 28 oz (800g) chicken'],
    ['2 14 oz (400g) cans', 0.5, '1 14 oz (400g) can'],
    ['2 14 oz (400g)', 0.5, '1 7 oz (200g)'],
    ['2 14 oz (400g) chicken', 0.5, '1 7 oz (200g) chicken'],
    ['1 14 oz (about 2 cups) can', 2, '2 14 oz (about 2 cups) cans'],
    ['1 14 oz (about 2 cups)', 2, '2 28 oz (about 4 cups)'],
    ['1 14 oz (about 2 cups) chicken', 2, '2 28 oz (about 4 cups) chicken'],
    ['2 14 oz (about 2 cups) cans', 0.5, '1 14 oz (about 2 cups) can'],
    ['2 14 oz (about 2 cups)', 0.5, '1 7 oz (about 1 cup)'],
    ['2 14 oz (about 2 cups) chicken', 0.5, '1 7 oz (about 1 cup) chicken'],
    ['1 14 oz (2 tbsp) can', 2, '2 14 oz (2 tbsp) cans'],
    ['1 14 oz (2 tbsp)', 2, '2 28 oz (4 tbsp)'],
    ['1 14 oz (2 tbsp) chicken', 2, '2 28 oz (4 tbsp) chicken'],
    ['2 14 oz (2 tbsp) cans', 0.5, '1 14 oz (2 tbsp) can'],
    ['2 14 oz (2 tbsp)', 0.5, '1 7 oz (1 tbsp)'],
    ['2 14 oz (2 tbsp) chicken', 0.5, '1 7 oz (1 tbsp) chicken'],
    ['1 14 oz (drained) can', 2, '2 14 oz (drained) cans'],
    ['1 14 oz (drained)', 2, '2 28 oz (drained)'],
    ['1 14 oz (drained) chicken', 2, '2 28 oz (drained) chicken'],
    ['2 14 oz (drained) cans', 0.5, '1 14 oz (drained) can'],
    ['2 14 oz (drained)', 0.5, '1 7 oz (drained)'],
    ['2 14 oz (drained) chicken', 0.5, '1 7 oz (drained) chicken'],
    ['1 14 oz large (400g) can', 2, '2 14 oz large (400g) cans'],
    ['1 14 oz large (400g)', 2, '2 28 oz large (800g)'],
    ['1 14 oz large (400g) chicken', 2, '2 28 oz large (800g) chicken'],
    ['2 14 oz large (400g) cans', 0.5, '1 14 oz large (400g) can'],
    ['2 14 oz large (400g)', 0.5, '1 7 oz large (200g)'],
    ['2 14 oz large (400g) chicken', 0.5, '1 7 oz large (200g) chicken'],
    ['1 14 oz large (about 2 cups) can', 2, '2 14 oz large (about 2 cups) cans'],
    ['1 14 oz large (about 2 cups)', 2, '2 28 oz large (about 4 cups)'],
    ['1 14 oz large (about 2 cups) chicken', 2, '2 28 oz large (about 4 cups) chicken'],
    ['2 14 oz large (about 2 cups) cans', 0.5, '1 14 oz large (about 2 cups) can'],
    ['2 14 oz large (about 2 cups)', 0.5, '1 7 oz large (about 1 cup)'],
    ['2 14 oz large (about 2 cups) chicken', 0.5, '1 7 oz large (about 1 cup) chicken'],
    ['1 14 oz large (2 tbsp) can', 2, '2 14 oz large (2 tbsp) cans'],
    ['1 14 oz large (2 tbsp)', 2, '2 28 oz large (4 tbsp)'],
    ['1 14 oz large (2 tbsp) chicken', 2, '2 28 oz large (4 tbsp) chicken'],
    ['2 14 oz large (2 tbsp) cans', 0.5, '1 14 oz large (2 tbsp) can'],
    ['2 14 oz large (2 tbsp)', 0.5, '1 7 oz large (1 tbsp)'],
    ['2 14 oz large (2 tbsp) chicken', 0.5, '1 7 oz large (1 tbsp) chicken'],
    ['1 14 oz large (drained) can', 2, '2 14 oz large (drained) cans'],
    ['1 14 oz large (drained)', 2, '2 28 oz large (drained)'],
    ['1 14 oz large (drained) chicken', 2, '2 28 oz large (drained) chicken'],
    ['2 14 oz large (drained) cans', 0.5, '1 14 oz large (drained) can'],
    ['2 14 oz large (drained)', 0.5, '1 7 oz large (drained)'],
    ['2 14 oz large (drained) chicken', 0.5, '1 7 oz large (drained) chicken'],
    ['1 large 800g (28 oz) can', 2, '2 large 800g (28 oz) cans'],
    ['1 large 800g (28 oz)', 2, '2 large 1600g (56 oz)'],
    ['1 large 800g (28 oz) chicken', 2, '2 large 1600g (56 oz) chicken'],
    ['2 large 800g (28 oz) cans', 0.5, '1 large 800g (28 oz) can'],
    ['2 large 800g (28 oz)', 0.5, '1 large 400g (14 oz)'],
    ['2 large 800g (28 oz) chicken', 0.5, '1 large 400g (14 oz) chicken'],
    ['1 large 800g (about 2 cups) can', 2, '2 large 800g (about 2 cups) cans'],
    ['1 large 800g (about 2 cups)', 2, '2 large 1600g (about 4 cups)'],
    ['1 large 800g (about 2 cups) chicken', 2, '2 large 1600g (about 4 cups) chicken'],
    ['2 large 800g (about 2 cups) cans', 0.5, '1 large 800g (about 2 cups) can'],
    ['2 large 800g (about 2 cups)', 0.5, '1 large 400g (about 1 cup)'],
    ['2 large 800g (about 2 cups) chicken', 0.5, '1 large 400g (about 1 cup) chicken'],
    ['1 large 800g (2 tbsp) can', 2, '2 large 800g (2 tbsp) cans'],
    ['1 large 800g (2 tbsp)', 2, '2 large 1600g (4 tbsp)'],
    ['1 large 800g (2 tbsp) chicken', 2, '2 large 1600g (4 tbsp) chicken'],
    ['2 large 800g (2 tbsp) cans', 0.5, '1 large 800g (2 tbsp) can'],
    ['2 large 800g (2 tbsp)', 0.5, '1 large 400g (1 tbsp)'],
    ['2 large 800g (2 tbsp) chicken', 0.5, '1 large 400g (1 tbsp) chicken'],
    ['1 large 800g (drained) can', 2, '2 large 800g (drained) cans'],
    ['1 large 800g (drained)', 2, '2 large 1600g (drained)'],
    ['1 large 800g (drained) chicken', 2, '2 large 1600g (drained) chicken'],
    ['2 large 800g (drained) cans', 0.5, '1 large 800g (drained) can'],
    ['2 large 800g (drained)', 0.5, '1 large 400g (drained)'],
    ['2 large 800g (drained) chicken', 0.5, '1 large 400g (drained) chicken'],
    ['1 400g/14oz (400 g) can', 2, '2 400g/14oz (400 g) cans'],
    ['1 400g/14oz (400 g)', 2, '2 800g/28oz (800 g)'],
    ['1 400g/14oz (400 g) chicken', 2, '2 800g/28oz (800 g) chicken'],
    ['2 400g/14oz (400 g) cans', 0.5, '1 400g/14oz (400 g) can'],
    ['2 400g/14oz (400 g)', 0.5, '1 200g/7oz (200 g)'],
    ['2 400g/14oz (400 g) chicken', 0.5, '1 200g/7oz (200 g) chicken'],
    ['1 400g/14oz (about 2 cups) can', 2, '2 400g/14oz (about 2 cups) cans'],
    ['1 400g/14oz (about 2 cups)', 2, '2 800g/28oz (about 4 cups)'],
    ['1 400g/14oz (about 2 cups) chicken', 2, '2 800g/28oz (about 4 cups) chicken'],
    ['2 400g/14oz (about 2 cups) cans', 0.5, '1 400g/14oz (about 2 cups) can'],
    ['2 400g/14oz (about 2 cups)', 0.5, '1 200g/7oz (about 1 cup)'],
    ['2 400g/14oz (about 2 cups) chicken', 0.5, '1 200g/7oz (about 1 cup) chicken'],
    ['1 400g/14oz (2 tbsp) can', 2, '2 400g/14oz (2 tbsp) cans'],
    ['1 400g/14oz (2 tbsp)', 2, '2 800g/28oz (4 tbsp)'],
    ['1 400g/14oz (2 tbsp) chicken', 2, '2 800g/28oz (4 tbsp) chicken'],
    ['2 400g/14oz (2 tbsp) cans', 0.5, '1 400g/14oz (2 tbsp) can'],
    ['2 400g/14oz (2 tbsp)', 0.5, '1 200g/7oz (1 tbsp)'],
    ['2 400g/14oz (2 tbsp) chicken', 0.5, '1 200g/7oz (1 tbsp) chicken'],
    ['1 400g/14oz (drained) can', 2, '2 400g/14oz (drained) cans'],
    ['1 400g/14oz (drained)', 2, '2 800g/28oz (drained)'],
    ['1 400g/14oz (drained) chicken', 2, '2 800g/28oz (drained) chicken'],
    ['2 400g/14oz (drained) cans', 0.5, '1 400g/14oz (drained) can'],
    ['2 400g/14oz (drained)', 0.5, '1 200g/7oz (drained)'],
    ['2 400g/14oz (drained) chicken', 0.5, '1 200g/7oz (drained) chicken'],
    ['1 400g/14oz large (400 g) can', 2, '2 400g/14oz large (400 g) cans'],
    ['1 400g/14oz large (400 g)', 2, '2 800g/28oz large (800 g)'],
    ['1 400g/14oz large (400 g) chicken', 2, '2 800g/28oz large (800 g) chicken'],
    ['2 400g/14oz large (400 g) cans', 0.5, '1 400g/14oz large (400 g) can'],
    ['2 400g/14oz large (400 g)', 0.5, '1 200g/7oz large (200 g)'],
    ['2 400g/14oz large (400 g) chicken', 0.5, '1 200g/7oz large (200 g) chicken'],
    ['1 400g/14oz large (about 2 cups) can', 2, '2 400g/14oz large (about 2 cups) cans'],
    ['1 400g/14oz large (about 2 cups)', 2, '2 800g/28oz large (about 4 cups)'],
    ['1 400g/14oz large (about 2 cups) chicken', 2, '2 800g/28oz large (about 4 cups) chicken'],
    ['2 400g/14oz large (about 2 cups) cans', 0.5, '1 400g/14oz large (about 2 cups) can'],
    ['2 400g/14oz large (about 2 cups)', 0.5, '1 200g/7oz large (about 1 cup)'],
    ['2 400g/14oz large (about 2 cups) chicken', 0.5, '1 200g/7oz large (about 1 cup) chicken'],
    ['1 400g/14oz large (2 tbsp) can', 2, '2 400g/14oz large (2 tbsp) cans'],
    ['1 400g/14oz large (2 tbsp)', 2, '2 800g/28oz large (4 tbsp)'],
    ['1 400g/14oz large (2 tbsp) chicken', 2, '2 800g/28oz large (4 tbsp) chicken'],
    ['2 400g/14oz large (2 tbsp) cans', 0.5, '1 400g/14oz large (2 tbsp) can'],
    ['2 400g/14oz large (2 tbsp)', 0.5, '1 200g/7oz large (1 tbsp)'],
    ['2 400g/14oz large (2 tbsp) chicken', 0.5, '1 200g/7oz large (1 tbsp) chicken'],
    ['1 400g/14oz large (drained) can', 2, '2 400g/14oz large (drained) cans'],
    ['1 400g/14oz large (drained)', 2, '2 800g/28oz large (drained)'],
    ['1 400g/14oz large (drained) chicken', 2, '2 800g/28oz large (drained) chicken'],
    ['2 400g/14oz large (drained) cans', 0.5, '1 400g/14oz large (drained) can'],
    ['2 400g/14oz large (drained)', 0.5, '1 200g/7oz large (drained)'],
    ['2 400g/14oz large (drained) chicken', 0.5, '1 200g/7oz large (drained) chicken'],
    ['1 400 g / 14 oz (400 g) can', 2, '2 400 g / 14 oz (400 g) cans'],
    ['1 400 g / 14 oz (400 g)', 2, '2 800 g / 28 oz (800 g)'],
    ['1 400 g / 14 oz (400 g) chicken', 2, '2 800 g / 28 oz (800 g) chicken'],
    ['2 400 g / 14 oz (400 g) cans', 0.5, '1 400 g / 14 oz (400 g) can'],
    ['2 400 g / 14 oz (400 g)', 0.5, '1 200 g / 7 oz (200 g)'],
    ['2 400 g / 14 oz (400 g) chicken', 0.5, '1 200 g / 7 oz (200 g) chicken'],
    ['1 400 g / 14 oz (about 2 cups) can', 2, '2 400 g / 14 oz (about 2 cups) cans'],
    ['1 400 g / 14 oz (about 2 cups)', 2, '2 800 g / 28 oz (about 4 cups)'],
    ['1 400 g / 14 oz (about 2 cups) chicken', 2, '2 800 g / 28 oz (about 4 cups) chicken'],
    ['2 400 g / 14 oz (about 2 cups) cans', 0.5, '1 400 g / 14 oz (about 2 cups) can'],
    ['2 400 g / 14 oz (about 2 cups)', 0.5, '1 200 g / 7 oz (about 1 cup)'],
    ['2 400 g / 14 oz (about 2 cups) chicken', 0.5, '1 200 g / 7 oz (about 1 cup) chicken'],
    ['1 400 g / 14 oz (2 tbsp) can', 2, '2 400 g / 14 oz (2 tbsp) cans'],
    ['1 400 g / 14 oz (2 tbsp)', 2, '2 800 g / 28 oz (4 tbsp)'],
    ['1 400 g / 14 oz (2 tbsp) chicken', 2, '2 800 g / 28 oz (4 tbsp) chicken'],
    ['2 400 g / 14 oz (2 tbsp) cans', 0.5, '1 400 g / 14 oz (2 tbsp) can'],
    ['2 400 g / 14 oz (2 tbsp)', 0.5, '1 200 g / 7 oz (1 tbsp)'],
    ['2 400 g / 14 oz (2 tbsp) chicken', 0.5, '1 200 g / 7 oz (1 tbsp) chicken'],
    ['1 400 g / 14 oz (drained) can', 2, '2 400 g / 14 oz (drained) cans'],
    ['1 400 g / 14 oz (drained)', 2, '2 800 g / 28 oz (drained)'],
    ['1 400 g / 14 oz (drained) chicken', 2, '2 800 g / 28 oz (drained) chicken'],
    ['2 400 g / 14 oz (drained) cans', 0.5, '1 400 g / 14 oz (drained) can'],
    ['2 400 g / 14 oz (drained)', 0.5, '1 200 g / 7 oz (drained)'],
    ['2 400 g / 14 oz (drained) chicken', 0.5, '1 200 g / 7 oz (drained) chicken'],
    ['1 400 g / 14 oz large (400 g) can', 2, '2 400 g / 14 oz large (400 g) cans'],
    ['1 400 g / 14 oz large (400 g)', 2, '2 800 g / 28 oz large (800 g)'],
    ['1 400 g / 14 oz large (400 g) chicken', 2, '2 800 g / 28 oz large (800 g) chicken'],
    ['2 400 g / 14 oz large (400 g) cans', 0.5, '1 400 g / 14 oz large (400 g) can'],
    ['2 400 g / 14 oz large (400 g)', 0.5, '1 200 g / 7 oz large (200 g)'],
    ['2 400 g / 14 oz large (400 g) chicken', 0.5, '1 200 g / 7 oz large (200 g) chicken'],
    ['1 400 g / 14 oz large (about 2 cups) can', 2, '2 400 g / 14 oz large (about 2 cups) cans'],
    ['1 400 g / 14 oz large (about 2 cups)', 2, '2 800 g / 28 oz large (about 4 cups)'],
    ['1 400 g / 14 oz large (about 2 cups) chicken', 2, '2 800 g / 28 oz large (about 4 cups) chicken'],
    ['2 400 g / 14 oz large (about 2 cups) cans', 0.5, '1 400 g / 14 oz large (about 2 cups) can'],
    ['2 400 g / 14 oz large (about 2 cups)', 0.5, '1 200 g / 7 oz large (about 1 cup)'],
    ['2 400 g / 14 oz large (about 2 cups) chicken', 0.5, '1 200 g / 7 oz large (about 1 cup) chicken'],
    ['1 400 g / 14 oz large (2 tbsp) can', 2, '2 400 g / 14 oz large (2 tbsp) cans'],
    ['1 400 g / 14 oz large (2 tbsp)', 2, '2 800 g / 28 oz large (4 tbsp)'],
    ['1 400 g / 14 oz large (2 tbsp) chicken', 2, '2 800 g / 28 oz large (4 tbsp) chicken'],
    ['2 400 g / 14 oz large (2 tbsp) cans', 0.5, '1 400 g / 14 oz large (2 tbsp) can'],
    ['2 400 g / 14 oz large (2 tbsp)', 0.5, '1 200 g / 7 oz large (1 tbsp)'],
    ['2 400 g / 14 oz large (2 tbsp) chicken', 0.5, '1 200 g / 7 oz large (1 tbsp) chicken'],
    ['1 400 g / 14 oz large (drained) can', 2, '2 400 g / 14 oz large (drained) cans'],
    ['1 400 g / 14 oz large (drained)', 2, '2 800 g / 28 oz large (drained)'],
    ['1 400 g / 14 oz large (drained) chicken', 2, '2 800 g / 28 oz large (drained) chicken'],
    ['2 400 g / 14 oz large (drained) cans', 0.5, '1 400 g / 14 oz large (drained) can'],
    ['2 400 g / 14 oz large (drained)', 0.5, '1 200 g / 7 oz large (drained)'],
    ['2 400 g / 14 oz large (drained) chicken', 0.5, '1 200 g / 7 oz large (drained) chicken'],
    ['1 14-ounce/400g (14 oz) can', 2, '2 14-ounce/400g (14 oz) cans'],
    ['1 14-ounce/400g (14 oz)', 2, '2 28-ounce/800g (28 oz)'],
    ['1 14-ounce/400g (14 oz) chicken', 2, '2 28-ounce/800g (28 oz) chicken'],
    ['2 14-ounce/400g (14 oz) cans', 0.5, '1 14-ounce/400g (14 oz) can'],
    ['2 14-ounce/400g (14 oz)', 0.5, '1 7-ounce/200g (7 oz)'],
    ['2 14-ounce/400g (14 oz) chicken', 0.5, '1 7-ounce/200g (7 oz) chicken'],
    ['1 14-ounce/400g (about 2 cups) can', 2, '2 14-ounce/400g (about 2 cups) cans'],
    ['1 14-ounce/400g (about 2 cups)', 2, '2 28-ounce/800g (about 4 cups)'],
    ['1 14-ounce/400g (about 2 cups) chicken', 2, '2 28-ounce/800g (about 4 cups) chicken'],
    ['2 14-ounce/400g (about 2 cups) cans', 0.5, '1 14-ounce/400g (about 2 cups) can'],
    ['2 14-ounce/400g (about 2 cups)', 0.5, '1 7-ounce/200g (about 1 cup)'],
    ['2 14-ounce/400g (about 2 cups) chicken', 0.5, '1 7-ounce/200g (about 1 cup) chicken'],
    ['1 14-ounce/400g (2 tbsp) can', 2, '2 14-ounce/400g (2 tbsp) cans'],
    ['1 14-ounce/400g (2 tbsp)', 2, '2 28-ounce/800g (4 tbsp)'],
    ['1 14-ounce/400g (2 tbsp) chicken', 2, '2 28-ounce/800g (4 tbsp) chicken'],
    ['2 14-ounce/400g (2 tbsp) cans', 0.5, '1 14-ounce/400g (2 tbsp) can'],
    ['2 14-ounce/400g (2 tbsp)', 0.5, '1 7-ounce/200g (1 tbsp)'],
    ['2 14-ounce/400g (2 tbsp) chicken', 0.5, '1 7-ounce/200g (1 tbsp) chicken'],
    ['1 14-ounce/400g (drained) can', 2, '2 14-ounce/400g (drained) cans'],
    ['1 14-ounce/400g (drained)', 2, '2 28-ounce/800g (drained)'],
    ['1 14-ounce/400g (drained) chicken', 2, '2 28-ounce/800g (drained) chicken'],
    ['2 14-ounce/400g (drained) cans', 0.5, '1 14-ounce/400g (drained) can'],
    ['2 14-ounce/400g (drained)', 0.5, '1 7-ounce/200g (drained)'],
    ['2 14-ounce/400g (drained) chicken', 0.5, '1 7-ounce/200g (drained) chicken'],
    ['1 14-ounce/400g large (14 oz) can', 2, '2 14-ounce/400g large (14 oz) cans'],
    ['1 14-ounce/400g large (14 oz)', 2, '2 28-ounce/800g large (28 oz)'],
    ['1 14-ounce/400g large (14 oz) chicken', 2, '2 28-ounce/800g large (28 oz) chicken'],
    ['2 14-ounce/400g large (14 oz) cans', 0.5, '1 14-ounce/400g large (14 oz) can'],
    ['2 14-ounce/400g large (14 oz)', 0.5, '1 7-ounce/200g large (7 oz)'],
    ['2 14-ounce/400g large (14 oz) chicken', 0.5, '1 7-ounce/200g large (7 oz) chicken'],
    ['1 14-ounce/400g large (about 2 cups) can', 2, '2 14-ounce/400g large (about 2 cups) cans'],
    ['1 14-ounce/400g large (about 2 cups)', 2, '2 28-ounce/800g large (about 4 cups)'],
    ['1 14-ounce/400g large (about 2 cups) chicken', 2, '2 28-ounce/800g large (about 4 cups) chicken'],
    ['2 14-ounce/400g large (about 2 cups) cans', 0.5, '1 14-ounce/400g large (about 2 cups) can'],
    ['2 14-ounce/400g large (about 2 cups)', 0.5, '1 7-ounce/200g large (about 1 cup)'],
    ['2 14-ounce/400g large (about 2 cups) chicken', 0.5, '1 7-ounce/200g large (about 1 cup) chicken'],
    ['1 14-ounce/400g large (2 tbsp) can', 2, '2 14-ounce/400g large (2 tbsp) cans'],
    ['1 14-ounce/400g large (2 tbsp)', 2, '2 28-ounce/800g large (4 tbsp)'],
    ['1 14-ounce/400g large (2 tbsp) chicken', 2, '2 28-ounce/800g large (4 tbsp) chicken'],
    ['2 14-ounce/400g large (2 tbsp) cans', 0.5, '1 14-ounce/400g large (2 tbsp) can'],
    ['2 14-ounce/400g large (2 tbsp)', 0.5, '1 7-ounce/200g large (1 tbsp)'],
    ['2 14-ounce/400g large (2 tbsp) chicken', 0.5, '1 7-ounce/200g large (1 tbsp) chicken'],
    ['1 14-ounce/400g large (drained) can', 2, '2 14-ounce/400g large (drained) cans'],
    ['1 14-ounce/400g large (drained)', 2, '2 28-ounce/800g large (drained)'],
    ['1 14-ounce/400g large (drained) chicken', 2, '2 28-ounce/800g large (drained) chicken'],
    ['2 14-ounce/400g large (drained) cans', 0.5, '1 14-ounce/400g large (drained) can'],
    ['2 14-ounce/400g large (drained)', 0.5, '1 7-ounce/200g large (drained)'],
    ['2 14-ounce/400g large (drained) chicken', 0.5, '1 7-ounce/200g large (drained) chicken'],
    ['1 12 fl oz (355 ml) can', 2, '2 12 fl oz (355 ml) cans'],
    ['1 12 fl oz (355 ml)', 2, '2 24 fl oz (710 ml)'],
    ['1 12 fl oz (355 ml) chicken', 2, '2 24 fl oz (710 ml) chicken'],
    ['2 12 fl oz (355 ml) cans', 0.5, '1 12 fl oz (355 ml) can'],
    ['2 12 fl oz (355 ml)', 0.5, '1 6 fl oz (178 ml)'],
    ['2 12 fl oz (355 ml) chicken', 0.5, '1 6 fl oz (178 ml) chicken'],
    ['1 12 fl oz (about 2 cups) can', 2, '2 12 fl oz (about 2 cups) cans'],
    ['1 12 fl oz (about 2 cups)', 2, '2 24 fl oz (about 4 cups)'],
    ['1 12 fl oz (about 2 cups) chicken', 2, '2 24 fl oz (about 4 cups) chicken'],
    ['2 12 fl oz (about 2 cups) cans', 0.5, '1 12 fl oz (about 2 cups) can'],
    ['2 12 fl oz (about 2 cups)', 0.5, '1 6 fl oz (about 1 cup)'],
    ['2 12 fl oz (about 2 cups) chicken', 0.5, '1 6 fl oz (about 1 cup) chicken'],
    ['1 12 fl oz (2 tbsp) can', 2, '2 12 fl oz (2 tbsp) cans'],
    ['1 12 fl oz (2 tbsp)', 2, '2 24 fl oz (4 tbsp)'],
    ['1 12 fl oz (2 tbsp) chicken', 2, '2 24 fl oz (4 tbsp) chicken'],
    ['2 12 fl oz (2 tbsp) cans', 0.5, '1 12 fl oz (2 tbsp) can'],
    ['2 12 fl oz (2 tbsp)', 0.5, '1 6 fl oz (1 tbsp)'],
    ['2 12 fl oz (2 tbsp) chicken', 0.5, '1 6 fl oz (1 tbsp) chicken'],
    ['1 12 fl oz (drained) can', 2, '2 12 fl oz (drained) cans'],
    ['1 12 fl oz (drained)', 2, '2 24 fl oz (drained)'],
    ['1 12 fl oz (drained) chicken', 2, '2 24 fl oz (drained) chicken'],
    ['2 12 fl oz (drained) cans', 0.5, '1 12 fl oz (drained) can'],
    ['2 12 fl oz (drained)', 0.5, '1 6 fl oz (drained)'],
    ['2 12 fl oz (drained) chicken', 0.5, '1 6 fl oz (drained) chicken'],
    ['1 12 fl oz large (355 ml) can', 2, '2 12 fl oz large (355 ml) cans'],
    ['1 12 fl oz large (355 ml)', 2, '2 24 fl oz large (710 ml)'],
    ['1 12 fl oz large (355 ml) chicken', 2, '2 24 fl oz large (710 ml) chicken'],
    ['2 12 fl oz large (355 ml) cans', 0.5, '1 12 fl oz large (355 ml) can'],
    ['2 12 fl oz large (355 ml)', 0.5, '1 6 fl oz large (178 ml)'],
    ['2 12 fl oz large (355 ml) chicken', 0.5, '1 6 fl oz large (178 ml) chicken'],
    ['1 12 fl oz large (about 2 cups) can', 2, '2 12 fl oz large (about 2 cups) cans'],
    ['1 12 fl oz large (about 2 cups)', 2, '2 24 fl oz large (about 4 cups)'],
    ['1 12 fl oz large (about 2 cups) chicken', 2, '2 24 fl oz large (about 4 cups) chicken'],
    ['2 12 fl oz large (about 2 cups) cans', 0.5, '1 12 fl oz large (about 2 cups) can'],
    ['2 12 fl oz large (about 2 cups)', 0.5, '1 6 fl oz large (about 1 cup)'],
    ['2 12 fl oz large (about 2 cups) chicken', 0.5, '1 6 fl oz large (about 1 cup) chicken'],
    ['1 12 fl oz large (2 tbsp) can', 2, '2 12 fl oz large (2 tbsp) cans'],
    ['1 12 fl oz large (2 tbsp)', 2, '2 24 fl oz large (4 tbsp)'],
    ['1 12 fl oz large (2 tbsp) chicken', 2, '2 24 fl oz large (4 tbsp) chicken'],
    ['2 12 fl oz large (2 tbsp) cans', 0.5, '1 12 fl oz large (2 tbsp) can'],
    ['2 12 fl oz large (2 tbsp)', 0.5, '1 6 fl oz large (1 tbsp)'],
    ['2 12 fl oz large (2 tbsp) chicken', 0.5, '1 6 fl oz large (1 tbsp) chicken'],
    ['1 12 fl oz large (drained) can', 2, '2 12 fl oz large (drained) cans'],
    ['1 12 fl oz large (drained)', 2, '2 24 fl oz large (drained)'],
    ['1 12 fl oz large (drained) chicken', 2, '2 24 fl oz large (drained) chicken'],
    ['2 12 fl oz large (drained) cans', 0.5, '1 12 fl oz large (drained) can'],
    ['2 12 fl oz large (drained)', 0.5, '1 6 fl oz large (drained)'],
    ['2 12 fl oz large (drained) chicken', 0.5, '1 6 fl oz large (drained) chicken'],
    ['1 12 fl oz/355 ml (12 oz) can', 2, '2 12 fl oz/355 ml (12 oz) cans'],
    ['1 12 fl oz/355 ml (12 oz)', 2, '2 24 fl oz/710 ml (24 oz)'],
    ['1 12 fl oz/355 ml (12 oz) chicken', 2, '2 24 fl oz/710 ml (24 oz) chicken'],
    ['2 12 fl oz/355 ml (12 oz) cans', 0.5, '1 12 fl oz/355 ml (12 oz) can'],
    ['2 12 fl oz/355 ml (12 oz)', 0.5, '1 6 fl oz/178 ml (6 oz)'],
    ['2 12 fl oz/355 ml (12 oz) chicken', 0.5, '1 6 fl oz/178 ml (6 oz) chicken'],
    ['1 12 fl oz/355 ml (about 2 cups) can', 2, '2 12 fl oz/355 ml (about 2 cups) cans'],
    ['1 12 fl oz/355 ml (about 2 cups)', 2, '2 24 fl oz/710 ml (about 4 cups)'],
    ['1 12 fl oz/355 ml (about 2 cups) chicken', 2, '2 24 fl oz/710 ml (about 4 cups) chicken'],
    ['2 12 fl oz/355 ml (about 2 cups) cans', 0.5, '1 12 fl oz/355 ml (about 2 cups) can'],
    ['2 12 fl oz/355 ml (about 2 cups)', 0.5, '1 6 fl oz/178 ml (about 1 cup)'],
    ['2 12 fl oz/355 ml (about 2 cups) chicken', 0.5, '1 6 fl oz/178 ml (about 1 cup) chicken'],
    ['1 12 fl oz/355 ml (2 tbsp) can', 2, '2 12 fl oz/355 ml (2 tbsp) cans'],
    ['1 12 fl oz/355 ml (2 tbsp)', 2, '2 24 fl oz/710 ml (4 tbsp)'],
    ['1 12 fl oz/355 ml (2 tbsp) chicken', 2, '2 24 fl oz/710 ml (4 tbsp) chicken'],
    ['2 12 fl oz/355 ml (2 tbsp) cans', 0.5, '1 12 fl oz/355 ml (2 tbsp) can'],
    ['2 12 fl oz/355 ml (2 tbsp)', 0.5, '1 6 fl oz/178 ml (1 tbsp)'],
    ['2 12 fl oz/355 ml (2 tbsp) chicken', 0.5, '1 6 fl oz/178 ml (1 tbsp) chicken'],
    ['1 12 fl oz/355 ml (drained) can', 2, '2 12 fl oz/355 ml (drained) cans'],
    ['1 12 fl oz/355 ml (drained)', 2, '2 24 fl oz/710 ml (drained)'],
    ['1 12 fl oz/355 ml (drained) chicken', 2, '2 24 fl oz/710 ml (drained) chicken'],
    ['2 12 fl oz/355 ml (drained) cans', 0.5, '1 12 fl oz/355 ml (drained) can'],
    ['2 12 fl oz/355 ml (drained)', 0.5, '1 6 fl oz/178 ml (drained)'],
    ['2 12 fl oz/355 ml (drained) chicken', 0.5, '1 6 fl oz/178 ml (drained) chicken'],
    ['1 12 fl oz/355 ml large (12 oz) can', 2, '2 12 fl oz/355 ml large (12 oz) cans'],
    ['1 12 fl oz/355 ml large (12 oz)', 2, '2 24 fl oz/710 ml large (24 oz)'],
    ['1 12 fl oz/355 ml large (12 oz) chicken', 2, '2 24 fl oz/710 ml large (24 oz) chicken'],
    ['2 12 fl oz/355 ml large (12 oz) cans', 0.5, '1 12 fl oz/355 ml large (12 oz) can'],
    ['2 12 fl oz/355 ml large (12 oz)', 0.5, '1 6 fl oz/178 ml large (6 oz)'],
    ['2 12 fl oz/355 ml large (12 oz) chicken', 0.5, '1 6 fl oz/178 ml large (6 oz) chicken'],
    ['1 12 fl oz/355 ml large (about 2 cups) can', 2, '2 12 fl oz/355 ml large (about 2 cups) cans'],
    ['1 12 fl oz/355 ml large (about 2 cups)', 2, '2 24 fl oz/710 ml large (about 4 cups)'],
    ['1 12 fl oz/355 ml large (about 2 cups) chicken', 2, '2 24 fl oz/710 ml large (about 4 cups) chicken'],
    ['2 12 fl oz/355 ml large (about 2 cups) cans', 0.5, '1 12 fl oz/355 ml large (about 2 cups) can'],
    ['2 12 fl oz/355 ml large (about 2 cups)', 0.5, '1 6 fl oz/178 ml large (about 1 cup)'],
    ['2 12 fl oz/355 ml large (about 2 cups) chicken', 0.5, '1 6 fl oz/178 ml large (about 1 cup) chicken'],
    ['1 12 fl oz/355 ml large (2 tbsp) can', 2, '2 12 fl oz/355 ml large (2 tbsp) cans'],
    ['1 12 fl oz/355 ml large (2 tbsp)', 2, '2 24 fl oz/710 ml large (4 tbsp)'],
    ['1 12 fl oz/355 ml large (2 tbsp) chicken', 2, '2 24 fl oz/710 ml large (4 tbsp) chicken'],
    ['2 12 fl oz/355 ml large (2 tbsp) cans', 0.5, '1 12 fl oz/355 ml large (2 tbsp) can'],
    ['2 12 fl oz/355 ml large (2 tbsp)', 0.5, '1 6 fl oz/178 ml large (1 tbsp)'],
    ['2 12 fl oz/355 ml large (2 tbsp) chicken', 0.5, '1 6 fl oz/178 ml large (1 tbsp) chicken'],
    ['1 12 fl oz/355 ml large (drained) can', 2, '2 12 fl oz/355 ml large (drained) cans'],
    ['1 12 fl oz/355 ml large (drained)', 2, '2 24 fl oz/710 ml large (drained)'],
    ['1 12 fl oz/355 ml large (drained) chicken', 2, '2 24 fl oz/710 ml large (drained) chicken'],
    ['2 12 fl oz/355 ml large (drained) cans', 0.5, '1 12 fl oz/355 ml large (drained) can'],
    ['2 12 fl oz/355 ml large (drained)', 0.5, '1 6 fl oz/178 ml large (drained)'],
    ['2 12 fl oz/355 ml large (drained) chicken', 0.5, '1 6 fl oz/178 ml large (drained) chicken'],
    ['1 12 fluid oz (355 ml) can', 2, '2 12 fluid oz (355 ml) cans'],
    ['1 12 fluid oz (355 ml)', 2, '2 24 fluid oz (710 ml)'],
    ['1 12 fluid oz (355 ml) chicken', 2, '2 24 fluid oz (710 ml) chicken'],
    ['2 12 fluid oz (355 ml) cans', 0.5, '1 12 fluid oz (355 ml) can'],
    ['2 12 fluid oz (355 ml)', 0.5, '1 6 fluid oz (178 ml)'],
    ['2 12 fluid oz (355 ml) chicken', 0.5, '1 6 fluid oz (178 ml) chicken'],
    ['1 12 fluid oz (about 2 cups) can', 2, '2 12 fluid oz (about 2 cups) cans'],
    ['1 12 fluid oz (about 2 cups)', 2, '2 24 fluid oz (about 4 cups)'],
    ['1 12 fluid oz (about 2 cups) chicken', 2, '2 24 fluid oz (about 4 cups) chicken'],
    ['2 12 fluid oz (about 2 cups) cans', 0.5, '1 12 fluid oz (about 2 cups) can'],
    ['2 12 fluid oz (about 2 cups)', 0.5, '1 6 fluid oz (about 1 cup)'],
    ['2 12 fluid oz (about 2 cups) chicken', 0.5, '1 6 fluid oz (about 1 cup) chicken'],
    ['1 12 fluid oz (2 tbsp) can', 2, '2 12 fluid oz (2 tbsp) cans'],
    ['1 12 fluid oz (2 tbsp)', 2, '2 24 fluid oz (4 tbsp)'],
    ['1 12 fluid oz (2 tbsp) chicken', 2, '2 24 fluid oz (4 tbsp) chicken'],
    ['2 12 fluid oz (2 tbsp) cans', 0.5, '1 12 fluid oz (2 tbsp) can'],
    ['2 12 fluid oz (2 tbsp)', 0.5, '1 6 fluid oz (1 tbsp)'],
    ['2 12 fluid oz (2 tbsp) chicken', 0.5, '1 6 fluid oz (1 tbsp) chicken'],
    ['1 12 fluid oz (drained) can', 2, '2 12 fluid oz (drained) cans'],
    ['1 12 fluid oz (drained)', 2, '2 24 fluid oz (drained)'],
    ['1 12 fluid oz (drained) chicken', 2, '2 24 fluid oz (drained) chicken'],
    ['2 12 fluid oz (drained) cans', 0.5, '1 12 fluid oz (drained) can'],
    ['2 12 fluid oz (drained)', 0.5, '1 6 fluid oz (drained)'],
    ['2 12 fluid oz (drained) chicken', 0.5, '1 6 fluid oz (drained) chicken'],
    ['1 12 fluid oz large (355 ml) can', 2, '2 12 fluid oz large (355 ml) cans'],
    ['1 12 fluid oz large (355 ml)', 2, '2 24 fluid oz large (710 ml)'],
    ['1 12 fluid oz large (355 ml) chicken', 2, '2 24 fluid oz large (710 ml) chicken'],
    ['2 12 fluid oz large (355 ml) cans', 0.5, '1 12 fluid oz large (355 ml) can'],
    ['2 12 fluid oz large (355 ml)', 0.5, '1 6 fluid oz large (178 ml)'],
    ['2 12 fluid oz large (355 ml) chicken', 0.5, '1 6 fluid oz large (178 ml) chicken'],
    ['1 12 fluid oz large (about 2 cups) can', 2, '2 12 fluid oz large (about 2 cups) cans'],
    ['1 12 fluid oz large (about 2 cups)', 2, '2 24 fluid oz large (about 4 cups)'],
    ['1 12 fluid oz large (about 2 cups) chicken', 2, '2 24 fluid oz large (about 4 cups) chicken'],
    ['2 12 fluid oz large (about 2 cups) cans', 0.5, '1 12 fluid oz large (about 2 cups) can'],
    ['2 12 fluid oz large (about 2 cups)', 0.5, '1 6 fluid oz large (about 1 cup)'],
    ['2 12 fluid oz large (about 2 cups) chicken', 0.5, '1 6 fluid oz large (about 1 cup) chicken'],
    ['1 12 fluid oz large (2 tbsp) can', 2, '2 12 fluid oz large (2 tbsp) cans'],
    ['1 12 fluid oz large (2 tbsp)', 2, '2 24 fluid oz large (4 tbsp)'],
    ['1 12 fluid oz large (2 tbsp) chicken', 2, '2 24 fluid oz large (4 tbsp) chicken'],
    ['2 12 fluid oz large (2 tbsp) cans', 0.5, '1 12 fluid oz large (2 tbsp) can'],
    ['2 12 fluid oz large (2 tbsp)', 0.5, '1 6 fluid oz large (1 tbsp)'],
    ['2 12 fluid oz large (2 tbsp) chicken', 0.5, '1 6 fluid oz large (1 tbsp) chicken'],
    ['1 12 fluid oz large (drained) can', 2, '2 12 fluid oz large (drained) cans'],
    ['1 12 fluid oz large (drained)', 2, '2 24 fluid oz large (drained)'],
    ['1 12 fluid oz large (drained) chicken', 2, '2 24 fluid oz large (drained) chicken'],
    ['2 12 fluid oz large (drained) cans', 0.5, '1 12 fluid oz large (drained) can'],
    ['2 12 fluid oz large (drained)', 0.5, '1 6 fluid oz large (drained)'],
    ['2 12 fluid oz large (drained) chicken', 0.5, '1 6 fluid oz large (drained) chicken'],
    ['1 8 fluid ounces (225 g) can', 2, '2 8 fluid ounces (225 g) cans'],
    ['1 8 fluid ounces (225 g)', 2, '2 16 fluid ounces (450 g)'],
    ['1 8 fluid ounces (225 g) chicken', 2, '2 16 fluid ounces (450 g) chicken'],
    ['2 8 fluid ounces (225 g) cans', 0.5, '1 8 fluid ounces (225 g) can'],
    ['2 8 fluid ounces (225 g)', 0.5, '1 4 fluid ounces (113 g)'],
    ['2 8 fluid ounces (225 g) chicken', 0.5, '1 4 fluid ounces (113 g) chicken'],
    ['1 8 fluid ounces (about 2 cups) can', 2, '2 8 fluid ounces (about 2 cups) cans'],
    ['1 8 fluid ounces (about 2 cups)', 2, '2 16 fluid ounces (about 4 cups)'],
    ['1 8 fluid ounces (about 2 cups) chicken', 2, '2 16 fluid ounces (about 4 cups) chicken'],
    ['2 8 fluid ounces (about 2 cups) cans', 0.5, '1 8 fluid ounces (about 2 cups) can'],
    ['2 8 fluid ounces (about 2 cups)', 0.5, '1 4 fluid ounces (about 1 cup)'],
    ['2 8 fluid ounces (about 2 cups) chicken', 0.5, '1 4 fluid ounces (about 1 cup) chicken'],
    ['1 8 fluid ounces (2 tbsp) can', 2, '2 8 fluid ounces (2 tbsp) cans'],
    ['1 8 fluid ounces (2 tbsp)', 2, '2 16 fluid ounces (4 tbsp)'],
    ['1 8 fluid ounces (2 tbsp) chicken', 2, '2 16 fluid ounces (4 tbsp) chicken'],
    ['2 8 fluid ounces (2 tbsp) cans', 0.5, '1 8 fluid ounces (2 tbsp) can'],
    ['2 8 fluid ounces (2 tbsp)', 0.5, '1 4 fluid ounces (1 tbsp)'],
    ['2 8 fluid ounces (2 tbsp) chicken', 0.5, '1 4 fluid ounces (1 tbsp) chicken'],
    ['1 8 fluid ounces (drained) can', 2, '2 8 fluid ounces (drained) cans'],
    ['1 8 fluid ounces (drained)', 2, '2 16 fluid ounces (drained)'],
    ['1 8 fluid ounces (drained) chicken', 2, '2 16 fluid ounces (drained) chicken'],
    ['2 8 fluid ounces (drained) cans', 0.5, '1 8 fluid ounces (drained) can'],
    ['2 8 fluid ounces (drained)', 0.5, '1 4 fluid ounces (drained)'],
    ['2 8 fluid ounces (drained) chicken', 0.5, '1 4 fluid ounces (drained) chicken'],
    ['1 8 fluid ounces large (225 g) can', 2, '2 8 fluid ounces large (225 g) cans'],
    ['1 8 fluid ounces large (225 g)', 2, '2 16 fluid ounces large (450 g)'],
    ['1 8 fluid ounces large (225 g) chicken', 2, '2 16 fluid ounces large (450 g) chicken'],
    ['2 8 fluid ounces large (225 g) cans', 0.5, '1 8 fluid ounces large (225 g) can'],
    ['2 8 fluid ounces large (225 g)', 0.5, '1 4 fluid ounces large (113 g)'],
    ['2 8 fluid ounces large (225 g) chicken', 0.5, '1 4 fluid ounces large (113 g) chicken'],
    ['1 8 fluid ounces large (about 2 cups) can', 2, '2 8 fluid ounces large (about 2 cups) cans'],
    ['1 8 fluid ounces large (about 2 cups)', 2, '2 16 fluid ounces large (about 4 cups)'],
    ['1 8 fluid ounces large (about 2 cups) chicken', 2, '2 16 fluid ounces large (about 4 cups) chicken'],
    ['2 8 fluid ounces large (about 2 cups) cans', 0.5, '1 8 fluid ounces large (about 2 cups) can'],
    ['2 8 fluid ounces large (about 2 cups)', 0.5, '1 4 fluid ounces large (about 1 cup)'],
    ['2 8 fluid ounces large (about 2 cups) chicken', 0.5, '1 4 fluid ounces large (about 1 cup) chicken'],
    ['1 8 fluid ounces large (2 tbsp) can', 2, '2 8 fluid ounces large (2 tbsp) cans'],
    ['1 8 fluid ounces large (2 tbsp)', 2, '2 16 fluid ounces large (4 tbsp)'],
    ['1 8 fluid ounces large (2 tbsp) chicken', 2, '2 16 fluid ounces large (4 tbsp) chicken'],
    ['2 8 fluid ounces large (2 tbsp) cans', 0.5, '1 8 fluid ounces large (2 tbsp) can'],
    ['2 8 fluid ounces large (2 tbsp)', 0.5, '1 4 fluid ounces large (1 tbsp)'],
    ['2 8 fluid ounces large (2 tbsp) chicken', 0.5, '1 4 fluid ounces large (1 tbsp) chicken'],
    ['1 8 fluid ounces large (drained) can', 2, '2 8 fluid ounces large (drained) cans'],
    ['1 8 fluid ounces large (drained)', 2, '2 16 fluid ounces large (drained)'],
    ['1 8 fluid ounces large (drained) chicken', 2, '2 16 fluid ounces large (drained) chicken'],
    ['2 8 fluid ounces large (drained) cans', 0.5, '1 8 fluid ounces large (drained) can'],
    ['2 8 fluid ounces large (drained)', 0.5, '1 4 fluid ounces large (drained)'],
    ['2 8 fluid ounces large (drained) chicken', 0.5, '1 4 fluid ounces large (drained) chicken'],
    ['1 x 400g (14 oz) can', 2, '2 x 400g (14 oz) cans'],
    ['1 x 400g (14 oz)', 2, '2 x 400g (14 oz)'],
    ['1 x 400g (14 oz) chicken', 2, '2 x 400g (14 oz) chicken'],
    ['2 x 400g (14 oz) cans', 0.5, '1 x 400g (14 oz) can'],
    ['2 x 400g (14 oz)', 0.5, '1 x 400g (14 oz)'],
    ['2 x 400g (14 oz) chicken', 0.5, '1 x 400g (14 oz) chicken'],
    ['1 x 400g (about 2 cups) can', 2, '2 x 400g (about 2 cups) cans'],
    ['1 x 400g (about 2 cups)', 2, '2 x 400g (about 4 cups)'],
    ['1 x 400g (about 2 cups) chicken', 2, '2 x 400g (about 4 cups) chicken'],
    ['2 x 400g (about 2 cups) cans', 0.5, '1 x 400g (about 2 cups) can'],
    ['2 x 400g (about 2 cups)', 0.5, '1 x 400g (about 1 cup)'],
    ['2 x 400g (about 2 cups) chicken', 0.5, '1 x 400g (about 1 cup) chicken'],
    ['1 x 400g (2 tbsp) can', 2, '2 x 400g (2 tbsp) cans'],
    ['1 x 400g (2 tbsp)', 2, '2 x 400g (2 tbsp)'],
    ['1 x 400g (2 tbsp) chicken', 2, '2 x 400g (2 tbsp) chicken'],
    ['2 x 400g (2 tbsp) cans', 0.5, '1 x 400g (2 tbsp) can'],
    ['2 x 400g (2 tbsp)', 0.5, '1 x 400g (2 tbsp)'],
    ['2 x 400g (2 tbsp) chicken', 0.5, '1 x 400g (2 tbsp) chicken'],
    ['1 x 400g (drained) can', 2, '2 x 400g (drained) cans'],
    ['1 x 400g (drained)', 2, '2 x 400g (drained)'],
    ['1 x 400g (drained) chicken', 2, '2 x 400g (drained) chicken'],
    ['2 x 400g (drained) cans', 0.5, '1 x 400g (drained) can'],
    ['2 x 400g (drained)', 0.5, '1 x 400g (drained)'],
    ['2 x 400g (drained) chicken', 0.5, '1 x 400g (drained) chicken'],
    ['1 x 400g large (14 oz) can', 2, '2 x 400g large (14 oz) cans'],
    ['1 x 400g large (14 oz)', 2, '2 x 400g large (14 oz)'],
    ['1 x 400g large (14 oz) chicken', 2, '2 x 400g large (14 oz) chicken'],
    ['2 x 400g large (14 oz) cans', 0.5, '1 x 400g large (14 oz) can'],
    ['2 x 400g large (14 oz)', 0.5, '1 x 400g large (14 oz)'],
    ['2 x 400g large (14 oz) chicken', 0.5, '1 x 400g large (14 oz) chicken'],
    ['1 x 400g large (about 2 cups) can', 2, '2 x 400g large (about 2 cups) cans'],
    ['1 x 400g large (about 2 cups)', 2, '2 x 400g large (about 4 cups)'],
    ['1 x 400g large (about 2 cups) chicken', 2, '2 x 400g large (about 4 cups) chicken'],
    ['2 x 400g large (about 2 cups) cans', 0.5, '1 x 400g large (about 2 cups) can'],
    ['2 x 400g large (about 2 cups)', 0.5, '1 x 400g large (about 1 cup)'],
    ['2 x 400g large (about 2 cups) chicken', 0.5, '1 x 400g large (about 1 cup) chicken'],
    ['1 x 400g large (2 tbsp) can', 2, '2 x 400g large (2 tbsp) cans'],
    ['1 x 400g large (2 tbsp)', 2, '2 x 400g large (2 tbsp)'],
    ['1 x 400g large (2 tbsp) chicken', 2, '2 x 400g large (2 tbsp) chicken'],
    ['2 x 400g large (2 tbsp) cans', 0.5, '1 x 400g large (2 tbsp) can'],
    ['2 x 400g large (2 tbsp)', 0.5, '1 x 400g large (2 tbsp)'],
    ['2 x 400g large (2 tbsp) chicken', 0.5, '1 x 400g large (2 tbsp) chicken'],
    ['1 x 400g large (drained) can', 2, '2 x 400g large (drained) cans'],
    ['1 x 400g large (drained)', 2, '2 x 400g large (drained)'],
    ['1 x 400g large (drained) chicken', 2, '2 x 400g large (drained) chicken'],
    ['2 x 400g large (drained) cans', 0.5, '1 x 400g large (drained) can'],
    ['2 x 400g large (drained)', 0.5, '1 x 400g large (drained)'],
    ['2 x 400g large (drained) chicken', 0.5, '1 x 400g large (drained) chicken'],
    ['400g x 1 can', 2, '400g x 2 cans'],
    ['400g x 1', 2, '400g x 2'],
    ['400g x 1 chicken', 2, '400g x 2 chicken'],
    ['400g x 2 cans', 0.5, '400g x 1 can'],
    ['400g x 2', 0.5, '400g x 1'],
    ['400g x 2 chicken', 0.5, '400g x 1 chicken'],
    ['1 x 400 g (14 oz) can', 2, '2 x 400 g (14 oz) cans'],
    ['1 x 400 g (14 oz)', 2, '2 x 400 g (14 oz)'],
    ['1 x 400 g (14 oz) chicken', 2, '2 x 400 g (14 oz) chicken'],
    ['2 x 400 g (14 oz) cans', 0.5, '1 x 400 g (14 oz) can'],
    ['2 x 400 g (14 oz)', 0.5, '1 x 400 g (14 oz)'],
    ['2 x 400 g (14 oz) chicken', 0.5, '1 x 400 g (14 oz) chicken'],
    ['1 x 400 g (about 2 cups) can', 2, '2 x 400 g (about 2 cups) cans'],
    ['1 x 400 g (about 2 cups)', 2, '2 x 400 g (about 4 cups)'],
    ['1 x 400 g (about 2 cups) chicken', 2, '2 x 400 g (about 4 cups) chicken'],
    ['2 x 400 g (about 2 cups) cans', 0.5, '1 x 400 g (about 2 cups) can'],
    ['2 x 400 g (about 2 cups)', 0.5, '1 x 400 g (about 1 cup)'],
    ['2 x 400 g (about 2 cups) chicken', 0.5, '1 x 400 g (about 1 cup) chicken'],
    ['1 x 400 g (2 tbsp) can', 2, '2 x 400 g (2 tbsp) cans'],
    ['1 x 400 g (2 tbsp)', 2, '2 x 400 g (2 tbsp)'],
    ['1 x 400 g (2 tbsp) chicken', 2, '2 x 400 g (2 tbsp) chicken'],
    ['2 x 400 g (2 tbsp) cans', 0.5, '1 x 400 g (2 tbsp) can'],
    ['2 x 400 g (2 tbsp)', 0.5, '1 x 400 g (2 tbsp)'],
    ['2 x 400 g (2 tbsp) chicken', 0.5, '1 x 400 g (2 tbsp) chicken'],
    ['1 x 400 g (drained) can', 2, '2 x 400 g (drained) cans'],
    ['1 x 400 g (drained)', 2, '2 x 400 g (drained)'],
    ['1 x 400 g (drained) chicken', 2, '2 x 400 g (drained) chicken'],
    ['2 x 400 g (drained) cans', 0.5, '1 x 400 g (drained) can'],
    ['2 x 400 g (drained)', 0.5, '1 x 400 g (drained)'],
    ['2 x 400 g (drained) chicken', 0.5, '1 x 400 g (drained) chicken'],
    ['1 x 400 g large (14 oz) can', 2, '2 x 400 g large (14 oz) cans'],
    ['1 x 400 g large (14 oz)', 2, '2 x 400 g large (14 oz)'],
    ['1 x 400 g large (14 oz) chicken', 2, '2 x 400 g large (14 oz) chicken'],
    ['2 x 400 g large (14 oz) cans', 0.5, '1 x 400 g large (14 oz) can'],
    ['2 x 400 g large (14 oz)', 0.5, '1 x 400 g large (14 oz)'],
    ['2 x 400 g large (14 oz) chicken', 0.5, '1 x 400 g large (14 oz) chicken'],
    ['1 x 400 g large (about 2 cups) can', 2, '2 x 400 g large (about 2 cups) cans'],
    ['1 x 400 g large (about 2 cups)', 2, '2 x 400 g large (about 4 cups)'],
    ['1 x 400 g large (about 2 cups) chicken', 2, '2 x 400 g large (about 4 cups) chicken'],
    ['2 x 400 g large (about 2 cups) cans', 0.5, '1 x 400 g large (about 2 cups) can'],
    ['2 x 400 g large (about 2 cups)', 0.5, '1 x 400 g large (about 1 cup)'],
    ['2 x 400 g large (about 2 cups) chicken', 0.5, '1 x 400 g large (about 1 cup) chicken'],
    ['1 x 400 g large (2 tbsp) can', 2, '2 x 400 g large (2 tbsp) cans'],
    ['1 x 400 g large (2 tbsp)', 2, '2 x 400 g large (2 tbsp)'],
    ['1 x 400 g large (2 tbsp) chicken', 2, '2 x 400 g large (2 tbsp) chicken'],
    ['2 x 400 g large (2 tbsp) cans', 0.5, '1 x 400 g large (2 tbsp) can'],
    ['2 x 400 g large (2 tbsp)', 0.5, '1 x 400 g large (2 tbsp)'],
    ['2 x 400 g large (2 tbsp) chicken', 0.5, '1 x 400 g large (2 tbsp) chicken'],
    ['1 x 400 g large (drained) can', 2, '2 x 400 g large (drained) cans'],
    ['1 x 400 g large (drained)', 2, '2 x 400 g large (drained)'],
    ['1 x 400 g large (drained) chicken', 2, '2 x 400 g large (drained) chicken'],
    ['2 x 400 g large (drained) cans', 0.5, '1 x 400 g large (drained) can'],
    ['2 x 400 g large (drained)', 0.5, '1 x 400 g large (drained)'],
    ['2 x 400 g large (drained) chicken', 0.5, '1 x 400 g large (drained) chicken'],
    ['400 g x 1 can', 2, '400 g x 2 cans'],
    ['400 g x 1', 2, '400 g x 2'],
    ['400 g x 1 chicken', 2, '400 g x 2 chicken'],
    ['400 g x 2 cans', 0.5, '400 g x 1 can'],
    ['400 g x 2', 0.5, '400 g x 1'],
    ['400 g x 2 chicken', 0.5, '400 g x 1 chicken'],
    ['1 x 14-ounce (400g) can', 2, '2 x 14-ounce (400g) cans'],
    ['1 x 14-ounce (400g)', 2, '2 x 14-ounce (400g)'],
    ['1 x 14-ounce (400g) chicken', 2, '2 x 14-ounce (400g) chicken'],
    ['2 x 14-ounce (400g) cans', 0.5, '1 x 14-ounce (400g) can'],
    ['2 x 14-ounce (400g)', 0.5, '1 x 14-ounce (400g)'],
    ['2 x 14-ounce (400g) chicken', 0.5, '1 x 14-ounce (400g) chicken'],
    ['1 x 14-ounce (about 2 cups) can', 2, '2 x 14-ounce (about 2 cups) cans'],
    ['1 x 14-ounce (about 2 cups)', 2, '2 x 14-ounce (about 4 cups)'],
    ['1 x 14-ounce (about 2 cups) chicken', 2, '2 x 14-ounce (about 4 cups) chicken'],
    ['2 x 14-ounce (about 2 cups) cans', 0.5, '1 x 14-ounce (about 2 cups) can'],
    ['2 x 14-ounce (about 2 cups)', 0.5, '1 x 14-ounce (about 1 cup)'],
    ['2 x 14-ounce (about 2 cups) chicken', 0.5, '1 x 14-ounce (about 1 cup) chicken'],
    ['1 x 14-ounce (2 tbsp) can', 2, '2 x 14-ounce (2 tbsp) cans'],
    ['1 x 14-ounce (2 tbsp)', 2, '2 x 14-ounce (2 tbsp)'],
    ['1 x 14-ounce (2 tbsp) chicken', 2, '2 x 14-ounce (2 tbsp) chicken'],
    ['2 x 14-ounce (2 tbsp) cans', 0.5, '1 x 14-ounce (2 tbsp) can'],
    ['2 x 14-ounce (2 tbsp)', 0.5, '1 x 14-ounce (2 tbsp)'],
    ['2 x 14-ounce (2 tbsp) chicken', 0.5, '1 x 14-ounce (2 tbsp) chicken'],
    ['1 x 14-ounce (drained) can', 2, '2 x 14-ounce (drained) cans'],
    ['1 x 14-ounce (drained)', 2, '2 x 14-ounce (drained)'],
    ['1 x 14-ounce (drained) chicken', 2, '2 x 14-ounce (drained) chicken'],
    ['2 x 14-ounce (drained) cans', 0.5, '1 x 14-ounce (drained) can'],
    ['2 x 14-ounce (drained)', 0.5, '1 x 14-ounce (drained)'],
    ['2 x 14-ounce (drained) chicken', 0.5, '1 x 14-ounce (drained) chicken'],
    ['1 x 14-ounce large (400g) can', 2, '2 x 14-ounce large (400g) cans'],
    ['1 x 14-ounce large (400g)', 2, '2 x 14-ounce large (400g)'],
    ['1 x 14-ounce large (400g) chicken', 2, '2 x 14-ounce large (400g) chicken'],
    ['2 x 14-ounce large (400g) cans', 0.5, '1 x 14-ounce large (400g) can'],
    ['2 x 14-ounce large (400g)', 0.5, '1 x 14-ounce large (400g)'],
    ['2 x 14-ounce large (400g) chicken', 0.5, '1 x 14-ounce large (400g) chicken'],
    ['1 x 14-ounce large (about 2 cups) can', 2, '2 x 14-ounce large (about 2 cups) cans'],
    ['1 x 14-ounce large (about 2 cups)', 2, '2 x 14-ounce large (about 4 cups)'],
    ['1 x 14-ounce large (about 2 cups) chicken', 2, '2 x 14-ounce large (about 4 cups) chicken'],
    ['2 x 14-ounce large (about 2 cups) cans', 0.5, '1 x 14-ounce large (about 2 cups) can'],
    ['2 x 14-ounce large (about 2 cups)', 0.5, '1 x 14-ounce large (about 1 cup)'],
    ['2 x 14-ounce large (about 2 cups) chicken', 0.5, '1 x 14-ounce large (about 1 cup) chicken'],
    ['1 x 14-ounce large (2 tbsp) can', 2, '2 x 14-ounce large (2 tbsp) cans'],
    ['1 x 14-ounce large (2 tbsp)', 2, '2 x 14-ounce large (2 tbsp)'],
    ['1 x 14-ounce large (2 tbsp) chicken', 2, '2 x 14-ounce large (2 tbsp) chicken'],
    ['2 x 14-ounce large (2 tbsp) cans', 0.5, '1 x 14-ounce large (2 tbsp) can'],
    ['2 x 14-ounce large (2 tbsp)', 0.5, '1 x 14-ounce large (2 tbsp)'],
    ['2 x 14-ounce large (2 tbsp) chicken', 0.5, '1 x 14-ounce large (2 tbsp) chicken'],
    ['1 x 14-ounce large (drained) can', 2, '2 x 14-ounce large (drained) cans'],
    ['1 x 14-ounce large (drained)', 2, '2 x 14-ounce large (drained)'],
    ['1 x 14-ounce large (drained) chicken', 2, '2 x 14-ounce large (drained) chicken'],
    ['2 x 14-ounce large (drained) cans', 0.5, '1 x 14-ounce large (drained) can'],
    ['2 x 14-ounce large (drained)', 0.5, '1 x 14-ounce large (drained)'],
    ['2 x 14-ounce large (drained) chicken', 0.5, '1 x 14-ounce large (drained) chicken'],
    ['14-ounce x 1 can', 2, '14-ounce x 2 cans'],
    ['14-ounce x 1', 2, '14-ounce x 2'],
    ['14-ounce x 1 chicken', 2, '14-ounce x 2 chicken'],
    ['14-ounce x 2 cans', 0.5, '14-ounce x 1 can'],
    ['14-ounce x 2', 0.5, '14-ounce x 1'],
    ['14-ounce x 2 chicken', 0.5, '14-ounce x 1 chicken'],
    ['1 x 14 oz (400g) can', 2, '2 x 14 oz (400g) cans'],
    ['1 x 14 oz (400g)', 2, '2 x 14 oz (400g)'],
    ['1 x 14 oz (400g) chicken', 2, '2 x 14 oz (400g) chicken'],
    ['2 x 14 oz (400g) cans', 0.5, '1 x 14 oz (400g) can'],
    ['2 x 14 oz (400g)', 0.5, '1 x 14 oz (400g)'],
    ['2 x 14 oz (400g) chicken', 0.5, '1 x 14 oz (400g) chicken'],
    ['1 x 14 oz (about 2 cups) can', 2, '2 x 14 oz (about 2 cups) cans'],
    ['1 x 14 oz (about 2 cups)', 2, '2 x 14 oz (about 4 cups)'],
    ['1 x 14 oz (about 2 cups) chicken', 2, '2 x 14 oz (about 4 cups) chicken'],
    ['2 x 14 oz (about 2 cups) cans', 0.5, '1 x 14 oz (about 2 cups) can'],
    ['2 x 14 oz (about 2 cups)', 0.5, '1 x 14 oz (about 1 cup)'],
    ['2 x 14 oz (about 2 cups) chicken', 0.5, '1 x 14 oz (about 1 cup) chicken'],
    ['1 x 14 oz (2 tbsp) can', 2, '2 x 14 oz (2 tbsp) cans'],
    ['1 x 14 oz (2 tbsp)', 2, '2 x 14 oz (2 tbsp)'],
    ['1 x 14 oz (2 tbsp) chicken', 2, '2 x 14 oz (2 tbsp) chicken'],
    ['2 x 14 oz (2 tbsp) cans', 0.5, '1 x 14 oz (2 tbsp) can'],
    ['2 x 14 oz (2 tbsp)', 0.5, '1 x 14 oz (2 tbsp)'],
    ['2 x 14 oz (2 tbsp) chicken', 0.5, '1 x 14 oz (2 tbsp) chicken'],
    ['1 x 14 oz (drained) can', 2, '2 x 14 oz (drained) cans'],
    ['1 x 14 oz (drained)', 2, '2 x 14 oz (drained)'],
    ['1 x 14 oz (drained) chicken', 2, '2 x 14 oz (drained) chicken'],
    ['2 x 14 oz (drained) cans', 0.5, '1 x 14 oz (drained) can'],
    ['2 x 14 oz (drained)', 0.5, '1 x 14 oz (drained)'],
    ['2 x 14 oz (drained) chicken', 0.5, '1 x 14 oz (drained) chicken'],
    ['1 x 14 oz large (400g) can', 2, '2 x 14 oz large (400g) cans'],
    ['1 x 14 oz large (400g)', 2, '2 x 14 oz large (400g)'],
    ['1 x 14 oz large (400g) chicken', 2, '2 x 14 oz large (400g) chicken'],
    ['2 x 14 oz large (400g) cans', 0.5, '1 x 14 oz large (400g) can'],
    ['2 x 14 oz large (400g)', 0.5, '1 x 14 oz large (400g)'],
    ['2 x 14 oz large (400g) chicken', 0.5, '1 x 14 oz large (400g) chicken'],
    ['1 x 14 oz large (about 2 cups) can', 2, '2 x 14 oz large (about 2 cups) cans'],
    ['1 x 14 oz large (about 2 cups)', 2, '2 x 14 oz large (about 4 cups)'],
    ['1 x 14 oz large (about 2 cups) chicken', 2, '2 x 14 oz large (about 4 cups) chicken'],
    ['2 x 14 oz large (about 2 cups) cans', 0.5, '1 x 14 oz large (about 2 cups) can'],
    ['2 x 14 oz large (about 2 cups)', 0.5, '1 x 14 oz large (about 1 cup)'],
    ['2 x 14 oz large (about 2 cups) chicken', 0.5, '1 x 14 oz large (about 1 cup) chicken'],
    ['1 x 14 oz large (2 tbsp) can', 2, '2 x 14 oz large (2 tbsp) cans'],
    ['1 x 14 oz large (2 tbsp)', 2, '2 x 14 oz large (2 tbsp)'],
    ['1 x 14 oz large (2 tbsp) chicken', 2, '2 x 14 oz large (2 tbsp) chicken'],
    ['2 x 14 oz large (2 tbsp) cans', 0.5, '1 x 14 oz large (2 tbsp) can'],
    ['2 x 14 oz large (2 tbsp)', 0.5, '1 x 14 oz large (2 tbsp)'],
    ['2 x 14 oz large (2 tbsp) chicken', 0.5, '1 x 14 oz large (2 tbsp) chicken'],
    ['1 x 14 oz large (drained) can', 2, '2 x 14 oz large (drained) cans'],
    ['1 x 14 oz large (drained)', 2, '2 x 14 oz large (drained)'],
    ['1 x 14 oz large (drained) chicken', 2, '2 x 14 oz large (drained) chicken'],
    ['2 x 14 oz large (drained) cans', 0.5, '1 x 14 oz large (drained) can'],
    ['2 x 14 oz large (drained)', 0.5, '1 x 14 oz large (drained)'],
    ['2 x 14 oz large (drained) chicken', 0.5, '1 x 14 oz large (drained) chicken'],
    ['14 oz x 1 can', 2, '14 oz x 2 cans'],
    ['14 oz x 1', 2, '14 oz x 2'],
    ['14 oz x 1 chicken', 2, '14 oz x 2 chicken'],
    ['14 oz x 2 cans', 0.5, '14 oz x 1 can'],
    ['14 oz x 2', 0.5, '14 oz x 1'],
    ['14 oz x 2 chicken', 0.5, '14 oz x 1 chicken'],
    ['1 x large 800g (28 oz) can', 2, '2 x large 800g (28 oz) cans'],
    ['1 x large 800g (28 oz)', 2, '2 x large 800g (28 oz)'],
    ['1 x large 800g (28 oz) chicken', 2, '2 x large 800g (28 oz) chicken'],
    ['2 x large 800g (28 oz) cans', 0.5, '1 x large 800g (28 oz) can'],
    ['2 x large 800g (28 oz)', 0.5, '1 x large 800g (28 oz)'],
    ['2 x large 800g (28 oz) chicken', 0.5, '1 x large 800g (28 oz) chicken'],
    ['1 x large 800g (about 2 cups) can', 2, '2 x large 800g (about 2 cups) cans'],
    ['1 x large 800g (about 2 cups)', 2, '2 x large 800g (about 4 cups)'],
    ['1 x large 800g (about 2 cups) chicken', 2, '2 x large 800g (about 4 cups) chicken'],
    ['2 x large 800g (about 2 cups) cans', 0.5, '1 x large 800g (about 2 cups) can'],
    ['2 x large 800g (about 2 cups)', 0.5, '1 x large 800g (about 1 cup)'],
    ['2 x large 800g (about 2 cups) chicken', 0.5, '1 x large 800g (about 1 cup) chicken'],
    ['1 x large 800g (2 tbsp) can', 2, '2 x large 800g (2 tbsp) cans'],
    ['1 x large 800g (2 tbsp)', 2, '2 x large 800g (2 tbsp)'],
    ['1 x large 800g (2 tbsp) chicken', 2, '2 x large 800g (2 tbsp) chicken'],
    ['2 x large 800g (2 tbsp) cans', 0.5, '1 x large 800g (2 tbsp) can'],
    ['2 x large 800g (2 tbsp)', 0.5, '1 x large 800g (2 tbsp)'],
    ['2 x large 800g (2 tbsp) chicken', 0.5, '1 x large 800g (2 tbsp) chicken'],
    ['1 x large 800g (drained) can', 2, '2 x large 800g (drained) cans'],
    ['1 x large 800g (drained)', 2, '2 x large 800g (drained)'],
    ['1 x large 800g (drained) chicken', 2, '2 x large 800g (drained) chicken'],
    ['2 x large 800g (drained) cans', 0.5, '1 x large 800g (drained) can'],
    ['2 x large 800g (drained)', 0.5, '1 x large 800g (drained)'],
    ['2 x large 800g (drained) chicken', 0.5, '1 x large 800g (drained) chicken'],
    ['1 x 400g/14oz (400 g) can', 2, '2 x 400g/14oz (400 g) cans'],
    ['1 x 400g/14oz (400 g)', 2, '2 x 400g/14oz (400 g)'],
    ['1 x 400g/14oz (400 g) chicken', 2, '2 x 400g/14oz (400 g) chicken'],
    ['2 x 400g/14oz (400 g) cans', 0.5, '1 x 400g/14oz (400 g) can'],
    ['2 x 400g/14oz (400 g)', 0.5, '1 x 400g/14oz (400 g)'],
    ['2 x 400g/14oz (400 g) chicken', 0.5, '1 x 400g/14oz (400 g) chicken'],
    ['1 x 400g/14oz (about 2 cups) can', 2, '2 x 400g/14oz (about 2 cups) cans'],
    ['1 x 400g/14oz (about 2 cups)', 2, '2 x 400g/14oz (about 4 cups)'],
    ['1 x 400g/14oz (about 2 cups) chicken', 2, '2 x 400g/14oz (about 4 cups) chicken'],
    ['2 x 400g/14oz (about 2 cups) cans', 0.5, '1 x 400g/14oz (about 2 cups) can'],
    ['2 x 400g/14oz (about 2 cups)', 0.5, '1 x 400g/14oz (about 1 cup)'],
    ['2 x 400g/14oz (about 2 cups) chicken', 0.5, '1 x 400g/14oz (about 1 cup) chicken'],
    ['1 x 400g/14oz (2 tbsp) can', 2, '2 x 400g/14oz (2 tbsp) cans'],
    ['1 x 400g/14oz (2 tbsp)', 2, '2 x 400g/14oz (2 tbsp)'],
    ['1 x 400g/14oz (2 tbsp) chicken', 2, '2 x 400g/14oz (2 tbsp) chicken'],
    ['2 x 400g/14oz (2 tbsp) cans', 0.5, '1 x 400g/14oz (2 tbsp) can'],
    ['2 x 400g/14oz (2 tbsp)', 0.5, '1 x 400g/14oz (2 tbsp)'],
    ['2 x 400g/14oz (2 tbsp) chicken', 0.5, '1 x 400g/14oz (2 tbsp) chicken'],
    ['1 x 400g/14oz (drained) can', 2, '2 x 400g/14oz (drained) cans'],
    ['1 x 400g/14oz (drained)', 2, '2 x 400g/14oz (drained)'],
    ['1 x 400g/14oz (drained) chicken', 2, '2 x 400g/14oz (drained) chicken'],
    ['2 x 400g/14oz (drained) cans', 0.5, '1 x 400g/14oz (drained) can'],
    ['2 x 400g/14oz (drained)', 0.5, '1 x 400g/14oz (drained)'],
    ['2 x 400g/14oz (drained) chicken', 0.5, '1 x 400g/14oz (drained) chicken'],
    ['1 x 400g/14oz large (400 g) can', 2, '2 x 400g/14oz large (400 g) cans'],
    ['1 x 400g/14oz large (400 g)', 2, '2 x 400g/14oz large (400 g)'],
    ['1 x 400g/14oz large (400 g) chicken', 2, '2 x 400g/14oz large (400 g) chicken'],
    ['2 x 400g/14oz large (400 g) cans', 0.5, '1 x 400g/14oz large (400 g) can'],
    ['2 x 400g/14oz large (400 g)', 0.5, '1 x 400g/14oz large (400 g)'],
    ['2 x 400g/14oz large (400 g) chicken', 0.5, '1 x 400g/14oz large (400 g) chicken'],
    ['1 x 400g/14oz large (about 2 cups) can', 2, '2 x 400g/14oz large (about 2 cups) cans'],
    ['1 x 400g/14oz large (about 2 cups)', 2, '2 x 400g/14oz large (about 4 cups)'],
    ['1 x 400g/14oz large (about 2 cups) chicken', 2, '2 x 400g/14oz large (about 4 cups) chicken'],
    ['2 x 400g/14oz large (about 2 cups) cans', 0.5, '1 x 400g/14oz large (about 2 cups) can'],
    ['2 x 400g/14oz large (about 2 cups)', 0.5, '1 x 400g/14oz large (about 1 cup)'],
    ['2 x 400g/14oz large (about 2 cups) chicken', 0.5, '1 x 400g/14oz large (about 1 cup) chicken'],
    ['1 x 400g/14oz large (2 tbsp) can', 2, '2 x 400g/14oz large (2 tbsp) cans'],
    ['1 x 400g/14oz large (2 tbsp)', 2, '2 x 400g/14oz large (2 tbsp)'],
    ['1 x 400g/14oz large (2 tbsp) chicken', 2, '2 x 400g/14oz large (2 tbsp) chicken'],
    ['2 x 400g/14oz large (2 tbsp) cans', 0.5, '1 x 400g/14oz large (2 tbsp) can'],
    ['2 x 400g/14oz large (2 tbsp)', 0.5, '1 x 400g/14oz large (2 tbsp)'],
    ['2 x 400g/14oz large (2 tbsp) chicken', 0.5, '1 x 400g/14oz large (2 tbsp) chicken'],
    ['1 x 400g/14oz large (drained) can', 2, '2 x 400g/14oz large (drained) cans'],
    ['1 x 400g/14oz large (drained)', 2, '2 x 400g/14oz large (drained)'],
    ['1 x 400g/14oz large (drained) chicken', 2, '2 x 400g/14oz large (drained) chicken'],
    ['2 x 400g/14oz large (drained) cans', 0.5, '1 x 400g/14oz large (drained) can'],
    ['2 x 400g/14oz large (drained)', 0.5, '1 x 400g/14oz large (drained)'],
    ['2 x 400g/14oz large (drained) chicken', 0.5, '1 x 400g/14oz large (drained) chicken'],
    ['400g/14oz x 1 can', 2, '400g/14oz x 2 cans'],
    ['400g/14oz x 1', 2, '400g/14oz x 2'],
    ['400g/14oz x 1 chicken', 2, '400g/14oz x 2 chicken'],
    ['400g/14oz x 2 cans', 0.5, '400g/14oz x 1 can'],
    ['400g/14oz x 2', 0.5, '400g/14oz x 1'],
    ['400g/14oz x 2 chicken', 0.5, '400g/14oz x 1 chicken'],
    ['1 x 400 g / 14 oz (400 g) can', 2, '2 x 400 g / 14 oz (400 g) cans'],
    ['1 x 400 g / 14 oz (400 g)', 2, '2 x 400 g / 14 oz (400 g)'],
    ['1 x 400 g / 14 oz (400 g) chicken', 2, '2 x 400 g / 14 oz (400 g) chicken'],
    ['2 x 400 g / 14 oz (400 g) cans', 0.5, '1 x 400 g / 14 oz (400 g) can'],
    ['2 x 400 g / 14 oz (400 g)', 0.5, '1 x 400 g / 14 oz (400 g)'],
    ['2 x 400 g / 14 oz (400 g) chicken', 0.5, '1 x 400 g / 14 oz (400 g) chicken'],
    ['1 x 400 g / 14 oz (about 2 cups) can', 2, '2 x 400 g / 14 oz (about 2 cups) cans'],
    ['1 x 400 g / 14 oz (about 2 cups)', 2, '2 x 400 g / 14 oz (about 4 cups)'],
    ['1 x 400 g / 14 oz (about 2 cups) chicken', 2, '2 x 400 g / 14 oz (about 4 cups) chicken'],
    ['2 x 400 g / 14 oz (about 2 cups) cans', 0.5, '1 x 400 g / 14 oz (about 2 cups) can'],
    ['2 x 400 g / 14 oz (about 2 cups)', 0.5, '1 x 400 g / 14 oz (about 1 cup)'],
    ['2 x 400 g / 14 oz (about 2 cups) chicken', 0.5, '1 x 400 g / 14 oz (about 1 cup) chicken'],
    ['1 x 400 g / 14 oz (2 tbsp) can', 2, '2 x 400 g / 14 oz (2 tbsp) cans'],
    ['1 x 400 g / 14 oz (2 tbsp)', 2, '2 x 400 g / 14 oz (2 tbsp)'],
    ['1 x 400 g / 14 oz (2 tbsp) chicken', 2, '2 x 400 g / 14 oz (2 tbsp) chicken'],
    ['2 x 400 g / 14 oz (2 tbsp) cans', 0.5, '1 x 400 g / 14 oz (2 tbsp) can'],
    ['2 x 400 g / 14 oz (2 tbsp)', 0.5, '1 x 400 g / 14 oz (2 tbsp)'],
    ['2 x 400 g / 14 oz (2 tbsp) chicken', 0.5, '1 x 400 g / 14 oz (2 tbsp) chicken'],
    ['1 x 400 g / 14 oz (drained) can', 2, '2 x 400 g / 14 oz (drained) cans'],
    ['1 x 400 g / 14 oz (drained)', 2, '2 x 400 g / 14 oz (drained)'],
    ['1 x 400 g / 14 oz (drained) chicken', 2, '2 x 400 g / 14 oz (drained) chicken'],
    ['2 x 400 g / 14 oz (drained) cans', 0.5, '1 x 400 g / 14 oz (drained) can'],
    ['2 x 400 g / 14 oz (drained)', 0.5, '1 x 400 g / 14 oz (drained)'],
    ['2 x 400 g / 14 oz (drained) chicken', 0.5, '1 x 400 g / 14 oz (drained) chicken'],
    ['1 x 400 g / 14 oz large (400 g) can', 2, '2 x 400 g / 14 oz large (400 g) cans'],
    ['1 x 400 g / 14 oz large (400 g)', 2, '2 x 400 g / 14 oz large (400 g)'],
    ['1 x 400 g / 14 oz large (400 g) chicken', 2, '2 x 400 g / 14 oz large (400 g) chicken'],
    ['2 x 400 g / 14 oz large (400 g) cans', 0.5, '1 x 400 g / 14 oz large (400 g) can'],
    ['2 x 400 g / 14 oz large (400 g)', 0.5, '1 x 400 g / 14 oz large (400 g)'],
    ['2 x 400 g / 14 oz large (400 g) chicken', 0.5, '1 x 400 g / 14 oz large (400 g) chicken'],
    ['1 x 400 g / 14 oz large (about 2 cups) can', 2, '2 x 400 g / 14 oz large (about 2 cups) cans'],
    ['1 x 400 g / 14 oz large (about 2 cups)', 2, '2 x 400 g / 14 oz large (about 4 cups)'],
    ['1 x 400 g / 14 oz large (about 2 cups) chicken', 2, '2 x 400 g / 14 oz large (about 4 cups) chicken'],
    ['2 x 400 g / 14 oz large (about 2 cups) cans', 0.5, '1 x 400 g / 14 oz large (about 2 cups) can'],
    ['2 x 400 g / 14 oz large (about 2 cups)', 0.5, '1 x 400 g / 14 oz large (about 1 cup)'],
    ['2 x 400 g / 14 oz large (about 2 cups) chicken', 0.5, '1 x 400 g / 14 oz large (about 1 cup) chicken'],
    ['1 x 400 g / 14 oz large (2 tbsp) can', 2, '2 x 400 g / 14 oz large (2 tbsp) cans'],
    ['1 x 400 g / 14 oz large (2 tbsp)', 2, '2 x 400 g / 14 oz large (2 tbsp)'],
    ['1 x 400 g / 14 oz large (2 tbsp) chicken', 2, '2 x 400 g / 14 oz large (2 tbsp) chicken'],
    ['2 x 400 g / 14 oz large (2 tbsp) cans', 0.5, '1 x 400 g / 14 oz large (2 tbsp) can'],
    ['2 x 400 g / 14 oz large (2 tbsp)', 0.5, '1 x 400 g / 14 oz large (2 tbsp)'],
    ['2 x 400 g / 14 oz large (2 tbsp) chicken', 0.5, '1 x 400 g / 14 oz large (2 tbsp) chicken'],
    ['1 x 400 g / 14 oz large (drained) can', 2, '2 x 400 g / 14 oz large (drained) cans'],
    ['1 x 400 g / 14 oz large (drained)', 2, '2 x 400 g / 14 oz large (drained)'],
    ['1 x 400 g / 14 oz large (drained) chicken', 2, '2 x 400 g / 14 oz large (drained) chicken'],
    ['2 x 400 g / 14 oz large (drained) cans', 0.5, '1 x 400 g / 14 oz large (drained) can'],
    ['2 x 400 g / 14 oz large (drained)', 0.5, '1 x 400 g / 14 oz large (drained)'],
    ['2 x 400 g / 14 oz large (drained) chicken', 0.5, '1 x 400 g / 14 oz large (drained) chicken'],
    ['400 g / 14 oz x 1 can', 2, '400 g / 14 oz x 2 cans'],
    ['400 g / 14 oz x 1', 2, '400 g / 14 oz x 2'],
    ['400 g / 14 oz x 1 chicken', 2, '400 g / 14 oz x 2 chicken'],
    ['400 g / 14 oz x 2 cans', 0.5, '400 g / 14 oz x 1 can'],
    ['400 g / 14 oz x 2', 0.5, '400 g / 14 oz x 1'],
    ['400 g / 14 oz x 2 chicken', 0.5, '400 g / 14 oz x 1 chicken'],
    ['1 x 14-ounce/400g (14 oz) can', 2, '2 x 14-ounce/400g (14 oz) cans'],
    ['1 x 14-ounce/400g (14 oz)', 2, '2 x 14-ounce/400g (14 oz)'],
    ['1 x 14-ounce/400g (14 oz) chicken', 2, '2 x 14-ounce/400g (14 oz) chicken'],
    ['2 x 14-ounce/400g (14 oz) cans', 0.5, '1 x 14-ounce/400g (14 oz) can'],
    ['2 x 14-ounce/400g (14 oz)', 0.5, '1 x 14-ounce/400g (14 oz)'],
    ['2 x 14-ounce/400g (14 oz) chicken', 0.5, '1 x 14-ounce/400g (14 oz) chicken'],
    ['1 x 14-ounce/400g (about 2 cups) can', 2, '2 x 14-ounce/400g (about 2 cups) cans'],
    ['1 x 14-ounce/400g (about 2 cups)', 2, '2 x 14-ounce/400g (about 4 cups)'],
    ['1 x 14-ounce/400g (about 2 cups) chicken', 2, '2 x 14-ounce/400g (about 4 cups) chicken'],
    ['2 x 14-ounce/400g (about 2 cups) cans', 0.5, '1 x 14-ounce/400g (about 2 cups) can'],
    ['2 x 14-ounce/400g (about 2 cups)', 0.5, '1 x 14-ounce/400g (about 1 cup)'],
    ['2 x 14-ounce/400g (about 2 cups) chicken', 0.5, '1 x 14-ounce/400g (about 1 cup) chicken'],
    ['1 x 14-ounce/400g (2 tbsp) can', 2, '2 x 14-ounce/400g (2 tbsp) cans'],
    ['1 x 14-ounce/400g (2 tbsp)', 2, '2 x 14-ounce/400g (2 tbsp)'],
    ['1 x 14-ounce/400g (2 tbsp) chicken', 2, '2 x 14-ounce/400g (2 tbsp) chicken'],
    ['2 x 14-ounce/400g (2 tbsp) cans', 0.5, '1 x 14-ounce/400g (2 tbsp) can'],
    ['2 x 14-ounce/400g (2 tbsp)', 0.5, '1 x 14-ounce/400g (2 tbsp)'],
    ['2 x 14-ounce/400g (2 tbsp) chicken', 0.5, '1 x 14-ounce/400g (2 tbsp) chicken'],
    ['1 x 14-ounce/400g (drained) can', 2, '2 x 14-ounce/400g (drained) cans'],
    ['1 x 14-ounce/400g (drained)', 2, '2 x 14-ounce/400g (drained)'],
    ['1 x 14-ounce/400g (drained) chicken', 2, '2 x 14-ounce/400g (drained) chicken'],
    ['2 x 14-ounce/400g (drained) cans', 0.5, '1 x 14-ounce/400g (drained) can'],
    ['2 x 14-ounce/400g (drained)', 0.5, '1 x 14-ounce/400g (drained)'],
    ['2 x 14-ounce/400g (drained) chicken', 0.5, '1 x 14-ounce/400g (drained) chicken'],
    ['1 x 14-ounce/400g large (14 oz) can', 2, '2 x 14-ounce/400g large (14 oz) cans'],
    ['1 x 14-ounce/400g large (14 oz)', 2, '2 x 14-ounce/400g large (14 oz)'],
    ['1 x 14-ounce/400g large (14 oz) chicken', 2, '2 x 14-ounce/400g large (14 oz) chicken'],
    ['2 x 14-ounce/400g large (14 oz) cans', 0.5, '1 x 14-ounce/400g large (14 oz) can'],
    ['2 x 14-ounce/400g large (14 oz)', 0.5, '1 x 14-ounce/400g large (14 oz)'],
    ['2 x 14-ounce/400g large (14 oz) chicken', 0.5, '1 x 14-ounce/400g large (14 oz) chicken'],
    ['1 x 14-ounce/400g large (about 2 cups) can', 2, '2 x 14-ounce/400g large (about 2 cups) cans'],
    ['1 x 14-ounce/400g large (about 2 cups)', 2, '2 x 14-ounce/400g large (about 4 cups)'],
    ['1 x 14-ounce/400g large (about 2 cups) chicken', 2, '2 x 14-ounce/400g large (about 4 cups) chicken'],
    ['2 x 14-ounce/400g large (about 2 cups) cans', 0.5, '1 x 14-ounce/400g large (about 2 cups) can'],
    ['2 x 14-ounce/400g large (about 2 cups)', 0.5, '1 x 14-ounce/400g large (about 1 cup)'],
    ['2 x 14-ounce/400g large (about 2 cups) chicken', 0.5, '1 x 14-ounce/400g large (about 1 cup) chicken'],
    ['1 x 14-ounce/400g large (2 tbsp) can', 2, '2 x 14-ounce/400g large (2 tbsp) cans'],
    ['1 x 14-ounce/400g large (2 tbsp)', 2, '2 x 14-ounce/400g large (2 tbsp)'],
    ['1 x 14-ounce/400g large (2 tbsp) chicken', 2, '2 x 14-ounce/400g large (2 tbsp) chicken'],
    ['2 x 14-ounce/400g large (2 tbsp) cans', 0.5, '1 x 14-ounce/400g large (2 tbsp) can'],
    ['2 x 14-ounce/400g large (2 tbsp)', 0.5, '1 x 14-ounce/400g large (2 tbsp)'],
    ['2 x 14-ounce/400g large (2 tbsp) chicken', 0.5, '1 x 14-ounce/400g large (2 tbsp) chicken'],
    ['1 x 14-ounce/400g large (drained) can', 2, '2 x 14-ounce/400g large (drained) cans'],
    ['1 x 14-ounce/400g large (drained)', 2, '2 x 14-ounce/400g large (drained)'],
    ['1 x 14-ounce/400g large (drained) chicken', 2, '2 x 14-ounce/400g large (drained) chicken'],
    ['2 x 14-ounce/400g large (drained) cans', 0.5, '1 x 14-ounce/400g large (drained) can'],
    ['2 x 14-ounce/400g large (drained)', 0.5, '1 x 14-ounce/400g large (drained)'],
    ['2 x 14-ounce/400g large (drained) chicken', 0.5, '1 x 14-ounce/400g large (drained) chicken'],
    ['14-ounce/400g x 1 can', 2, '14-ounce/400g x 2 cans'],
    ['14-ounce/400g x 1', 2, '14-ounce/400g x 2'],
    ['14-ounce/400g x 1 chicken', 2, '14-ounce/400g x 2 chicken'],
    ['14-ounce/400g x 2 cans', 0.5, '14-ounce/400g x 1 can'],
    ['14-ounce/400g x 2', 0.5, '14-ounce/400g x 1'],
    ['14-ounce/400g x 2 chicken', 0.5, '14-ounce/400g x 1 chicken'],
    ['1 x 12 fl oz (355 ml) can', 2, '2 x 12 fl oz (355 ml) cans'],
    ['1 x 12 fl oz (355 ml)', 2, '2 x 12 fl oz (355 ml)'],
    ['1 x 12 fl oz (355 ml) chicken', 2, '2 x 12 fl oz (355 ml) chicken'],
    ['2 x 12 fl oz (355 ml) cans', 0.5, '1 x 12 fl oz (355 ml) can'],
    ['2 x 12 fl oz (355 ml)', 0.5, '1 x 12 fl oz (355 ml)'],
    ['2 x 12 fl oz (355 ml) chicken', 0.5, '1 x 12 fl oz (355 ml) chicken'],
    ['1 x 12 fl oz (about 2 cups) can', 2, '2 x 12 fl oz (about 2 cups) cans'],
    ['1 x 12 fl oz (about 2 cups)', 2, '2 x 12 fl oz (about 4 cups)'],
    ['1 x 12 fl oz (about 2 cups) chicken', 2, '2 x 12 fl oz (about 4 cups) chicken'],
    ['2 x 12 fl oz (about 2 cups) cans', 0.5, '1 x 12 fl oz (about 2 cups) can'],
    ['2 x 12 fl oz (about 2 cups)', 0.5, '1 x 12 fl oz (about 1 cup)'],
    ['2 x 12 fl oz (about 2 cups) chicken', 0.5, '1 x 12 fl oz (about 1 cup) chicken'],
    ['1 x 12 fl oz (2 tbsp) can', 2, '2 x 12 fl oz (2 tbsp) cans'],
    ['1 x 12 fl oz (2 tbsp)', 2, '2 x 12 fl oz (2 tbsp)'],
    ['1 x 12 fl oz (2 tbsp) chicken', 2, '2 x 12 fl oz (2 tbsp) chicken'],
    ['2 x 12 fl oz (2 tbsp) cans', 0.5, '1 x 12 fl oz (2 tbsp) can'],
    ['2 x 12 fl oz (2 tbsp)', 0.5, '1 x 12 fl oz (2 tbsp)'],
    ['2 x 12 fl oz (2 tbsp) chicken', 0.5, '1 x 12 fl oz (2 tbsp) chicken'],
    ['1 x 12 fl oz (drained) can', 2, '2 x 12 fl oz (drained) cans'],
    ['1 x 12 fl oz (drained)', 2, '2 x 12 fl oz (drained)'],
    ['1 x 12 fl oz (drained) chicken', 2, '2 x 12 fl oz (drained) chicken'],
    ['2 x 12 fl oz (drained) cans', 0.5, '1 x 12 fl oz (drained) can'],
    ['2 x 12 fl oz (drained)', 0.5, '1 x 12 fl oz (drained)'],
    ['2 x 12 fl oz (drained) chicken', 0.5, '1 x 12 fl oz (drained) chicken'],
    ['1 x 12 fl oz large (355 ml) can', 2, '2 x 12 fl oz large (355 ml) cans'],
    ['1 x 12 fl oz large (355 ml)', 2, '2 x 12 fl oz large (355 ml)'],
    ['1 x 12 fl oz large (355 ml) chicken', 2, '2 x 12 fl oz large (355 ml) chicken'],
    ['2 x 12 fl oz large (355 ml) cans', 0.5, '1 x 12 fl oz large (355 ml) can'],
    ['2 x 12 fl oz large (355 ml)', 0.5, '1 x 12 fl oz large (355 ml)'],
    ['2 x 12 fl oz large (355 ml) chicken', 0.5, '1 x 12 fl oz large (355 ml) chicken'],
    ['1 x 12 fl oz large (about 2 cups) can', 2, '2 x 12 fl oz large (about 2 cups) cans'],
    ['1 x 12 fl oz large (about 2 cups)', 2, '2 x 12 fl oz large (about 4 cups)'],
    ['1 x 12 fl oz large (about 2 cups) chicken', 2, '2 x 12 fl oz large (about 4 cups) chicken'],
    ['2 x 12 fl oz large (about 2 cups) cans', 0.5, '1 x 12 fl oz large (about 2 cups) can'],
    ['2 x 12 fl oz large (about 2 cups)', 0.5, '1 x 12 fl oz large (about 1 cup)'],
    ['2 x 12 fl oz large (about 2 cups) chicken', 0.5, '1 x 12 fl oz large (about 1 cup) chicken'],
    ['1 x 12 fl oz large (2 tbsp) can', 2, '2 x 12 fl oz large (2 tbsp) cans'],
    ['1 x 12 fl oz large (2 tbsp)', 2, '2 x 12 fl oz large (2 tbsp)'],
    ['1 x 12 fl oz large (2 tbsp) chicken', 2, '2 x 12 fl oz large (2 tbsp) chicken'],
    ['2 x 12 fl oz large (2 tbsp) cans', 0.5, '1 x 12 fl oz large (2 tbsp) can'],
    ['2 x 12 fl oz large (2 tbsp)', 0.5, '1 x 12 fl oz large (2 tbsp)'],
    ['2 x 12 fl oz large (2 tbsp) chicken', 0.5, '1 x 12 fl oz large (2 tbsp) chicken'],
    ['1 x 12 fl oz large (drained) can', 2, '2 x 12 fl oz large (drained) cans'],
    ['1 x 12 fl oz large (drained)', 2, '2 x 12 fl oz large (drained)'],
    ['1 x 12 fl oz large (drained) chicken', 2, '2 x 12 fl oz large (drained) chicken'],
    ['2 x 12 fl oz large (drained) cans', 0.5, '1 x 12 fl oz large (drained) can'],
    ['2 x 12 fl oz large (drained)', 0.5, '1 x 12 fl oz large (drained)'],
    ['2 x 12 fl oz large (drained) chicken', 0.5, '1 x 12 fl oz large (drained) chicken'],
    ['12 fl oz x 1 can', 2, '12 fl oz x 2 cans'],
    ['12 fl oz x 1', 2, '12 fl oz x 2'],
    ['12 fl oz x 1 chicken', 2, '12 fl oz x 2 chicken'],
    ['12 fl oz x 2 cans', 0.5, '12 fl oz x 1 can'],
    ['12 fl oz x 2', 0.5, '12 fl oz x 1'],
    ['12 fl oz x 2 chicken', 0.5, '12 fl oz x 1 chicken'],
    ['1 x 12 fl oz/355 ml (12 oz) can', 2, '2 x 12 fl oz/355 ml (12 oz) cans'],
    ['1 x 12 fl oz/355 ml (12 oz)', 2, '2 x 12 fl oz/355 ml (12 oz)'],
    ['1 x 12 fl oz/355 ml (12 oz) chicken', 2, '2 x 12 fl oz/355 ml (12 oz) chicken'],
    ['2 x 12 fl oz/355 ml (12 oz) cans', 0.5, '1 x 12 fl oz/355 ml (12 oz) can'],
    ['2 x 12 fl oz/355 ml (12 oz)', 0.5, '1 x 12 fl oz/355 ml (12 oz)'],
    ['2 x 12 fl oz/355 ml (12 oz) chicken', 0.5, '1 x 12 fl oz/355 ml (12 oz) chicken'],
    ['1 x 12 fl oz/355 ml (about 2 cups) can', 2, '2 x 12 fl oz/355 ml (about 2 cups) cans'],
    ['1 x 12 fl oz/355 ml (about 2 cups)', 2, '2 x 12 fl oz/355 ml (about 4 cups)'],
    ['1 x 12 fl oz/355 ml (about 2 cups) chicken', 2, '2 x 12 fl oz/355 ml (about 4 cups) chicken'],
    ['2 x 12 fl oz/355 ml (about 2 cups) cans', 0.5, '1 x 12 fl oz/355 ml (about 2 cups) can'],
    ['2 x 12 fl oz/355 ml (about 2 cups)', 0.5, '1 x 12 fl oz/355 ml (about 1 cup)'],
    ['2 x 12 fl oz/355 ml (about 2 cups) chicken', 0.5, '1 x 12 fl oz/355 ml (about 1 cup) chicken'],
    ['1 x 12 fl oz/355 ml (2 tbsp) can', 2, '2 x 12 fl oz/355 ml (2 tbsp) cans'],
    ['1 x 12 fl oz/355 ml (2 tbsp)', 2, '2 x 12 fl oz/355 ml (2 tbsp)'],
    ['1 x 12 fl oz/355 ml (2 tbsp) chicken', 2, '2 x 12 fl oz/355 ml (2 tbsp) chicken'],
    ['2 x 12 fl oz/355 ml (2 tbsp) cans', 0.5, '1 x 12 fl oz/355 ml (2 tbsp) can'],
    ['2 x 12 fl oz/355 ml (2 tbsp)', 0.5, '1 x 12 fl oz/355 ml (2 tbsp)'],
    ['2 x 12 fl oz/355 ml (2 tbsp) chicken', 0.5, '1 x 12 fl oz/355 ml (2 tbsp) chicken'],
    ['1 x 12 fl oz/355 ml (drained) can', 2, '2 x 12 fl oz/355 ml (drained) cans'],
    ['1 x 12 fl oz/355 ml (drained)', 2, '2 x 12 fl oz/355 ml (drained)'],
    ['1 x 12 fl oz/355 ml (drained) chicken', 2, '2 x 12 fl oz/355 ml (drained) chicken'],
    ['2 x 12 fl oz/355 ml (drained) cans', 0.5, '1 x 12 fl oz/355 ml (drained) can'],
    ['2 x 12 fl oz/355 ml (drained)', 0.5, '1 x 12 fl oz/355 ml (drained)'],
    ['2 x 12 fl oz/355 ml (drained) chicken', 0.5, '1 x 12 fl oz/355 ml (drained) chicken'],
    ['1 x 12 fl oz/355 ml large (12 oz) can', 2, '2 x 12 fl oz/355 ml large (12 oz) cans'],
    ['1 x 12 fl oz/355 ml large (12 oz)', 2, '2 x 12 fl oz/355 ml large (12 oz)'],
    ['1 x 12 fl oz/355 ml large (12 oz) chicken', 2, '2 x 12 fl oz/355 ml large (12 oz) chicken'],
    ['2 x 12 fl oz/355 ml large (12 oz) cans', 0.5, '1 x 12 fl oz/355 ml large (12 oz) can'],
    ['2 x 12 fl oz/355 ml large (12 oz)', 0.5, '1 x 12 fl oz/355 ml large (12 oz)'],
    ['2 x 12 fl oz/355 ml large (12 oz) chicken', 0.5, '1 x 12 fl oz/355 ml large (12 oz) chicken'],
    ['1 x 12 fl oz/355 ml large (about 2 cups) can', 2, '2 x 12 fl oz/355 ml large (about 2 cups) cans'],
    ['1 x 12 fl oz/355 ml large (about 2 cups)', 2, '2 x 12 fl oz/355 ml large (about 4 cups)'],
    ['1 x 12 fl oz/355 ml large (about 2 cups) chicken', 2, '2 x 12 fl oz/355 ml large (about 4 cups) chicken'],
    ['2 x 12 fl oz/355 ml large (about 2 cups) cans', 0.5, '1 x 12 fl oz/355 ml large (about 2 cups) can'],
    ['2 x 12 fl oz/355 ml large (about 2 cups)', 0.5, '1 x 12 fl oz/355 ml large (about 1 cup)'],
    ['2 x 12 fl oz/355 ml large (about 2 cups) chicken', 0.5, '1 x 12 fl oz/355 ml large (about 1 cup) chicken'],
    ['1 x 12 fl oz/355 ml large (2 tbsp) can', 2, '2 x 12 fl oz/355 ml large (2 tbsp) cans'],
    ['1 x 12 fl oz/355 ml large (2 tbsp)', 2, '2 x 12 fl oz/355 ml large (2 tbsp)'],
    ['1 x 12 fl oz/355 ml large (2 tbsp) chicken', 2, '2 x 12 fl oz/355 ml large (2 tbsp) chicken'],
    ['2 x 12 fl oz/355 ml large (2 tbsp) cans', 0.5, '1 x 12 fl oz/355 ml large (2 tbsp) can'],
    ['2 x 12 fl oz/355 ml large (2 tbsp)', 0.5, '1 x 12 fl oz/355 ml large (2 tbsp)'],
    ['2 x 12 fl oz/355 ml large (2 tbsp) chicken', 0.5, '1 x 12 fl oz/355 ml large (2 tbsp) chicken'],
    ['1 x 12 fl oz/355 ml large (drained) can', 2, '2 x 12 fl oz/355 ml large (drained) cans'],
    ['1 x 12 fl oz/355 ml large (drained)', 2, '2 x 12 fl oz/355 ml large (drained)'],
    ['1 x 12 fl oz/355 ml large (drained) chicken', 2, '2 x 12 fl oz/355 ml large (drained) chicken'],
    ['2 x 12 fl oz/355 ml large (drained) cans', 0.5, '1 x 12 fl oz/355 ml large (drained) can'],
    ['2 x 12 fl oz/355 ml large (drained)', 0.5, '1 x 12 fl oz/355 ml large (drained)'],
    ['2 x 12 fl oz/355 ml large (drained) chicken', 0.5, '1 x 12 fl oz/355 ml large (drained) chicken'],
    ['12 fl oz/355 ml x 1 can', 2, '12 fl oz/355 ml x 2 cans'],
    ['12 fl oz/355 ml x 1', 2, '12 fl oz/355 ml x 2'],
    ['12 fl oz/355 ml x 1 chicken', 2, '12 fl oz/355 ml x 2 chicken'],
    ['12 fl oz/355 ml x 2 cans', 0.5, '12 fl oz/355 ml x 1 can'],
    ['12 fl oz/355 ml x 2', 0.5, '12 fl oz/355 ml x 1'],
    ['12 fl oz/355 ml x 2 chicken', 0.5, '12 fl oz/355 ml x 1 chicken'],
    ['1 x 12 fluid oz (355 ml) can', 2, '2 x 12 fluid oz (355 ml) cans'],
    ['1 x 12 fluid oz (355 ml)', 2, '2 x 12 fluid oz (355 ml)'],
    ['1 x 12 fluid oz (355 ml) chicken', 2, '2 x 12 fluid oz (355 ml) chicken'],
    ['2 x 12 fluid oz (355 ml) cans', 0.5, '1 x 12 fluid oz (355 ml) can'],
    ['2 x 12 fluid oz (355 ml)', 0.5, '1 x 12 fluid oz (355 ml)'],
    ['2 x 12 fluid oz (355 ml) chicken', 0.5, '1 x 12 fluid oz (355 ml) chicken'],
    ['1 x 12 fluid oz (about 2 cups) can', 2, '2 x 12 fluid oz (about 2 cups) cans'],
    ['1 x 12 fluid oz (about 2 cups)', 2, '2 x 12 fluid oz (about 4 cups)'],
    ['1 x 12 fluid oz (about 2 cups) chicken', 2, '2 x 12 fluid oz (about 4 cups) chicken'],
    ['2 x 12 fluid oz (about 2 cups) cans', 0.5, '1 x 12 fluid oz (about 2 cups) can'],
    ['2 x 12 fluid oz (about 2 cups)', 0.5, '1 x 12 fluid oz (about 1 cup)'],
    ['2 x 12 fluid oz (about 2 cups) chicken', 0.5, '1 x 12 fluid oz (about 1 cup) chicken'],
    ['1 x 12 fluid oz (2 tbsp) can', 2, '2 x 12 fluid oz (2 tbsp) cans'],
    ['1 x 12 fluid oz (2 tbsp)', 2, '2 x 12 fluid oz (2 tbsp)'],
    ['1 x 12 fluid oz (2 tbsp) chicken', 2, '2 x 12 fluid oz (2 tbsp) chicken'],
    ['2 x 12 fluid oz (2 tbsp) cans', 0.5, '1 x 12 fluid oz (2 tbsp) can'],
    ['2 x 12 fluid oz (2 tbsp)', 0.5, '1 x 12 fluid oz (2 tbsp)'],
    ['2 x 12 fluid oz (2 tbsp) chicken', 0.5, '1 x 12 fluid oz (2 tbsp) chicken'],
    ['1 x 12 fluid oz (drained) can', 2, '2 x 12 fluid oz (drained) cans'],
    ['1 x 12 fluid oz (drained)', 2, '2 x 12 fluid oz (drained)'],
    ['1 x 12 fluid oz (drained) chicken', 2, '2 x 12 fluid oz (drained) chicken'],
    ['2 x 12 fluid oz (drained) cans', 0.5, '1 x 12 fluid oz (drained) can'],
    ['2 x 12 fluid oz (drained)', 0.5, '1 x 12 fluid oz (drained)'],
    ['2 x 12 fluid oz (drained) chicken', 0.5, '1 x 12 fluid oz (drained) chicken'],
    ['1 x 12 fluid oz large (355 ml) can', 2, '2 x 12 fluid oz large (355 ml) cans'],
    ['1 x 12 fluid oz large (355 ml)', 2, '2 x 12 fluid oz large (355 ml)'],
    ['1 x 12 fluid oz large (355 ml) chicken', 2, '2 x 12 fluid oz large (355 ml) chicken'],
    ['2 x 12 fluid oz large (355 ml) cans', 0.5, '1 x 12 fluid oz large (355 ml) can'],
    ['2 x 12 fluid oz large (355 ml)', 0.5, '1 x 12 fluid oz large (355 ml)'],
    ['2 x 12 fluid oz large (355 ml) chicken', 0.5, '1 x 12 fluid oz large (355 ml) chicken'],
    ['1 x 12 fluid oz large (about 2 cups) can', 2, '2 x 12 fluid oz large (about 2 cups) cans'],
    ['1 x 12 fluid oz large (about 2 cups)', 2, '2 x 12 fluid oz large (about 4 cups)'],
    ['1 x 12 fluid oz large (about 2 cups) chicken', 2, '2 x 12 fluid oz large (about 4 cups) chicken'],
    ['2 x 12 fluid oz large (about 2 cups) cans', 0.5, '1 x 12 fluid oz large (about 2 cups) can'],
    ['2 x 12 fluid oz large (about 2 cups)', 0.5, '1 x 12 fluid oz large (about 1 cup)'],
    ['2 x 12 fluid oz large (about 2 cups) chicken', 0.5, '1 x 12 fluid oz large (about 1 cup) chicken'],
    ['1 x 12 fluid oz large (2 tbsp) can', 2, '2 x 12 fluid oz large (2 tbsp) cans'],
    ['1 x 12 fluid oz large (2 tbsp)', 2, '2 x 12 fluid oz large (2 tbsp)'],
    ['1 x 12 fluid oz large (2 tbsp) chicken', 2, '2 x 12 fluid oz large (2 tbsp) chicken'],
    ['2 x 12 fluid oz large (2 tbsp) cans', 0.5, '1 x 12 fluid oz large (2 tbsp) can'],
    ['2 x 12 fluid oz large (2 tbsp)', 0.5, '1 x 12 fluid oz large (2 tbsp)'],
    ['2 x 12 fluid oz large (2 tbsp) chicken', 0.5, '1 x 12 fluid oz large (2 tbsp) chicken'],
    ['1 x 12 fluid oz large (drained) can', 2, '2 x 12 fluid oz large (drained) cans'],
    ['1 x 12 fluid oz large (drained)', 2, '2 x 12 fluid oz large (drained)'],
    ['1 x 12 fluid oz large (drained) chicken', 2, '2 x 12 fluid oz large (drained) chicken'],
    ['2 x 12 fluid oz large (drained) cans', 0.5, '1 x 12 fluid oz large (drained) can'],
    ['2 x 12 fluid oz large (drained)', 0.5, '1 x 12 fluid oz large (drained)'],
    ['2 x 12 fluid oz large (drained) chicken', 0.5, '1 x 12 fluid oz large (drained) chicken'],
    ['12 fluid oz x 1 can', 2, '12 fluid oz x 2 cans'],
    ['12 fluid oz x 1', 2, '12 fluid oz x 2'],
    ['12 fluid oz x 1 chicken', 2, '12 fluid oz x 2 chicken'],
    ['12 fluid oz x 2 cans', 0.5, '12 fluid oz x 1 can'],
    ['12 fluid oz x 2', 0.5, '12 fluid oz x 1'],
    ['12 fluid oz x 2 chicken', 0.5, '12 fluid oz x 1 chicken'],
    ['1 x 8 fluid ounces (225 g) can', 2, '2 x 8 fluid ounces (225 g) cans'],
    ['1 x 8 fluid ounces (225 g)', 2, '2 x 8 fluid ounces (225 g)'],
    ['1 x 8 fluid ounces (225 g) chicken', 2, '2 x 8 fluid ounces (225 g) chicken'],
    ['2 x 8 fluid ounces (225 g) cans', 0.5, '1 x 8 fluid ounces (225 g) can'],
    ['2 x 8 fluid ounces (225 g)', 0.5, '1 x 8 fluid ounces (225 g)'],
    ['2 x 8 fluid ounces (225 g) chicken', 0.5, '1 x 8 fluid ounces (225 g) chicken'],
    ['1 x 8 fluid ounces (about 2 cups) can', 2, '2 x 8 fluid ounces (about 2 cups) cans'],
    ['1 x 8 fluid ounces (about 2 cups)', 2, '2 x 8 fluid ounces (about 4 cups)'],
    ['1 x 8 fluid ounces (about 2 cups) chicken', 2, '2 x 8 fluid ounces (about 4 cups) chicken'],
    ['2 x 8 fluid ounces (about 2 cups) cans', 0.5, '1 x 8 fluid ounces (about 2 cups) can'],
    ['2 x 8 fluid ounces (about 2 cups)', 0.5, '1 x 8 fluid ounces (about 1 cup)'],
    ['2 x 8 fluid ounces (about 2 cups) chicken', 0.5, '1 x 8 fluid ounces (about 1 cup) chicken'],
    ['1 x 8 fluid ounces (2 tbsp) can', 2, '2 x 8 fluid ounces (2 tbsp) cans'],
    ['1 x 8 fluid ounces (2 tbsp)', 2, '2 x 8 fluid ounces (2 tbsp)'],
    ['1 x 8 fluid ounces (2 tbsp) chicken', 2, '2 x 8 fluid ounces (2 tbsp) chicken'],
    ['2 x 8 fluid ounces (2 tbsp) cans', 0.5, '1 x 8 fluid ounces (2 tbsp) can'],
    ['2 x 8 fluid ounces (2 tbsp)', 0.5, '1 x 8 fluid ounces (2 tbsp)'],
    ['2 x 8 fluid ounces (2 tbsp) chicken', 0.5, '1 x 8 fluid ounces (2 tbsp) chicken'],
    ['1 x 8 fluid ounces (drained) can', 2, '2 x 8 fluid ounces (drained) cans'],
    ['1 x 8 fluid ounces (drained)', 2, '2 x 8 fluid ounces (drained)'],
    ['1 x 8 fluid ounces (drained) chicken', 2, '2 x 8 fluid ounces (drained) chicken'],
    ['2 x 8 fluid ounces (drained) cans', 0.5, '1 x 8 fluid ounces (drained) can'],
    ['2 x 8 fluid ounces (drained)', 0.5, '1 x 8 fluid ounces (drained)'],
    ['2 x 8 fluid ounces (drained) chicken', 0.5, '1 x 8 fluid ounces (drained) chicken'],
    ['1 x 8 fluid ounces large (225 g) can', 2, '2 x 8 fluid ounces large (225 g) cans'],
    ['1 x 8 fluid ounces large (225 g)', 2, '2 x 8 fluid ounces large (225 g)'],
    ['1 x 8 fluid ounces large (225 g) chicken', 2, '2 x 8 fluid ounces large (225 g) chicken'],
    ['2 x 8 fluid ounces large (225 g) cans', 0.5, '1 x 8 fluid ounces large (225 g) can'],
    ['2 x 8 fluid ounces large (225 g)', 0.5, '1 x 8 fluid ounces large (225 g)'],
    ['2 x 8 fluid ounces large (225 g) chicken', 0.5, '1 x 8 fluid ounces large (225 g) chicken'],
    ['1 x 8 fluid ounces large (about 2 cups) can', 2, '2 x 8 fluid ounces large (about 2 cups) cans'],
    ['1 x 8 fluid ounces large (about 2 cups)', 2, '2 x 8 fluid ounces large (about 4 cups)'],
    ['1 x 8 fluid ounces large (about 2 cups) chicken', 2, '2 x 8 fluid ounces large (about 4 cups) chicken'],
    ['2 x 8 fluid ounces large (about 2 cups) cans', 0.5, '1 x 8 fluid ounces large (about 2 cups) can'],
    ['2 x 8 fluid ounces large (about 2 cups)', 0.5, '1 x 8 fluid ounces large (about 1 cup)'],
    ['2 x 8 fluid ounces large (about 2 cups) chicken', 0.5, '1 x 8 fluid ounces large (about 1 cup) chicken'],
    ['1 x 8 fluid ounces large (2 tbsp) can', 2, '2 x 8 fluid ounces large (2 tbsp) cans'],
    ['1 x 8 fluid ounces large (2 tbsp)', 2, '2 x 8 fluid ounces large (2 tbsp)'],
    ['1 x 8 fluid ounces large (2 tbsp) chicken', 2, '2 x 8 fluid ounces large (2 tbsp) chicken'],
    ['2 x 8 fluid ounces large (2 tbsp) cans', 0.5, '1 x 8 fluid ounces large (2 tbsp) can'],
    ['2 x 8 fluid ounces large (2 tbsp)', 0.5, '1 x 8 fluid ounces large (2 tbsp)'],
    ['2 x 8 fluid ounces large (2 tbsp) chicken', 0.5, '1 x 8 fluid ounces large (2 tbsp) chicken'],
    ['1 x 8 fluid ounces large (drained) can', 2, '2 x 8 fluid ounces large (drained) cans'],
    ['1 x 8 fluid ounces large (drained)', 2, '2 x 8 fluid ounces large (drained)'],
    ['1 x 8 fluid ounces large (drained) chicken', 2, '2 x 8 fluid ounces large (drained) chicken'],
    ['2 x 8 fluid ounces large (drained) cans', 0.5, '1 x 8 fluid ounces large (drained) can'],
    ['2 x 8 fluid ounces large (drained)', 0.5, '1 x 8 fluid ounces large (drained)'],
    ['2 x 8 fluid ounces large (drained) chicken', 0.5, '1 x 8 fluid ounces large (drained) chicken'],
    ['8 fluid ounces x 1 can', 2, '8 fluid ounces x 2 cans'],
    ['8 fluid ounces x 1', 2, '8 fluid ounces x 2'],
    ['8 fluid ounces x 1 chicken', 2, '8 fluid ounces x 2 chicken'],
    ['8 fluid ounces x 2 cans', 0.5, '8 fluid ounces x 1 can'],
    ['8 fluid ounces x 2', 0.5, '8 fluid ounces x 1'],
    ['8 fluid ounces x 2 chicken', 0.5, '8 fluid ounces x 1 chicken'],
    // The review's other inputs.
    ['1 400 g / 14 oz (2 cups) can', 2, '2 400 g / 14 oz (2 cups) cans'],
    ['2 400g/14oz (about 4 cups) cans', 0.5, '1 400g/14oz (about 4 cups) can'],
    ['1 400g/14oz (14 oz) can', 2, '2 400g/14oz (14 oz) cans'],
    // "fl oz" behind a count is a pack size like "oz" with no bracket too ("1 12 oz can", "1 12 oz cola").
    ['1 12 fl oz can', 2, '2 12 fl oz cans'],
    ['1 12 oz cola', 2, '2 12 oz cola'],
    ['1 12 fl oz cola', 2, '2 12 fl oz cola'],
    // Third review: "fluid oz" and "fluid ounces" with no count are a size like "fl oz" and "ounces".
    ['8 fluid oz (240 ml) can', 2, '16 fluid oz (480 ml) can'],
    ['8 fluid ounces (225 g) can', 2, '16 fluid ounces (450 g) can'],
    ['8 fl ounces (225 g) can', 2, '16 fl ounces (450 g) can'],
    ['1 12 fluid oz can', 2, '2 12 fluid oz cans'],
    // Third review: a size word between the size and its bracket.
    ['1 400g large (14 oz) chicken', 2, '2 800g large (28 oz) chicken'],
    ['1 14 oz large (400g) chicken', 2, '2 28 oz large (800g) chicken'],
    ['1 400g large (14 oz) can', 2, '2 400g large (14 oz) cans'],
    ['1 400g large tin', 2, '2 400g large tins'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});


// Third office review of #82: only "fl oz", "fl. oz", "fluid oz" and "fluid ounces" are read as a size. Words that start
// with "fl" ("flour", "floret", "fluid", "flat", "flakes") are not units, after a count or after a size: every row is
// what the code gave before "fl oz" was read.
test('a word that starts with fl is not a unit', () => {
  for (const [text, factor, want] of [

    ['1 flour tortillas', 2, '2 flour tortillas'],
    ['1 6 flour tortillas', 2, '2 12 flour tortillas'],
    ['1 400g flour tortillas', 2, '2 400g flour tortillas'],
    ['1 14 oz flour tortillas', 2, '2 14 oz flour tortillas'],
    ['1 large flour tortillas', 2, '2 large flour tortillas'],
    ['1 400g (14 oz) flour tortillas', 2, '2 800g (28 oz) flour tortillas'],
    ['2 flour tortillas', 0.5, '1 flour tortillas'],
    ['2 6 flour tortillas', 0.5, '1 3 flour tortillas'],
    ['2 400g flour tortillas', 0.5, '1 400g flour tortillas'],
    ['2 14 oz flour tortillas', 0.5, '1 14 oz flour tortillas'],
    ['2 large flour tortillas', 0.5, '1 large flour tortillas'],
    ['2 400g (14 oz) flour tortillas', 0.5, '1 200g (7 oz) flour tortillas'],
    ['1 floret heads', 2, '2 floret heads'],
    ['1 6 floret heads', 2, '2 12 floret heads'],
    ['1 400g floret heads', 2, '2 400g floret heads'],
    ['1 14 oz floret heads', 2, '2 14 oz floret heads'],
    ['1 large floret heads', 2, '2 large floret heads'],
    ['1 400g (14 oz) floret heads', 2, '2 800g (28 oz) floret heads'],
    ['2 floret heads', 0.5, '1 floret heads'],
    ['2 6 floret heads', 0.5, '1 3 floret heads'],
    ['2 400g floret heads', 0.5, '1 400g floret heads'],
    ['2 14 oz floret heads', 0.5, '1 14 oz floret heads'],
    ['2 large floret heads', 0.5, '1 large floret heads'],
    ['2 400g (14 oz) floret heads', 0.5, '1 200g (7 oz) floret heads'],
    ['1 fluid', 2, '2 fluid'],
    ['1 6 fluid', 2, '2 12 fluid'],
    ['1 400g fluid', 2, '2 400g fluid'],
    ['1 14 oz fluid', 2, '2 14 oz fluid'],
    ['1 large fluid', 2, '2 large fluid'],
    ['1 400g (14 oz) fluid', 2, '2 800g (28 oz) fluid'],
    ['2 fluid', 0.5, '1 fluid'],
    ['2 6 fluid', 0.5, '1 3 fluid'],
    ['2 400g fluid', 0.5, '1 400g fluid'],
    ['2 14 oz fluid', 0.5, '1 14 oz fluid'],
    ['2 large fluid', 0.5, '1 large fluid'],
    ['2 400g (14 oz) fluid', 0.5, '1 200g (7 oz) fluid'],
    ['1 flat breads', 2, '2 flat breads'],
    ['1 6 flat breads', 2, '2 12 flat breads'],
    ['1 400g flat breads', 2, '2 400g flat breads'],
    ['1 14 oz flat breads', 2, '2 14 oz flat breads'],
    ['1 large flat breads', 2, '2 large flat breads'],
    ['1 400g (14 oz) flat breads', 2, '2 800g (28 oz) flat breads'],
    ['2 flat breads', 0.5, '1 flat breads'],
    ['2 6 flat breads', 0.5, '1 3 flat breads'],
    ['2 400g flat breads', 0.5, '1 400g flat breads'],
    ['2 14 oz flat breads', 0.5, '1 14 oz flat breads'],
    ['2 large flat breads', 0.5, '1 large flat breads'],
    ['2 400g (14 oz) flat breads', 0.5, '1 200g (7 oz) flat breads'],
    ['1 flakes', 2, '2 flakes'],
    ['1 6 flakes', 2, '2 12 flakes'],
    ['1 400g flakes', 2, '2 400g flakes'],
    ['1 14 oz flakes', 2, '2 14 oz flakes'],
    ['1 large flakes', 2, '2 large flakes'],
    ['1 400g (14 oz) flakes', 2, '2 800g (28 oz) flakes'],
    ['2 flakes', 0.5, '1 flakes'],
    ['2 6 flakes', 0.5, '1 3 flakes'],
    ['2 400g flakes', 0.5, '1 400g flakes'],
    ['2 14 oz flakes', 0.5, '1 14 oz flakes'],
    ['2 large flakes', 0.5, '1 large flakes'],
    ['2 400g (14 oz) flakes', 0.5, '1 200g (7 oz) flakes'],
    // The review's inputs.
    ['2 6 flour tortillas', 0.5, '1 3 flour tortillas'],
    ['1 6 floret heads', 2, '2 12 floret heads'],
    ['2 flour tortillas', 0.5, '1 flour tortillas'],
    ['2 large flour tortillas', 0.5, '1 large flour tortillas'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Fourth office review of #82: an "x" pack follows the same rule as a pack size behind a count. With a container after
// its bracket, the size and the whole bracket stay and the container agrees. A size before "x" and its count is read
// with the same reader, so "fl oz" and "fluid oz" work like "oz"; and "fl"/"fluid" ignore case.
test('an x pack keeps its whole bracket before a container; fl oz before x is one size', () => {
  for (const [text, factor, want] of [
    ['2 x 400g (about 2 cups) cans', 0.5, '1 x 400g (about 2 cups) can'],
    ['1 x 12 fl oz (355 ml) can', 2, '2 x 12 fl oz (355 ml) cans'],
    ['2 x 400g (2 tbsp) cans', 0.5, '1 x 400g (2 tbsp) can'],
    ['2 x 400g (14 oz) cans', 0.5, '1 x 400g (14 oz) can'],
    ['2 x 400g (drained) cans', 0.5, '1 x 400g (drained) can'],
    ['12 oz x 2', 2, '12 oz x 4'],
    ['12 fl oz x 2', 2, '12 fl oz x 4'],
    ['12 fluid oz x 2', 2, '12 fluid oz x 4'],
    ['8 FLUID OZ (240 ml) can', 2, '16 FLUID OZ (480 ml) can'],
    ['8 FL OZ (240 ml) can', 2, '16 FL OZ (480 ml) can'],
    ['8 Fluid Ounces (225 g) can', 2, '16 Fluid Ounces (450 g) can'],
    // Self-review around the same rule.
    ['2 x 400-450g (about 2 cups) cans', 0.5, '1 x 400-450g (about 2 cups) can'],
    ['1 400-450g (14-16 oz) can', 2, '2 400-450g (14-16 oz) cans'],
    ['1 400g (approx. 2 cups) can', 2, '2 400g (approx. 2 cups) cans'],
    ['1 400G (14 OZ) CAN', 2, '2 400G (14 OZ) CANS'],
    ['2 x 12 Fl. Oz (355 ml) cans', 0.5, '1 x 12 Fl. Oz (355 ml) can'],
    ['12 FL OZ x 2', 2, '12 FL OZ x 4'],
    ['2 × 400g (about 2 cups) cans', 0.5, '1 × 400g (about 2 cups) can'],
    ['2 X 400g (14 oz) cans', 0.5, '1 X 400g (14 oz) can'],
    ['2 X 400g cans', 0.5, '1 X 400g can'],
    ['400g X 2', 2, '400g X 4'],
    ['2 x large 800g (28 oz) cans', 0.5, '1 x large 800g (28 oz) can'],
    // A total in an "x" pack's bracket still scales.
    ['2 x 400g (2 cups, 800g total) cans', 0.5, '1 x 400g (2 cups, 400g total) can'],
    ['2 400g (800g total) cans', 0.5, '1 400g (400g total) can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Issue #86, 1: a total in an "x" pack's bracket is the whole amount, so it scales wherever it sits in the bracket
// ("2 x 400g (800g total) cans", "2 x 400g (2 cups, 800g total) cans"), as it does after the container and without the
// "x". The size and the bracket's other parts stay with the pack.
test('a total that comes first in an x pack\'s bracket scales', () => {
  for (const [text, factor, want] of [
    ['2 x 400g (800g total) cans', 0.5, '1 x 400g (400g total) can'],
    ['1 x 400g (400g total) can', 2, '2 x 400g (800g total) cans'],
    ['2 x 400g (800g total)', 0.5, '1 x 400g (400g total)'],
    ['1 x 400g (400g total)', 3, '3 x 400g (1200g total)'],
    ['2 X 400g (800g total) cans', 0.5, '1 X 400g (400g total) can'],
    ['2 × 400g (800g total) cans', 0.5, '1 × 400g (400g total) can'],
    ['2 x 400 g (800 g in all) tins', 0.5, '1 x 400 g (400 g in all) tin'],
    ['2 x 400g/14oz (800g total) cans', 0.5, '1 x 400g/14oz (400g total) can'],
    ['2 x 14-ounce (28 ounces total) cans', 0.5, '1 x 14-ounce (14 ounces total) can'],
    ['2 x 12 fl oz (24 fl oz combined) cans', 0.5, '1 x 12 fl oz (12 fl oz combined) can'],
    ['2 x large 400g (800g total) tins', 0.5, '1 x large 400g (400g total) tin'],
    ['2 x 400g (about 800g total) cans', 0.5, '1 x 400g (about 400g total) can'],
    ['2 x 400g (800g total) cans of tomatoes', 0.5, '1 x 400g (400g total) can of tomatoes'],
    // The bracket's other parts stay with the pack, in either order.
    ['2 x 400g (800g total, 2 cups) cans', 0.5, '1 x 400g (400g total, 2 cups) can'],
    ['2 x 400g (2 cups, 800g total) cans', 0.5, '1 x 400g (2 cups, 400g total) can'],
    ['2 x 400g (800g total; 14 oz) cans', 0.5, '1 x 400g (400g total; 14 oz) can'],
    // Unchanged: the total after the container, and without the "x".
    ['2 x 400g cans (800g total)', 0.5, '1 x 400g can (400g total)'],
    ['2 400g (800g total) cans', 0.5, '1 400g (400g total) can'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Issue #86, 2: the second half of a dual pack size may be a fraction ("400g/14½oz", "400g/14 1/2 oz"), as the first
// half and a decimal ("400g/14.5oz") may. It is still one pack size behind a count, so it stays.
test('a dual pack size with a fraction in its second half stays the size of one pack', () => {
  for (const [text, factor, want] of [
    ['1 400g/14½oz can', 2, '2 400g/14½oz cans'],
    ['1 400g/14½ oz can', 2, '2 400g/14½ oz cans'],
    ['1 400g/14 ½ oz can', 2, '2 400g/14 ½ oz cans'],
    ['1 400g/14 1/2 oz can', 2, '2 400g/14 1/2 oz cans'],
    ['1 400 g / 14 1/2 oz can', 2, '2 400 g / 14 1/2 oz cans'],
    ['2 400g/14½oz cans', 0.5, '1 400g/14½oz can'],
    ['2 400g/14 1/2 oz tins', 0.5, '1 400g/14 1/2 oz tin'],
    ['1 400g/14½-ounce can', 2, '2 400g/14½-ounce cans'],
    ['1 large 400g/14½oz can', 2, '2 large 400g/14½oz cans'],
    ['1 400g/14½oz (about 2 cups) can', 2, '2 400g/14½oz (about 2 cups) cans'],
    ['1 1kg/2¼lb bag', 2, '2 1kg/2¼lb bags'],
    ['1 1kg/2 1/4 lb bag', 2, '2 1kg/2 1/4 lb bags'],
    // Already a pack size: a decimal second half and a fraction first half.
    ['1 400g/14.5oz can', 2, '2 400g/14.5oz cans'],
    ['1 14½ oz/400g can', 2, '2 14½ oz/400g cans'],
    // In an "x" pack and before an "x" count.
    ['2 x 400g/14½oz cans', 0.5, '1 x 400g/14½oz can'],
    ['400g/14½oz x 2', 2, '400g/14½oz x 4'],
    // With no count, or no container, it is a measure and scales.
    ['400g/14½oz', 2, '800g/29oz'],
    ['1 400g/14½oz', 2, '2 800g/29oz'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Issue #86, 3: a count word written in capitals keeps its capitals when it agrees with the count ("1 CAN" doubled is
// "2 CANS", not "2 Cans"). A capital first letter still stays a capital first letter.
test('a count word in capitals stays in capitals when it agrees', () => {
  for (const [text, factor, want] of [
    ['1 CAN', 2, '2 CANS'],
    ['2 CANS', 0.5, '1 CAN'],
    ['1 BUNCH', 2, '2 BUNCHES'],
    ['3 PINCHES', 1 / 3, '1 PINCH'],
    ['1 LARGE ONION', 2, '2 LARGE ONIONS'],
    ['2 CLOVES GARLIC', 0.5, '1 CLOVE GARLIC'],
    ['1 400G CAN', 2, '2 400G CANS'],
    ['1 400G (14 OZ) CAN', 2, '2 400G (14 OZ) CANS'],
    ['2 (400G) TINS', 0.5, '1 (400G) TIN'],
    ['2 X 400G TINS', 0.5, '1 X 400G TIN'],
    ['2 CANS (400G EACH)', 0.5, '1 CAN (400G EACH)'],
    ['1 BAG (500G TOTAL) BLOCK', 2, '2 BAGS (1000G TOTAL) BLOCKS'],
    ['2 CANS.', 0.5, '1 CAN.'],
    // Unchanged: a capital first letter, and lower case.
    ['1 Can', 2, '2 Cans'],
    ['2 Cans', 0.5, '1 Can'],
    ['1 can', 2, '2 cans'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Issue #86, 5: a size word may be written with a hyphen or a prefix ("x-large", "xx-large", "extra-large", "extra
// large", "medium-large"). Like "large", it may sit between the count and the word that agrees with it.
test('a hyphenated or prefixed size word lets the count word agree', () => {
  for (const [text, factor, want] of [
    ['1 x-large egg', 2, '2 x-large eggs'],
    ['2 x-large eggs', 0.5, '1 x-large egg'],
    ['1 X-Large Egg', 2, '2 X-Large Eggs'],
    ['2 xx-large eggs', 0.5, '1 xx-large egg'],
    ['1 extra-large egg', 2, '2 extra-large eggs'],
    ['1 extra large egg', 2, '2 extra large eggs'],
    ['2 extra large onions', 0.5, '1 extra large onion'],
    ['1 medium-large onion', 2, '2 medium-large onions'],
    ['1 extra-large 400g can', 2, '2 extra-large 400g cans'],
    ['1 400g extra-large tin', 2, '2 400g extra-large tins'],
    ['2 x extra-large 800g tins', 0.5, '1 x extra-large 800g tin'],
    ['1 extra-large (28 oz) can', 2, '2 extra-large (28 oz) cans'],
    ['1 x-large (28 oz) can', 2, '2 x-large (28 oz) cans'],
    // Unchanged: a hyphenated word that is not a size word.
    ['1 large-ish onion', 2, '2 large-ish onion'],
    ['2 x large eggs', 0.5, '1 x large eggs'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

// Issue #86, 5a (real input: "2 whole garlic bulbs" in a recipe read "1 whole garlic bulbs" at ½): one word may sit
// between the count (and its size words) and the word that agrees with it, when that word is a container or a part
// the module counts (bulb, clove, sprig, stalk, can, tin, …; not head) and it ends the amount or "of" follows it. A food that is
// counted itself (lemon, onion, egg, tortilla) does not reach past a word, so "1 squeeze lemon" stays as written.
test('a count word one word after the count agrees when it is a container or part and ends the amount', () => {
  for (const [text, factor, want] of [
    ['2 whole garlic bulbs', 0.5, '1 whole garlic bulb'],
    ['2 whole garlic bulbs', 1.5, '3 whole garlic bulbs'],
    ['1 whole garlic bulb', 2, '2 whole garlic bulbs'],
    ['2 garlic bulbs', 0.5, '1 garlic bulb'],
    ['1 large garlic bulb', 3, '3 large garlic bulbs'],
    ['2 small garlic cloves', 0.5, '1 small garlic clove'],
    ['1 garlic clove, minced', 2, '2 garlic cloves, minced'],
    ['2 garlic cloves, minced', 0.5, '1 garlic clove, minced'],
    ['3 thyme sprigs; leaves only', 1 / 3, '1 thyme sprig; leaves only'],
    ['1 celery stalk.', 2, '2 celery stalks.'],
    ['1 tomato can of passata', 2, '2 tomato cans of passata'],
    ['2 large coconut tins of milk', 0.5, '1 large coconut tin of milk'],
    ['1 WHOLE GARLIC BULB', 2, '2 WHOLE GARLIC BULBS'],
    ['1 Garlic Bulb', 2, '2 Garlic Bulbs'],
    // Unchanged: the word after it does not end the amount, it is a food counted itself, or the first word is a unit.
    ['1 garlic bulb half', 2, '2 garlic bulb half'],
    ['1 squeeze lemon', 2, '2 squeeze lemon'],
    ['1 squeeze lime, to serve', 2, '2 squeeze lime, to serve'],
    ['2 flour tortillas', 0.5, '1 flour tortillas'],
    ['1 tbsp garlic cloves', 2, '2 tbsp garlic cloves'],
    ['100 g garlic cloves', 0.5, '50 g garlic cloves'],
    ['2 cans tomatoes', 0.5, '1 can tomatoes'],
  ]) assert.equal(scaleAmount(text, factor).amount, want, `${text} at ${factor}`);
});

test('a word before the spoon or cup changes no rounding: eighths under one stay', () => {
  for (const [amount, factor, want] of [
    ['3/4 heaped tsp', 0.5, '3/8 heaped tsp'], ['¾ level cup', 0.5, '⅜ level cup'], ['3/4 scant cup', 0.5, '3/8 scant cup'],
    ['3/4 tsp', 0.5, '3/8 tsp'], ['3 heaped tsp', 0.65, 'about 2 heaped tsp'], ['3/4 large onion', 0.5, 'about 1/2 large onion'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, amount);
});

test('a weight or volume written out is as exact as its short form', () => {
  for (const [amount, factor, want] of [
    ['10 fl oz', 0.65, '6.5 fl oz'], ['1 fl oz', 0.65, '0.65 fl oz'], ['10 fluid ounces', 0.65, '6.5 fluid ounces'],
    ['10 ounces', 0.65, '6.5 ounces'], ['1 ounce', 0.65, '0.65 ounce'], ['11 milligrams', 0.65, '7.15 milligrams'],
    ['751 milligrams', 0.65, '488 milligrams'], ['1 1/2 ounces', 0.5, '3/4 ounces'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, amount);
});

test('a word before a weight, volume or length changes no rounding: it stays exact', () => {
  for (const [amount, factor, want] of [
    ['1 generous oz', 0.65, '0.65 generous oz'], ['1 generous fl oz', 0.65, '0.65 generous fl oz'], ['11 level ml', 0.65, '7.15 level ml'], ['7 generous cm', 0.65, '4.55 generous cm'],
    ['3 generous onions', 0.65, 'about 2 generous onions'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, amount);
});

// The word stands between the number and its unit and changes nothing else: brackets, packs and plurals too.
test('an amount with a word before its unit scales as the same amount without it', () => {
  const units = ['g', 'lb', 'oz', 'fl oz', 'ounces', 'ml', 'cm'];
  const tails = ['', ' can', ' (450 g) can', ' (450 g)', ', chopped', ' tin of tomatoes', ' (2 cups)', ' piece', ' / 200 g'];
  for (const n of ['1', '2', '1.5', '3/4', '2-3']) for (const u of units) for (const t of tails) for (const k of [0.5, 0.65, 2, 3]) {
    const plain = scaleAmount(`${n} ${u}${t}`, k).amount;
    const word = scaleAmount(`${n} generous ${u}${t}`, k).amount;
    assert.equal(word.replace(' generous', ''), plain, `${n} generous ${u}${t} x ${k}`);
  }
});
