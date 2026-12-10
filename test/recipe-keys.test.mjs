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
  assert.deepEqual(at(/^chilli powder/i), ['spices: chilli powder']);
  assert.deepEqual(at(/^(small )?red chill?ies/i), ['produce: chilli']);
});
