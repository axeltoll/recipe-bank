// Audit of the DOM-free dashboard logic: kitchen-timer durations and mmss (lib/format.mjs), and hash routes
// (lib/nav.mjs). Each test pins one defect the audit found; the last two cover cook-mode step names and resume,
// which had no unit test, and pass as the code is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durations, mmss } from '../lib/format.mjs';
import { parseRoute, recipeHash } from '../lib/nav.mjs';
import { flattenSteps, stepNames, saveStep, resumeStep, waiting } from '../lib/catalog.mjs';

test('durations: "1-1/2 hours" is one and a half hours, not a range from 1 down to 1/2', () => {
  // Before: { seconds: 1800, label: '1–1/2 h' }, a timer that ends an hour early under a wrong label. The label writes
  // the mixed number with a space, so it never reads like a range.
  assert.deepEqual(durations('Braise 1-1/2 hours'), [{ seconds: 5400, label: '1 1/2 h' }]);
  assert.deepEqual(durations('Chill 1-½ hours'), [{ seconds: 5400, label: '1 ½ h' }]);
  assert.deepEqual(durations('Braise 1-1/2 to 2 hours'), [{ seconds: 5400, label: '1 1/2–2 h' }]);
  assert.deepEqual(durations('Simmer 2-3/4 minutes'), [{ seconds: 165, label: '2 3/4 min' }]);
  // Plain ranges and fraction ranges are still ranges.
  assert.deepEqual(durations('Cook 3-4 mins per side'), [{ seconds: 180, label: '3–4 min' }]);
  assert.deepEqual(durations('Rest 1/2-3/4 hour'), [{ seconds: 1800, label: '1/2–3/4 h' }]);
});

test('durations: whatever the dash, a whole number, a dash and a fraction under 1 is one mixed number', () => {
  // Before: "1–1/2 hours" (en dash, as this bank writes ranges) was still a 30 min range "1–1/2 h".
  for (const dash of ['-', '–', '—']) {
    assert.deepEqual(durations(`Braise 1${dash}1/2 hours`), [{ seconds: 5400, label: '1 1/2 h' }], dash);
    assert.deepEqual(durations(`Chill 1${dash}½ hours`), [{ seconds: 5400, label: '1 ½ h' }], dash);
    assert.deepEqual(durations(`Simmer 2${dash}3/4 minutes`), [{ seconds: 165, label: '2 3/4 min' }], dash);
  }
  assert.deepEqual(durations('Braise 1–1/2 to 2 hours'), [{ seconds: 5400, label: '1 1/2–2 h' }]);
  assert.deepEqual(durations('Cook 1–3/2 hours'), [], 'a fraction of 1 or more after the dash is no mixed number');
});

test('durations: from nothing to a half is a range, which starts early; a fraction of nothing is no number', () => {
  assert.deepEqual(durations('Simmer 0-1/2 hour'), [{ seconds: 5, label: '0–1/2 h' }]);
  assert.deepEqual(durations('Simmer 0-½ hour'), [{ seconds: 5, label: '0–½ h' }]);
  assert.deepEqual(durations('Simmer 1-0/2 hours'), []);
});

test('durations: a range that starts with a figure we do not read gives no timer, also when it ends in a fraction', () => {
  // Before: the end of the fraction was read on its own, so ".5-3/4 hour" gave a 4 h timer.
  for (const text of ['Simmer .5-3/4 hour', 'Simmer 0,5-1/2 hour', 'Simmer 0,5-½ hour', 'Simmer 1,5-2 1/2 hours', 'Simmer 1,5 to 2 ½ hours',
    'Simmer 1,5–2-1/2 hours', 'Simmer 1,5-2,5 hours', 'Simmer .5-.75 hour', 'Cook 1/2/3 minutes']) assert.deepEqual(durations(text), [], text);
  assert.deepEqual(durations('Simmer 1,5-2 1/2 hours, then rest 5 minutes'), [{ seconds: 300, label: '5 min' }], 'the rest still counts');
  assert.deepEqual(durations('Stir well.5 minutes later, add salt'), [{ seconds: 300, label: '5 min' }], 'a full stop with no space after it');
  assert.deepEqual(durations('Cook 2 minutes,30 seconds'), [{ seconds: 150, label: '2 min 30 sec' }]);
});

