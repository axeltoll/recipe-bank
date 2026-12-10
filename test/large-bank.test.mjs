// Work that must not be repeated for every recipe on every key press, counted instead of timed: with 1,000 recipes
// in the bank, typing in the search field filters and draws the grid again for each letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterRecipes } from '../lib/filter.mjs';
import { makeRecipe } from './helpers/bank.mjs';

/** A recipe that counts how often its search text is put together (nothing else reads the summary). */
function counted(id, n, extra) {
  const recipe = makeRecipe(id, n, extra);
  const { summary } = recipe;
  const reads = { count: 0 };
  Object.defineProperty(recipe, 'summary', { enumerable: true, get() { reads.count += 1; return summary; } });
  return { recipe, reads };
}

test('search: the text of a recipe is put together once, not for every letter typed', () => {
  const { recipe, reads } = counted('kottbullar', 1, { title: 'Köttbullar' });
  for (const q of ['', '  ']) assert.equal(filterRecipes([recipe], { q, keys: [] }).length, 1);
  assert.equal(reads.count, 0, 'nothing typed, nothing to search');
  for (const q of ['k', 'ko', 'kot', 'kött']) assert.equal(filterRecipes([recipe], { q }).length, 1, q);
  assert.equal(filterRecipes([recipe], { q: 'pesto' }).length, 0);
  assert.equal(reads.count, 1);
});

test('search: a recipe read again after an edit is searched by its new text', () => {
  const before = makeRecipe('soup', 1, { title: 'Leek soup' });
  assert.equal(filterRecipes([before], { q: 'leek' }).length, 1);
  const after = { ...before, title: 'Fennel soup' };
  assert.equal(filterRecipes([after], { q: 'leek' }).length, 0);
  assert.equal(filterRecipes([after], { q: 'fennel' }).length, 1);
});

test('week plan: drawing the "Add to week" buttons does not look through the bank once per card', async () => {
  const saved = globalThis.document;
  globalThis.document = { addEventListener() {} };
  try {
    const { install } = await import('../public/features/plan-feature.js');
    const recipes = [1, 2, 3].map((n) => makeRecipe(`dish-${n}`, n, { title: `Dish & ${n}` }));
    const slots = [...recipes.map((r) => r.id), 'gone'].map((recipeId) => ({
      dataset: { recipeId }, html: '', insertAdjacentHTML(_, html) { this.html += html; },
    }));
    const handlers = {};
    let lookups = 0;
    install({
      addRoute() {}, on: (name, fn) => { handlers[name] = fn; }, mounts: () => slots, icon: () => '', esc: (s) => String(s).replace('&', '&amp;'),
      recipes: () => recipes, recipe: (id) => { lookups += 1; return recipes.find((r) => r.id === id); },
    });
    handlers.grid({ root: {} });
    assert.equal(lookups, 0);
    assert.match(slots[1].html, /data-plan-add="dish-2".*Add to week: Dish &amp; 2</);
    assert.match(slots[3].html, /data-plan-add="gone".*Add to week</);
  } finally {
    globalThis.document = saved;
  }
});
