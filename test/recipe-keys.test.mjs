import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { shoppingList } from '../lib/plan.mjs';

// The filters and the shopping list match ingredient keys exactly, so one ingredient under two keys
// splits both, and two ingredients under one key merge both.
const DIR = resolve(import.meta.dirname, '..', 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));

test('chilli powder is a spice on the shopping list, not a line under the fresh chillies', () => {
  const { groups } = shoppingList(recipes);
  const at = (item) => groups.flatMap((g) => g.items
    .filter((it) => it.lines.some((l) => item.test(l.item)))
    .map((it) => `${g.aisle}: ${it.key}`));
  assert.deepEqual(at(/^chill?i powder/i), ['spices: chilli powder']);
  assert.deepEqual(at(/^(small )?red chill?ies/i), ['produce: chilli']);
});

// "Jalapeños, thinly sliced" → "jalapeno"; "Brown sugar / farin sugar" → "brown sugar".
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const singular = (s) => s.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
// One spelling per word, whatever the source writes: "Chili powder" → "chilli powder".
const houseSpelling = (s) => plain(s)
  .replace(/\bchil(?:i|li|e)s?\b/g, 'chilli').replace(/\bchil(?:ies|lies)\b/g, 'chilli')
  .replace(/\byogh?urt\b/g, 'yoghurt');
const ingredientName = (item) => singular(houseSpelling(item).split(/\s*(?:[,(/]|\s—\s)/)[0].trim());

test('the US and the British spelling of an ingredient are the same name', () => {
  assert.equal(ingredientName('Chili powder'), ingredientName('Chilli powder, hot'));
  assert.equal(ingredientName('Red chilies (sliced)'), ingredientName('Red chillies'));
});

test('an ingredient written the same way has the same key in every recipe', () => {
  const keys = new Map();
  for (const r of recipes) for (const c of r.components) for (const i of c.ingredients) {
    const name = ingredientName(i.item);
    keys.set(name, (keys.get(name) ?? new Set()).add(i.key));
  }
  const split = [...keys].filter(([, set]) => set.size > 1).map(([name, set]) => `${name}: ${[...set].sort().join(' / ')}`);
  assert.deepEqual(split, []);
});

test('nothing that comes in a tin or a spice jar is listed under fruit and veg', () => {
  const { groups } = shoppingList(recipes);
  const wrong = groups.filter((g) => g.aisle === 'produce').flatMap((g) => g.items).flatMap((it) => it.lines
    .filter((l) => /\b(canned|tinned|dried|flakes?|powder)\b/.test(ingredientName(l.item)))
    .map((l) => `${l.recipeId}: ${l.item} (${it.key})`));
  assert.deepEqual(wrong, []);
});

// One form per key or tag.
const sameButForForm = (words) => Object.values(Object.groupBy(new Set(words), (w) => singular(houseSpelling(w)).replace(/[ -]/g, '')))
  .filter((group) => group.length > 1);
const allKeys = recipes.flatMap((r) => r.components.flatMap((c) => c.ingredients.map((i) => i.key)));

test('ingredient keys use the house spelling, and no two differ only in form', () => {
  assert.deepEqual([...new Set(allKeys)].filter((k) => houseSpelling(k) !== k), []);
  assert.deepEqual(sameButForForm(allKeys), []);
});

test('no two tags differ only in form', () => {
  assert.deepEqual(sameButForForm(recipes.flatMap((r) => r.tags)), []);
});
