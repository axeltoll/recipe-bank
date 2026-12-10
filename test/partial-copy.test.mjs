import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// Partial can mean access failed, not that the creator withheld the method.
test('partial-recipe UI copy does not blame the creator for missing details', async () => {
  const dir = new URL('../public/', import.meta.url);
  const scripts = (await readdir(dir, { recursive: true })).filter((f) => /\.m?js$/.test(f));
  assert.ok(scripts.some((f) => /ui.recipe\.js$/.test(f)), 'the views are read, not only app.js');
  for (const f of scripts) {
    assert.doesNotMatch(await readFile(new URL(f.replaceAll('\\', '/'), dir), 'utf8'), /the creator held details back/i, f);
  }
});
