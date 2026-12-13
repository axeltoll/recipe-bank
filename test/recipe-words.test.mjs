import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// What "Partial" promises, and the words on the cards (owner decisions of 13 Dec).
const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));
const flat = (s) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ');

test('the partial rule is one sentence, word for word, in CLAUDE.md and agent/RECIPE-AGENT.md', async () => {
  const rule = 'Partial: at least one part that the dish needs has no step that says how to cook or make it. '
    + 'Missing amounts, heat or times are gaps, not partial. '
    + 'It does not matter why the step is missing: held back, or a video we could not open. '
    + 'Things used ready-made are no missing part.';
  for (const f of ['CLAUDE.md', join('agent', 'RECIPE-AGENT.md')]) {
    assert.ok(flat(await readFile(join(ROOT, f), 'utf8')).includes(rule), `${f} holds the rule sentence`);
  }
});

test('exactly these cards are partial: each has a part of the dish with no step', () => {
  const partial = recipes.filter((r) => r.status === 'partial').map((r) => r.id).sort();
  assert.deepEqual(partial, [
    'pesto-chicken-subs',
    'tandoori-chicken-scotch-egg-biryani-naan-rito',
    'thai-chicken-satay-sandwich',
  ]);
  for (const r of recipes.filter((x) => x.status === 'partial')) assert.ok(r.gaps?.length, `${r.id} lists its gaps`);
});

test('no card says it is partial for a reason the rule does not know', () => {
  for (const r of recipes) for (const n of r.notes ?? []) assert.doesNotMatch(n, /marked partial because/i, r.id);
});