test('durations: a figure in a form we do not know gives no timer, neither from its end nor from the end of its range', () => {
  for (const figure of ['1/2/3', '1.2.3', '1,5.2', '1.5,2', '1½/2', '½/2', '1-0/2', '1–0/2', '1,000', '.5', '1234567890123,5', '1234567890123/5', '1234567890123',
    '1//2', '1,,5', '1./2', '1,/2', '1/,5', '1.,5', '1////2', '1234567890123 1/2', '1234567890123 ½']) {
    for (const text of [`Cook ${figure} minutes`, `Cook ${figure}-5 minutes`, `Cook ${figure} to 5 minutes`, `Cook ${figure} – 5 1/2 minutes`]) {
      assert.deepEqual(durations(text), [], text);
    }
    assert.deepEqual(durations(`Cook ${figure} minutes, then 5 minutes`), [{ seconds: 300, label: '5 min' }], `after ${figure}`);
  }
  assert.deepEqual(durations('Cook 2-1/2/3 minutes'), []);
  for (const range of ['8-10-12', '8-10 -    12', '1,5 -    2 - 3', '1,5-2 1/2-3', '1 1/2-2 1/2-3 1/2', '1-2 1/2-3', '1-2 ½-3', '1 to 2 1/2 to 3']) {
    assert.deepEqual(durations(`Cook ${range} minutes`), [], `three figures are no range: ${range}`);
  }
  // What is known still counts.
  assert.deepEqual(durations('Cook 1/2-3/4 hour'), [{ seconds: 1800, label: '1/2–3/4 h' }]);
  assert.deepEqual(durations('Cook 1 1/2-2 1/2 hours'), [{ seconds: 5400, label: '1 1/2–2 1/2 h' }]);
  assert.deepEqual(durations('Cook 1-1/2-2 hours'), [{ seconds: 5400, label: '1 1/2–2 h' }]);
  assert.deepEqual(durations('Fry at 180, 5 minutes a side'), [{ seconds: 300, label: '5 min' }]);
});

test('durations: a long hostile text takes no time', () => {
  const n = 200_000;
  const texts = [`1 hour${' '.repeat(n)}x 1 min`, `1 hour${' '.repeat(n)},${' '.repeat(n)}x 1 min`, `1${' '.repeat(n)}x`, `1 -${' '.repeat(n)}x`,
    '1,'.repeat(n), '1/'.repeat(n), '1 '.repeat(n), '1-'.repeat(n), '½'.repeat(n), '.5-'.repeat(n), '1'.repeat(n), `1${'- '.repeat(n)}x`,
    '1//'.repeat(n), `1${'/'.repeat(n)}1`, '.'.repeat(n), '1 1/2 '.repeat(n), `1 -${' '.repeat(n)}1`, `1${' '.repeat(n)}1/2`];
  for (const text of texts) {
    const start = performance.now();
    durations(text);
    const ms = performance.now() - start;
    // A quadratic pattern needs many seconds here; the limit leaves room for a busy machine.
    assert.ok(ms < 3000, `${JSON.stringify(text.slice(0, 12))}… took ${Math.round(ms)} ms`);
  }
});

test('durations: a range never runs downwards; real ranges stay ranges', () => {
  assert.deepEqual(durations('Cook 10–5 minutes'), [], 'upper below lower: no timer');
  assert.deepEqual(durations('Rest 1 – 1/2 hours'), [], 'spaced, it is a range, and it runs downwards');
  assert.deepEqual(durations('Cook 1–2 minutes'), [{ seconds: 60, label: '1–2 min' }]);
  assert.deepEqual(durations('Bake 20–25 min'), [{ seconds: 1200, label: '20–25 min' }]);
  assert.deepEqual(durations('Cook 5–5 minutes'), [{ seconds: 300, label: '5–5 min' }], 'equal ends are fine');
  assert.deepEqual(durations('Cook 10–5 minutes, then 2 minutes'), [{ seconds: 120, label: '2 min' }], 'the rest still counts');
});

test('durations: a figure is read whole, never from its middle ("2,5 minutes", ".5 hours")', () => {
  // Before: "2,5 minutes" gave a 5 min timer and ".5 hours" a 5 h one. Nothing is guessed: no timer.
  assert.deepEqual(durations('Blanch 2,5 minutes'), []);
  assert.deepEqual(durations('Rest .5 hours'), []);
  assert.deepEqual(durations('Rest (.5 hours)'), []);
  // The same figure as the start of a range: the end of the range alone would be a timer that rings too late.
  for (const text of ['Cook 1,5-2 minutes', 'Cook 1,5 to 2 minutes', 'Cook 1,5 – 2,5 minutes', 'Rest .5-2 hours']) assert.deepEqual(durations(text), [], text);
  assert.deepEqual(durations('Cook 1.5-2 minutes'), [{ seconds: 90, label: '1.5–2 min' }]);
  // A point or comma that ends a word or a sentence is not part of the figure after it.
  assert.deepEqual(durations('Stir well.5 minutes later, stir again'), [{ seconds: 300, label: '5 min' }]);
  assert.deepEqual(durations('Cook 2 minutes,30 seconds'), [{ seconds: 150, label: '2 min 30 sec' }]);
  assert.deepEqual(durations('Cook 2.5 minutes'), [{ seconds: 150, label: '2.5 min' }]);
});

test('mmss: an hour or more reads h:mm:ss, as the editor writes a time', () => {
  // Before: 3700 read "61:40" and a two-hour timer counted down from "120:00".
  assert.equal(mmss(3599), '59:59');
  assert.equal(mmss(3600), '1:00:00');
  assert.equal(mmss(3700), '1:01:40');
  assert.equal(mmss(7200.9), '2:00:00');
  assert.equal(mmss(86400), '24:00:00');
  assert.equal(mmss(600), '10:00', 'under an hour stays m:ss');
});

