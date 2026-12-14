import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// An amount is the creator's own words, and `basis` says where they come from (CLAUDE.md, rule 1).
// Our own conversions and a second source go in the note, never inside the amount.
const DIR = resolve(import.meta.dirname, '..', 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));

// "2 lb (~907 g)": a bracketed approximate conversion added to the stated amount.
const CONVERSION = /\(\s*[~≈]/;
// "1 tsp spoken / 1 tbsp in description": the amount names its sources, so one basis cannot describe it.
const SOURCE = /\b(?:spoken|on-screen|voiceover|captions?|in (?:the )?description)\b/i;

function* amounts() {
  for (const r of recipes) for (const [c, comp] of r.components.entries()) {
    for (const [i, ing] of comp.ingredients.entries()) {
      if (typeof ing.amount === 'string') yield [`${r.id} components[${c}].ingredients[${i}]`, ing.amount];
    }
  }
}

test('no amount carries a conversion of our own in brackets', () => {
  const found = [...amounts()].filter(([, a]) => CONVERSION.test(a)).map(([where, a]) => `${where}: "${a}"`);
  assert.deepEqual(found, []);
});

test('no amount names its source: that is what basis is for', () => {
  const found = [...amounts()].filter(([, a]) => SOURCE.test(a)).map(([where, a]) => `${where}: "${a}"`);
  assert.deepEqual(found, []);
});

test('the checks let the creators\' own approximate words through', () => {
  for (const ok of ['about 1 cup', '½ cup (about 110 g)', '~ 100 ml', '200g / 2dl', 'a healthy amount', '2 lb']) {
    assert.ok(!CONVERSION.test(ok) && !SOURCE.test(ok), ok);
  }
  assert.ok(CONVERSION.test('2 lb (~907 g)'));
  assert.ok(SOURCE.test('1 tsp spoken / 1 tbsp in description'));
});
