// Audit of the recipe editor (lib/draft.mjs, public/features/recipe-editor.mjs): each test pins one finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyDraft, draftFromRecipe, recipeFromDraft, checkDraft, formatRecipe, slugify, emptyIngredient, emptyStep, problemField, describeProblem,
  serverProblemsLine,
} from '../lib/draft.mjs';
import { videoKey } from '../lib/video.mjs';
import { validateRecipe } from '../lib/recipe.mjs';
import { validateSchema } from '../lib/json-schema.mjs';
import { readFileSync } from 'node:fs';
import { makeRecipe } from './helpers/bank.mjs';
import { installTreeDom } from './helpers/tree-dom.mjs';

// The editor's markup on the small element tree of helpers/tree-dom.mjs, as in test/editor-form.test.mjs.
const page = installTreeDom();
const { mount } = await import('../public/features/recipe-editor.mjs');

function open(t, options) {
  const host = page.createElement('div');
  page.body.append(host);
  const editor = mount(host, { recipes: [], ...options });
  t.after(() => { editor.destroy(); host.remove(); });
  const $ = (sel) => host.querySelector(sel);
  return {
    host, editor, $,
    press(action, data = {}) {
      const btn = $(`[data-action="${action}"]${Object.entries(data).map(([k, v]) => `[data-${k}="${v}"]`).join('')}`);
      assert.ok(btn && !btn.disabled, `${action} can be pressed`);
      btn.focus();
      btn.dispatchEvent(new Event('click', { bubbles: true }));
    },
    type(path, value) {
      const el = $(`[data-path="${path}"]`);
      el.focus();
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    problems: () => host.querySelectorAll('.re-problem').map((el) => el.textContent),
  };
}

const schema = JSON.parse(readFileSync(new URL('../schema/recipe.schema.json', import.meta.url), 'utf8'));

// A small valid draft, built the way the form builds one.
function filledDraft() {
  const d = emptyDraft('https://youtu.be/TestVideo01', { date: '2026-11-11' });
  Object.assign(d, { id: 'test-toast', title: 'Test Toast', summary: 'Bread, toasted.' });
  d.creator.name = 'A Creator';
  d.components[0].name = 'Toast';
  Object.assign(d.components[0].ingredients[0], { item: 'Bread', key: 'bread', amount: '2 slices', basis: 'spoken' });
  Object.assign(d.components[0].steps[0], { text: 'Toast the bread.', t: '0:05' });
  return d;
}

// ---------- problem messages ----------

test('a row that could not be read is named by its number on the form, also after blank rows', () => {
  const d = filledDraft();
  // A blank part before it and a blank ingredient row above it: the recipe's part 1, ingredient 1 is the form's
  // part 2, ingredient 2.
  d.components.unshift({ name: '', ingredients: [emptyIngredient()], steps: [emptyStep()], extra: {} });
  d.components[1].ingredients.unshift(emptyIngredient());
  const r = recipeFromDraft(d);
  assert.equal(r.components.length, 1);
  for (const [p, want, field] of [
    ['components[0].ingredients[0] must be an object', /^Part 2 › ingredient 2: this row could not be read/, 'components.1.ingredients.1'],
    ['components[0].steps[0] must be an object', /^Part 2 › step 1: this row could not be read/, 'components.1.steps.0'],
    ['schema: components[0].ingredients[0]: must be object', /^Part 2 › ingredient 2: this row could not be read/, 'components.1.ingredients.1'],
  ]) {
    assert.match(describeProblem(p, d, r), want, p);
    // The editor makes it a button that focuses the row's first field.
    assert.equal(problemField(p, d), field, p);
  }
});

// ---------- duplicate checks ----------

test('after a save that moved a recipe to another video, its old video is not a duplicate of itself', () => {
  const before = makeRecipe('alpha', 1);
  const saved = makeRecipe('alpha', 2);
  // The editor's bank after that save: the save adds the new video and the old one is still listed, both
  // under the recipe's own id. The server compares with the other recipes only.
  const bank = { existingIds: ['alpha', 'beta'], existingVideoKeys: new Map([
    [videoKey(before.video), 'alpha'], [videoKey(makeRecipe('beta', 3).video), 'beta'], [videoKey(saved.video), 'alpha'],
  ]) };
  const d = draftFromRecipe(saved);
  d.video.url = before.video.url;
  assert.deepEqual(checkDraft(d, bank), []);
  // Another recipe's video still is one.
  d.video.url = makeRecipe('beta', 3).video.url;
  assert.deepEqual(checkDraft(d, bank), ['video is already in the bank as "beta"']);
});

// ---------- nutrition ----------

test('"Add nutrition" with nothing typed in it is no nutrition: no problem to fix and no unsaved change', (t) => {
  const f = open(t, { recipe: makeRecipe('alpha', 1) });
  assert.deepEqual(f.problems(), []);
  f.press('add-nutrition');
  // The panel opens with a source picked; that alone says nothing about the food.
  assert.equal(f.editor.getRecipe().nutrition, undefined);
  assert.deepEqual(f.problems(), []);
  assert.equal(f.editor.isDirty(), false);
  // A typed figure is nutrition, with the picked source.
  f.type('nutrition.calories', '300');
  assert.deepEqual(f.editor.getRecipe().nutrition, { basis: 'description', calories: 300 });
});

// ---------- round trip ----------

test('a recipe stamped with "schema" keeps it first, where npm run migrate puts it', () => {
  const r = { schema: 1, ...makeRecipe('alpha', 1) };
  assert.deepEqual(Object.keys(r).slice(0, 2), ['schema', 'id']);
  // Saved unchanged, the file is the same text.
  assert.equal(formatRecipe(recipeFromDraft(draftFromRecipe(r))), formatRecipe(r));
});

test('nutrition figures that print in exponent form survive the round trip and open without problems', () => {
  const r = makeRecipe('alpha', 1, { nutrition: { per: 'serving', basis: 'description', calories: 1e21, protein_g: 1e-7 } });
  assert.deepEqual(recipeFromDraft(draftFromRecipe(r)), r);
  assert.deepEqual(checkDraft(draftFromRecipe(r)), []);
});

// ---------- labels ----------

test('every numbered row control says its visible label in its accessible name (label in name)', (t) => {
  const f = open(t, { recipe: makeRecipe('alpha', 1) });
  let checked = 0;
  for (const field of f.host.querySelectorAll('.re-field')) {
    const control = field.querySelector('[data-path]');
    const name = control?.attrs['aria-label'];
    if (!name) continue;
    // "Note (optional)" is said as "note": the part in brackets is a hint.
    const visible = field.querySelector('.re-label').textContent.replace(/\s*\(.*\)\s*$/, '').trim();
    assert.ok(name.toLowerCase().includes(visible.toLowerCase()), `"${name}" does not say "${visible}"`);
    checked++;
  }
  assert.ok(checked >= 8, `${checked} named controls`);
});

// ---------- ids ----------

test('slugify keeps more than the first word of a long title when the next word is very long', () => {
  // Cutting at the last dash within 60 characters left "a".
  assert.equal(slugify(`A ${'b'.repeat(70)}`), `a-${'b'.repeat(58)}`);
  assert.equal(slugify(`Mi ${'c'.repeat(70)} soup`), `mi-${'c'.repeat(57)}`);
});

// ---------- second task: the schema rules the server applies to saves ----------

// The dashboard cannot load schema/recipe.schema.json (the server serves public/ and /lib/ only), so checkDraft holds
// the schema's extra rules by hand. Each case is a recipe the contract takes; whatever the form makes of it, the
// form must refuse it exactly when the schema refuses it, or the save ends in a server 400.
test('checkDraft refuses a saved recipe exactly when the JSON Schema does, for the rules the schema adds', () => {
  const web = (url) => (r) => { r.video = { platform: 'web', id: null, url }; };
  const cases = {
    'as built': () => {},
    'tag in lowercase with an accent': (r) => { r.tags = ['café', 'air fryer']; },
    'tag that is a capital with no small form': (r) => { r.tags = ['\u2102'] },
    'key that is a capital with no small form': (r) => { r.components[0].ingredients[0].key = '\u211d'; },
    'web page': web('https://cooking.example.com/recipes/42'),
    'web page, host with a trailing dot': web('https://example.com./recipe'),
    'web page, international host': web('https://caf\u00e9.example/recipe'),
    'web page, host with an underscore': web('https://my_site.example.com/recipe'),
    'web page, last host name starting with a digit': web('https://cooking.example.1a/recipe'),
  };
  let refused = 0;
  for (const [name, change] of Object.entries(cases)) {
    const r = recipeFromDraft(filledDraft());
    change(r);
    if (validateRecipe(r).length) continue; // only the schema's own rules are in question here
    const d = draftFromRecipe(r);
    const saved = recipeFromDraft(d);
    const theirs = validateSchema(schema, saved);
    const ours = checkDraft(d);
    assert.equal(ours.length > 0, theirs.length > 0, `${name}: ours ${JSON.stringify(ours)}, schema ${JSON.stringify(theirs)}`);
    for (const p of ours) assert.ok(problemField(p, d), `${name}: "${p}" points at a field`);
    if (theirs.length) refused++;
  }
  assert.ok(refused >= 3, `${refused} cases the schema refuses and the contract takes`);
});

// The server's schema check writes "schema: <path>: <message>" (lib/json-schema.mjs formatSchemaErrors).
const SCHEMA_SAYS = [
  ['schema: creator.handle: must match ^@\\S+$', 'creator.handle'],
  ['schema: serves: must be string or null', 'serves'],
  ['schema: nutrition.per: is required', 'nutrition.per'],
  ['schema: nutrition.calories: must be >= 0', 'nutrition.calories'],
  ['schema: components[0].ingredients[0].key: must match ^[^\\p{Lu}\\p{Lt}]*$', 'components.0.ingredients.0.key'],
  ['schema: components[0].ingredients[0].note: must be string', 'components.0.ingredients.0.note'],
  ['schema: tags[0]: must match ^[^\\p{Lu}\\p{Lt}]*$', 'tags'],
  ['schema: video.url: must match ^https://(?!(?:[a-z0-9-]+\\.)*youtube\\.com)', 'video.url'],
  ['schema: (root): must be object', null],
];

test('problems in the schema\'s words, from a server 400, are put in plain words and point at their field', () => {
  const d = filledDraft();
  const r = recipeFromDraft(d);
  for (const [p, field] of SCHEMA_SAYS) {
    const t = describeProblem(p, d, r);
    assert.doesNotMatch(t, /schema|must|\^|\\p\{|\(root\)|\w\[\d+\]/, `${p} -> ${t}`);
    assert.equal(problemField(p, d), field, p);
  }
  assert.equal(describeProblem('schema: nutrition.calories: must be >= 0', d, r), 'Nutrition: calories has to be 0 or more.');
  assert.match(describeProblem(SCHEMA_SAYS[4][0], d, r), /^Toast › ingredient 1 \(Bread\): add a filter key in lowercase/);
});

test('the status line after a server 400 names the first few problems in plain words, then how many more', () => {
  const d = filledDraft();
  const r = recipeFromDraft(d);
  const problems = SCHEMA_SAYS.slice(0, 5).map(([p]) => p);
  const line = serverProblemsLine(problems, d, r);
  assert.match(line, /^Not saved\. The server found 5 problems: /);
  for (const p of problems.slice(0, 3)) assert.ok(line.includes(describeProblem(p, d, r).replace(/\.$/, '')), p);
  assert.ok(!line.includes(describeProblem(problems[3], d, r).replace(/\.$/, '')), 'the fourth is left for the list');
  assert.match(line, /; and 2 more\.$/);
  assert.doesNotMatch(line, /schema:|must/);
  assert.equal(serverProblemsLine([problems[0]], d, r), `Not saved. The server found 1 problem: ${describeProblem(problems[0], d, r).replace(/\.$/, '')}.`);
});

test('a web address whose last host part starts with a digit is explained, not blamed on a character', () => {
  const r = recipeFromDraft(filledDraft());
  r.video = { platform: 'web', id: null, url: 'https://cooking.example.1a/recipe' };
  const d = draftFromRecipe(r);
  const [problem] = checkDraft(d);
  const words = describeProblem(problem, d, r);
  assert.match(words, /after the last dot has to start with a letter/);
  assert.doesNotMatch(words, /has a character/);
  assert.equal(describeProblem('schema: components[0]: must be object', d, r), 'One part of the recipe could not be read: remove it and add it again.');
});

/** A stand-in server: GET lists `disk`; a write gets `answer` (status, body). */
function server(t, disk, answer) {
  const real = globalThis.fetch;
  const writes = [];
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, { method = 'GET' } = {}) => {
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => structuredClone(data) });
    if (method === 'GET') return reply(200, { recipes: disk, invalid: [] });
    writes.push(`${method} ${url}`);
    return reply(...answer);
  };
  return writes;
}
const tick = (ms = 2) => new Promise((resolve) => setTimeout(resolve, ms));