test('parseRoute: a trailing slash or a query after the route does not change it', () => {
  // Before: "#/r/<id>/" opened "Recipe not found" for a recipe that exists, and "#/plan?x" went home.
  assert.deepEqual(parseRoute('#/r/pad-kra-pao-pork/'), { name: 'recipe', id: 'pad-kra-pao-pork' });
  assert.deepEqual(parseRoute('#/q/abc-123/'), { name: 'queue', id: 'abc-123' });
  assert.deepEqual(parseRoute('#/edit/abc/', ['edit']), { name: 'edit', param: 'abc', custom: true });
  assert.deepEqual(parseRoute('#/plan/', ['plan']), { name: 'plan', param: '', custom: true });
  assert.deepEqual(parseRoute('#/plan?from=share', ['plan']), { name: 'plan', param: '', custom: true });
  assert.deepEqual(parseRoute('#/r/pad-kra-pao-pork?x=1'), { name: 'recipe', id: 'pad-kra-pao-pork' });
  assert.deepEqual(parseRoute('#/r/?x=1'), { name: 'home' });
  assert.deepEqual(parseRoute('#/r//'), { name: 'home' });
  assert.deepEqual(parseRoute('#/?x=1'), { name: 'home' });
  // An id that really ends in a slash or holds a question mark is encoded by recipeHash, so it survives.
  assert.deepEqual(parseRoute(recipeHash('a/')), { name: 'recipe', id: 'a/' });
  assert.deepEqual(parseRoute(recipeHash('a?b')), { name: 'recipe', id: 'a?b' });
  assert.deepEqual(parseRoute(recipeHash('a b/c')), { name: 'recipe', id: 'a b/c' });
});

const cookable = (...parts) => ({ components: parts.map(([name, ...steps]) => ({ name, steps: steps.map((text) => ({ text })) })) });

test('stepNames: two steps that read the same get different timer keys, and only an unchanged recipe keeps them', () => {
  const r = cookable(['Main', 'Boil water.', 'Stir.', 'Add pasta.', 'Stir.']);
  const names = stepNames(r);
  assert.equal(new Set(names).size, 4, 'every step has its own name');
  assert.deepEqual(stepNames(cookable(['Main', 'Boil water.', 'Stir.', 'Add pasta.', 'Stir.'])), names, 'same recipe, same names');
  const edited = stepNames(cookable(['Main', 'Boil water.', 'Stir.', 'Add the pasta.', 'Stir.']));
  assert.equal(edited[0], names[0], 'a step that reads the same keeps its name');
  assert.ok(!edited.includes(names[1]) && !edited.includes(names[3]), 'a twin step never lends its timer to another');
  const twoParts = stepNames(cookable(['Sauce', 'Stir.'], ['Pasta', 'Stir.']));
  assert.notEqual(twoParts[0], twoParts[1], 'the same words in two parts are two steps');
});

test('resumeStep: after an edit the cook goes back to the first step that changed, never past it', () => {
  const before = flattenSteps(cookable(['Main', 'A', 'B', 'C', 'D']));
  const saved = saveStep(before, 3); // on "D"
  assert.equal(resumeStep(before, saved), 3);
  assert.equal(resumeStep(flattenSteps(cookable(['Main', 'A', 'X', 'B', 'C', 'D'])), saved), 1, 'a step put in: start there');
  assert.equal(resumeStep(flattenSteps(cookable(['Main', 'A', 'B2', 'C', 'D'])), saved), 1, 'a step reworded: start there');
  assert.equal(resumeStep(flattenSteps(cookable(['Main', 'B', 'C', 'D'])), saved), 0, 'the first step removed: from the top');
  assert.equal(resumeStep(flattenSteps(cookable(['Main', 'A', 'B'])), saved), 1, 'the recipe got shorter: its last step');
  assert.equal(resumeStep(flattenSteps(cookable(['Sauce', 'A', 'B', 'C', 'D'])), saved), 0, 'another part is another step');
  for (const old of [3, '3', null, undefined, {}, [1, 2]]) assert.equal(resumeStep(before, old), 0, JSON.stringify(old));
});

test('waiting: the queue list keeps failed entries; the count of videos still to analyze leaves them out', () => {
  const queue = [{ status: 'queued' }, { status: 'analyzing' }, { status: 'failed' }, { status: 'done' }, { status: 'odd' }];
  assert.deepEqual(waiting(queue).map((x) => x.status), ['queued', 'analyzing', 'failed', 'odd'], 'the list, as before');
  // An unknown status reads as queued (queueState), so it counts.
  assert.deepEqual(waiting(queue, { failed: false }).map((x) => x.status), ['queued', 'analyzing', 'odd']);
  assert.deepEqual(waiting(undefined, { failed: false }), []);
});
