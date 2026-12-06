// site/js/showcase-core.js: the empty-list message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMessage, matches } from '../site/js/showcase-core.js';
import { makeRecipe } from './helpers/bank.mjs';

test('the empty-list message offers Has any only when more than one ingredient is picked', () => {
  for (const keys of [new Set(['egg']), ['egg']]) {
    for (const q of ['', 'zzz']) {
      const m = emptyMessage({ q, keys, mode: 'all' });
      assert.doesNotMatch(m, /Has any/, `one ingredient: Has any finds the same (${q || 'no search'})`);
      assert.match(m, /^No recipe has /);
    }
  }
  for (const keys of [new Set(['egg', 'rice']), ['egg', 'rice']]) {
    assert.match(emptyMessage({ keys, mode: 'all' }), /switching to Has any/);
    assert.match(emptyMessage({ q: 'zzz', keys, mode: 'all' }), /switching to Has any/);
  }
});

test('matches treats a null search like no search, as emptyMessage does', () => {
  const r = makeRecipe('alpha', 1);
  assert.equal(matches(r, { q: null }), true);
  assert.equal(matches(r, { q: undefined }), true);
  assert.match(emptyMessage({ q: null, keys: [] }), /^No recipe matches that search/);
  // With an ingredient picked the message reads `searched`: a null search is no search, not the text "null".
  for (const q of [null, undefined]) {
    const m = emptyMessage({ q, keys: ['egg'] });
    assert.doesNotMatch(m, /matches the search/, String(q));
    assert.equal(m, emptyMessage({ q: '', keys: ['egg'] }));
  }
});
