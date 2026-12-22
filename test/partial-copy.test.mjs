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

// One meaning: partial = part of the dish has no steps on the card. Not "the video gives no step": on a card whose
// video could not be opened nobody knows what the video gives.
test('the recipe badge says what partial means, and promises no more than steps for every part', async () => {
  const partial = 'Partial recipe: part of the dish has no steps here';
  const full = 'Full recipe: every part has steps from the video';
  for (const f of ['../public/ui/recipe.js', '../site/js/showcase-core.js']) {
    const src = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.ok(src.includes(partial), `${f} says: ${partial}`);
    assert.doesNotMatch(src, /the video gives no step/, f);
    assert.ok(src.includes(full), `${f} says: ${full}`);
    assert.doesNotMatch(src, /some details are missing|Full recipe from the video/, f);
  }
});
