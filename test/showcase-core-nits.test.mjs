// Small fixes in the website's showcase logic (site/js/showcase-core.js), issue #59.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMessage } from '../site/js/showcase-core.js';

test('the empty-list message reads a null or missing search as no search text', () => {
  const egg = new Set(['egg']);
  for (const q of [null, undefined]) {
    assert.doesNotMatch(emptyMessage({ q, keys: egg, mode: 'all' }), /search/, String(q));
    assert.doesNotMatch(emptyMessage({ q, keys: egg, mode: 'any' }), /search/, String(q));
  }
  assert.match(emptyMessage({ q: 'null', keys: egg, mode: 'all' }), /search/, 'the word "null" typed in is still a search');
});
