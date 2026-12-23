// `uploaded` and `analyzed` are calendar dates, not only text in the shape of one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateRecipe } from '../lib/recipe.mjs';
import { draftFromRecipe, checkDraft, describeProblem, problemField } from '../lib/draft.mjs';

const file = new URL('../recipes/gochujang-chicken-thighs.json', import.meta.url);
const base = JSON.parse(await readFile(file, 'utf8'));
const problems = (field, value) => validateRecipe({ ...base, [field]: value }, base.id);

test('a date that is not on the calendar is refused', () => {
  for (const field of ['uploaded', 'analyzed']) {
    for (const value of ['2026-13-45', '2026-02-30', '2026-04-31', '2027-02-29', '2100-02-29', '2026-00-10', '2026-01-00']) {
      assert.deepEqual(problems(field, value), [`${field} must be a real calendar date`], `${field} ${value}`);
    }
    for (const value of ['2028-02-29', '2000-02-29', '2026-12-31', '2026-01-01']) assert.deepEqual(problems(field, value), [], `${field} ${value}`);
    // The shape is still its own message, once.
    assert.deepEqual(problems(field, '2026-1-1'), [`${field} must be YYYY-MM-DD`]);
  }
});

test('the editor says it in a plain sentence, at its field', () => {
  for (const field of ['uploaded', 'analyzed']) {
    const d = draftFromRecipe({ ...base, [field]: '2026-02-30' });
    const problem = checkDraft(d).find((p) => String(p).startsWith(field));
    assert.equal(problemField(problem, d), field);
    const said = describeProblem(problem, d);
    assert.match(said, /is not on the calendar/);
    assert.doesNotMatch(said, /must be|YYYY/);
  }
});
