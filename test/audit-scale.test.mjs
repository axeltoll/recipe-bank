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

// "1–1/2 cups" with an en dash, and "1-½ cups" with any dash, are 1½ cups. Read as a range they doubled to "2–1 cup".
test('a mixed number may be joined by any dash, and the fraction may be a glyph', () => {
  for (const dash of ['-', '–', '—']) {
    for (const fraction of ['1/2', '½']) {
      const amount = `1${dash}${fraction} cups`;
      assert.equal(parseNumber(`1${dash}${fraction}`)?.value, 1.5, amount);
      assert.equal(scaleAmount(amount, 2).amount, '3 cups', amount);
      const m = parseMeasure(amount);
      assert.deepEqual([m?.lo, m?.hi, m?.unit], [1.5, 1.5, 'cup'], amount);
    }
  }
  assert.equal(scaleAmount('1–½ to 2 cups', 2).amount, '3 to 4 cups');
  // Still ranges: the second number is not a fraction, or the first one is.
  assert.equal(scaleAmount('1–1½ cups', 2).amount, '2–3 cups');
  assert.equal(scaleAmount('½–1 cup', 2).amount, '1–2 cups');
  assert.equal(scaleAmount('1/2–1', 2).amount, '1–2');
});

test('a range that goes down stays as written', () => {
  for (const amount of ['3–2 cups', '3 to 2 cups', '1 – 1/2 cups', '2-1 1/2 cups']) {
    const r = scaleAmount(amount, 2);
    assert.deepEqual([r.amount, r.scaled], [amount, false], amount);
    assert.equal(parseMeasure(amount), null, amount);
  }
});

// "1 cup and a half" doubled to "2 cups and a half": only the 1 scaled.
test('"and a half" after the unit is speech, kept as written', () => {
  for (const amount of ['1 cup and a half', '2 cups and a quarter', '1 cup and one half', '1 tbsp and a bit', '2 cups and half a cup']) {
    const r = scaleAmount(amount, 2);
    assert.deepEqual([r.amount, r.reason], [amount, 'words'], amount);
  }
  const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', '1 cup and a half')])], adults(4));
  assert.equal(item(p, 'rice').sources[0].status, 'words');
  assert.equal(item(p, 'rice').amount, '1 cup and a half');
  // Two measures joined by "and" still scale, and a bracket is not part of the amount.
  assert.equal(scaleAmount('1 cup and 2 tbsp', 2).amount, '2 cups and 4 tbsp');
  assert.equal(scaleAmount('1 cup (and a little more)', 2).amount, '2 cups (and a little more)');
});

// "2 1-inch-thick steaks" doubled to "4 2-inch-thick steaks".
test('a length behind a count stays, with or without "thick"', () => {
  for (const [amount, factor, want] of [
    ['2 1-inch-thick steaks', 2, '4 1-inch-thick steaks'],
    ['2 1-inch thick steaks', 2, '4 1-inch thick steaks'],
    ['2 1-inch-thick slices', 0.5, '1 1-inch-thick slice'],
    ['1 5 cm long piece', 2, '2 5 cm long pieces'],
    ['2 steaks, 1 inch thick', 2, '4 steaks, 1 inch thick'],
    ['2 steaks (1 inch thick)', 2, '4 steaks (1 inch thick)'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
});

// ---------- review, 23 Dec ----------

test('a hyphenated mixed number may end in a fraction sign, in scaling and in the shopping list alike', () => {
  assert.deepEqual(parseNumber('1-½'), { value: 1.5, style: 'unicode', comma: false });
  assert.equal(scaleAmount('1-½ cups', 2).amount, '3 cups');
  assert.equal(scaleAmount('1-½ cups', 0.5).amount, '¾ cup');
  assert.equal(parseMeasure('1-½ cups')?.lo, 1.5);
  const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', '1-½ cups')])], adults(4));
  assert.equal(item(p, 'rice').amount, '3 cups');
});

test('from nothing to a half is a range, not a half', () => {
  for (const amount of ['0-1/2 cup', '0-½ cup']) assert.notEqual(scaleAmount(amount, 2).amount, '1 cup', amount);
  assert.equal(scaleAmount('0-1/2 cup', 2).amount, '0-1 cup');
  assert.equal(parseMeasure('0-1/2 cup'), null, 'no fixed half cup in a total or a price');
  assert.equal(parseNumber('0-1/2'), null);
  assert.equal(parseNumber('1-0/2'), null);
});

test('a range that runs downwards is not scaled, and the shopping list says the amount could not be read', () => {
  for (const amount of ['1-0/2 cup', '3-2 cups', '2–1/0 cups', '1 - 1/2 cups']) {
    const r = scaleAmount(amount, 2);
    assert.equal(r.amount, amount);
    assert.equal(r.scaled, false, amount);
    const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', amount)])], adults(4));
    assert.equal(item(p, 'rice').sources[0].status, 'unparsed', amount);
  }
});

test('a length with its other unit in brackets is still the size of one piece', () => {
  for (const [amount, factor, want] of [
    ['1 2-inch (5 cm) piece of ginger', 2, '2 2-inch (5 cm) pieces of ginger'],
    ['1 5 cm (2-inch) piece of ginger', 2, '2 5 cm (2-inch) pieces of ginger'],
    ['2 2-inch (5 cm) pieces of ginger', 0.5, '1 2-inch (5 cm) piece of ginger'],
    // A weight with a bracket and no container is a measure, as before.
    ['1 400g (14 oz) chicken', 2, '2 800g (28 oz) chicken'],
  ]) assert.equal(scaleAmount(amount, factor).amount, want, `${amount} × ${factor}`);
});

test('scaling and the shopping list agree on what is speech, whatever the number looks like', () => {
  for (const amount of ['1 1/2 and a bit cups', '1 to 2 and a half cups', '½ a garlic head']) {
    assert.equal(scaleAmount(amount, 2).reason, 'words', amount);
    const p = purchaseList({ items: [{ recipe: 'rice', day: null }] }, [recipe('rice', '2', [ing('Rice', 'rice', amount)])], adults(4));
    assert.equal(item(p, 'rice').sources[0].status, 'words', amount);
  }
});
