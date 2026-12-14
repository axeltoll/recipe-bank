// Audit of the recipe editor (lib/draft.mjs, public/features/recipe-editor.mjs): each test pins one finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyDraft, draftFromRecipe, recipeFromDraft, checkDraft, emptyIngredient, emptyStep, problemField, describeProblem,
} from '../lib/draft.mjs';
import { videoKey } from '../lib/video.mjs';
import { makeRecipe } from './helpers/bank.mjs';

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
