import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Tag chips match a tag exactly, so one idea needs one spelling in every file.
// test/recipe-keys.test.mjs already stops two spellings of the same tag; these pin which one.
const DIR = resolve(import.meta.dirname, '..', 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));
const tagged = (bad) => recipes.flatMap((r) => r.tags.filter(bad).map((t) => `${r.id}: ${t}`));

test('a tag is singular, like "burrito", "dumpling" and "green bean"', () => {
  const singular = (s) => s.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
  assert.deepEqual(tagged((t) => singular(t) !== t), []);
});

test('a way of cooking in two words is hyphenated, like "cold-pan" and "stir-fry"', () => {
  assert.deepEqual(tagged((t) => /^[a-z]+ (?:pan|fry|cook)$/.test(t)), []);
});
