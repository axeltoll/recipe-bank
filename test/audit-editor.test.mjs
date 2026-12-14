// Audit of the recipe editor (lib/draft.mjs, public/features/recipe-editor.mjs): each test pins one finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyDraft, draftFromRecipe, recipeFromDraft, checkDraft, formatRecipe, slugify, emptyIngredient, emptyStep, problemField, describeProblem,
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