test('a server 400 says what is wrong on the status line, as text', async (t) => {
  const mine = makeRecipe('alpha', 1);
  const hostile = '<img src=x onerror=alert(1)> is not allowed';
  server(t, [mine], [400, {
    error: 'The recipe does not match the contract.',
    problems: [hostile, ...SCHEMA_SAYS.slice(0, 4).map(([p]) => p)],
  }]);
  const f = open(t, { recipe: structuredClone(mine) });
  f.type('title', 'Alpha again');
  f.press('save');
  await tick();
  const status = f.$('.re-status');
  assert.match(status.textContent, /^Not saved\. The server found 5 problems: /);
  assert.ok(status.textContent.includes(hostile), 'shown as it was sent');
  assert.equal(status.querySelector('img'), null, 'and never as markup');
  assert.match(status.textContent, /; and 2 more\.$/);
  assert.doesNotMatch(status.textContent, /does not match the contract|schema:/);
});

test('a save whose recipe file was deleted meanwhile says so, offers Download JSON and creates nothing', async (t) => {
  const mine = makeRecipe('alpha', 1);
  const writes = server(t, [], [404, { error: 'No recipe with that id.' }]); // the file is gone from the disk
  const f = open(t, { recipe: structuredClone(mine) });
  f.type('title', 'Alpha, kept');
  f.press('save');
  await tick();
  assert.deepEqual(writes, ['PUT /api/recipes/alpha'], 'no POST re-creates it');
  const status = f.$('.re-status').textContent;
  assert.match(status, /recipes\/alpha\.json is gone/);
  assert.match(status, /Download JSON/);
  assert.equal(page.activeElement.dataset.action, 'download', 'Download JSON has the focus');
  assert.equal(f.editor.getRecipe().title, 'Alpha, kept', 'what was typed stays');
  assert.equal(f.editor.isDirty(), true);
});
