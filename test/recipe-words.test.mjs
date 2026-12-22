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
    + 'Things used ready-made, bought or shown already cooked are no missing part.';
  for (const f of ['CLAUDE.md', join('agent', 'RECIPE-AGENT.md')]) {
    assert.ok(flat(await readFile(join(ROOT, f), 'utf8')).includes(rule), `${f} holds the rule sentence`);
  }
  // The schema and the website say it in their own words, but never without the exception for bought and cooked things.
  for (const f of [join('schema', 'recipe.schema.json'), ...['recipe-format', 'recipe-agent', 'how-analysis-works'].map((p) => join('site', `${p}.html`))]) {
    assert.match(flat(await readFile(join(ROOT, f), 'utf8')), /ready-made, bought or shown already cooked are no missing part/, f);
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

// ---------- words on the cards ----------
const strings = (r) => [
  r.title, r.summary, r.serves, ...(r.notes ?? []), ...(r.gaps ?? []),
  r.nutrition?.note, r.source?.evidence, r.source?.quantity_basis,
  ...r.components.flatMap((c) => [c.name, ...c.ingredients.flatMap((i) => [i.item, i.note ?? '']), ...c.steps.map((s) => s.text)]),
].filter(Boolean);
// A label printed on a jar is not ours to change.
const withoutLabels = (s) => s.replaceAll('Ground Chili Garlic Sauce', '');
// Words the creator said are quoted as said, whatever the spelling.
const withoutQuotes = (s) => s.replace(/\u201c[^\u201d]*\u201d|"[^"]*"/g, '');
const american = /\b(yogurt|chili|chilies|chile|chiles|scallions?|green onions?|cilantro|flavor(?:s|ed|ful)?|ground (?:beef|pork|chicken|turkey|lamb))\b/i;

test('British words on the cards: yoghurt, chilli, spring onions, coriander, mince and flavour', () => {
  const found = recipes.flatMap((r) => strings(r).map(withoutLabels).map(withoutQuotes).filter((s) => american.test(s)).map((s) => `${r.id}: ${s.slice(0, 70)}`));
  assert.deepEqual(found, []);
});

test('a quoted American word is allowed, an unquoted one is not', () => {
  assert.doesNotMatch(withoutQuotes('The voiceover says \u201cground chicken\u201d in the bowl.'), american);
  assert.doesNotMatch(withoutQuotes('The voiceover says "ground chicken" in the bowl.'), american);
  assert.match(withoutQuotes('Add ground chicken to the bowl.'), american);
  assert.match(withoutQuotes('He says \u201chello\u201d and adds cilantro.'), american);
});

test('the dumplings note keeps the creator\u2019s words: \u201cground chicken\u201d', () => {
  const note = recipes.find((r) => r.id === 'one-pan-chicken-dumplings').components.flatMap((c) => c.ingredients).map((i) => i.note ?? '').join(' ');
  assert.match(note, /voiceover says \u201cground chicken\u201d/);
});

test('a quoted "a little bit" in a note is the amount too', () => {
  const seasoning = recipes.find((r) => r.id === 'pad-kra-pao-pork').components.flatMap((c) => c.ingredients).find((i) => i.key === 'seasoning');
  assert.deepEqual([seasoning.amount, seasoning.basis], ['a little bit', 'spoken']);
  assert.doesNotMatch(seasoning.note, /a little/);
});

test('"to taste" and "a little" are the amount, not a note', () => {
  const bad = recipes.flatMap((r) => r.components.flatMap((c) => c.ingredients
    .filter((i) => i.amount == null && /^(to taste|a little)\b/i.test(i.note ?? ''))
    .map((i) => `${r.id}: ${i.item}`)));
  assert.deepEqual(bad, []);
  const salt = recipes.find((r) => r.id === 'parmesan-green-bean-fries').components[0].ingredients;
  for (const key of ['salt', 'black pepper']) {
    const i = salt.find((x) => x.key === key);
    assert.deepEqual([i.amount, i.basis, i.note], ['to taste', 'description', undefined], key);
  }
  const butter = recipes.find((r) => r.id === 'no-bake-cookie-dough-bars').components.flatMap((c) => c.ingredients).find((i) => i.key === 'butter');
  assert.deepEqual([butter.amount, butter.basis, butter.note], ['a little', 'description', undefined]);
});

test('a card whose single serving has 30 g of protein or more says "high protein"', () => {
  const missing = recipes.filter((r) => r.nutrition && !/whole|batch/.test(r.nutrition.per) && r.nutrition.protein_g >= 30 && !r.tags.includes('high protein')).map((r) => r.id);
  assert.deepEqual(missing, []);
  // The green bean fries give 23 g for the whole batch and the creator never calls them that.
  assert.ok(!recipes.find((r) => r.id === 'parmesan-green-bean-fries').tags.includes('high protein'));
});

test('tags and titles after the 13 Dec decisions', () => {
  const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));
  assert.equal(byId['parmesan-green-bean-fries'].title, 'Parmesan Green Bean Fries');
  assert.ok(byId['high-protein-beef-burritos'].tags.includes('tex-mex'));
  assert.ok(recipes.every((r) => !r.tags.includes('mexican') && !r.tags.includes('swedish source')));
  const pad = byId['pad-kra-pao-pork'].components.flatMap((c) => c.ingredients).find((i) => /thai basil/i.test(i.item));
  assert.equal(pad.key, 'thai basil');
});

test('thai basil has an aisle, and a search for basil still finds the pad kra pao', async () => {
  const { shoppingList } = await import('../lib/plan.mjs');
  const { matchesSearch } = await import('../lib/filter.mjs');
  const pad = recipes.find((r) => r.id === 'pad-kra-pao-pork');
  const { groups } = shoppingList([pad]);
  assert.ok(groups.some((g) => g.aisle === 'produce' && g.items.some((i) => i.key === 'thai basil')));
  assert.equal(matchesSearch(pad, 'basil'), true);
});
