import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// CLAUDE.md, rule 3: a new ingredient key also needs an aisle in AISLE_KEYS (lib/plan.mjs). The word rules
// below the table are a fallback for keys from packs and the editor, not a place for the bank's own keys.
const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));

const src = await readFile(join(ROOT, 'lib', 'plan.mjs'), 'utf8');
const table = /const AISLE_KEYS = \{([\s\S]*?)\n\};/.exec(src)?.[1] ?? '';
const listed = new Set([...table.replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((m) => m[1]));

test('the AISLE_KEYS table can be read from lib/plan.mjs', () => {
  assert.ok(listed.has('salt') && listed.has('chicken'), 'the table was found');
});

test('every ingredient key in recipes/ is listed in AISLE_KEYS, not only placed by a word rule', () => {
  const keys = new Set(recipes.flatMap((r) => r.components.flatMap((c) => c.ingredients.map((i) => i.key))));
  assert.deepEqual([...keys].filter((k) => !listed.has(k)).sort(), []);
});

test('the six keys that came with the cabbage recipe stand in the right aisle', () => {
  const aisle = (name) => new RegExp(`^  ${name}: \\[([\\s\\S]*?)\\]`, 'm').exec(table)?.[1] ?? '';
  for (const [name, keys] of [['produce', ['cabbage', 'orange pepper', 'sweet potato', 'yellow pepper']], ['dry', ['flour']], ['sauces', ['worcestershire sauce']]]) {
    for (const k of keys) assert.ok(aisle(name).includes(`'${k}'`), `${k} belongs in ${name}`);
  }
});

test('the cabbage steps repeat no measured amount, so they stay right when the recipe is doubled', () => {
  const steps = recipes.find((r) => r.id === 'filthy-cabbage').components.flatMap((c) => c.steps.map((x) => x.text));
  assert.deepEqual(steps.filter((t) => /\d/.test(t)), []);
});
