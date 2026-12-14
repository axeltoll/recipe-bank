// Audit of the DOM-free dashboard logic: kitchen-timer durations and mmss (lib/format.mjs), and hash routes
// (lib/nav.mjs). Each test pins one defect the audit found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durations, mmss } from '../lib/format.mjs';
import { parseRoute, recipeHash } from '../lib/nav.mjs';

test('durations: "1-1/2 hours" is one and a half hours, not a range from 1 down to 1/2', () => {
  // Before: { seconds: 1800, label: '1–1/2 h' }, a timer that ends an hour early under a wrong label.
  assert.deepEqual(durations('Braise 1-1/2 hours'), [{ seconds: 5400, label: '1-1/2 h' }]);
  assert.deepEqual(durations('Chill 1-½ hours'), [{ seconds: 5400, label: '1-½ h' }]);
  assert.deepEqual(durations('Braise 1-1/2 to 2 hours'), [{ seconds: 5400, label: '1-1/2–2 h' }]);
  assert.deepEqual(durations('Simmer 2-3/4 minutes'), [{ seconds: 165, label: '2-3/4 min' }]);
  // Plain ranges and fraction ranges are still ranges.
  assert.deepEqual(durations('Cook 3-4 mins per side'), [{ seconds: 180, label: '3–4 min' }]);
  assert.deepEqual(durations('Rest 1/2-3/4 hour'), [{ seconds: 1800, label: '1/2–3/4 h' }]);
});

test('durations: a figure is read whole, never from its middle ("2,5 minutes", ".5 hours")', () => {
  // Before: "2,5 minutes" gave a 5 min timer and ".5 hours" a 5 h one. Nothing is guessed: no timer.
  assert.deepEqual(durations('Blanch 2,5 minutes'), []);
  assert.deepEqual(durations('Rest .5 hours'), []);
  assert.deepEqual(durations('Rest (.5 hours)'), []);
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
