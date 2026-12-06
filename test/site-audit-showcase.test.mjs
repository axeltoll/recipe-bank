// site/js/showcase-core.js: the empty-list message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMessage } from '../site/js/showcase-core.js';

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
