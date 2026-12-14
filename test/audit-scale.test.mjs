// Serving scaling, read the way a cook writes amounts: a hyphenated mixed number, "and a half", a piece of a
// stated length, and a range with a decimal comma. Each test failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumber, scaleAmount } from '../lib/scale.mjs';
import { parseMeasure, purchaseList } from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const recipe = (id, serves, ingredients) => ({
  id, title: id, serves, components: [{ name: 'Main', steps: [], ingredients }],
});
const ing = (item, key, amount) => ({ item, key, amount, basis: 'spoken' });
const adults = (n) => ({ ...defaultProfile(), people: { ...defaultProfile().people, adult: n } });
const item = (p, key) => p.groups.flatMap((g) => g.items).find((it) => it.key === key);

// "1-1/2 cups" is the US way of writing 1 1/2 cups. Read as the range 1 to 1/2 it doubled to "2-1 cup".
test('a hyphenated mixed number is one number, not a range', () => {
  assert.deepEqual(parseNumber('1-1/2'), { value: 1.5, style: 'fraction', comma: false });
  assert.equal(parseNumber('1-3/2'), null); // not a proper fraction: no number
  for (const [amount, factor, want] of [
    ['1-1/2 cups', 2, '3 cups'],
    ['1-1/2 cups', 0.5, '3/4 cup'],
    ['2-1/2 lb', 2, '5 lb'],
    ['1-1/2 to 2 cups', 2, '3 to 4 cups'],
    // Still ranges.
    ['1/2-3/4 cup', 2, '1-1 1/2 cups'],
    ['2-3 cups', 2, '4-6 cups'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
  const m = parseMeasure('1-1/2 cups');
  assert.equal(m?.lo, 1.5);
  assert.equal(m?.hi, 1.5);
  assert.equal(m?.unit, 'cup');
  const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', '1-1/2 cups')])], adults(4));
  assert.equal(item(p, 'rice').amount, '3 cups');
});

// "1 and a half cups" doubled to "2 and a half cups": only the 1 scaled. Spoken amounts stay as written.
test('a number followed by "and" and words is speech, kept as written', () => {
  for (const amount of ['1 and a half cups', '2 and a bit tbsp', '1 and one half cups']) {
    const r = scaleAmount(amount, 2);
    assert.equal(r.amount, amount);
    assert.equal(r.reason, 'words');
  }
  const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', '1 and a half cups')])], adults(4));
  assert.equal(item(p, 'rice').sources[0].status, 'words');
  assert.equal(item(p, 'rice').amount, '1 and a half cups');
});

// "1 2-inch piece of ginger" doubled to "2 4-inch piece": four times the ginger. The length is the size of one piece.
test('a length after a count is the size of one piece and stays', () => {
  for (const [amount, factor, want] of [
    ['1 2-inch piece of ginger', 2, '2 2-inch pieces of ginger'],
    ['2 2-inch pieces of ginger', 0.5, '1 2-inch piece of ginger'],
    ['1 5 cm piece ginger', 2, '2 5 cm pieces ginger'],
    // With no count, the length is the amount.
    ['2-inch piece of ginger', 2, '4-inch piece of ginger'],
    ['3 cm ginger', 2, '6 cm ginger'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
});

// Both ends of a range are written alike: "0.5–0,75 dl" mixed a point and a comma, "½–3/4" a glyph and a slash.
test('both ends of a range share one way of writing the number', () => {
  for (const [amount, factor, want] of [
    ['1–1,5 dl', 0.5, '0,5–0,75 dl'],
    ['1,5–2 dl', 0.65, '0,98–1,3 dl'],
    ['1–1.5 cups', 0.5, '0.5–0.75 cup'],
    ['1–1 1/2 cups', 0.5, '1/2–3/4 cup'],
    // Unchanged.
    ['1/2–1', 0.5, '1/4–1/2'],
    ['½–1 tsp', 0.5, '¼–½ tsp'],
    ['2-3', 1.5, '3-4½'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
});
