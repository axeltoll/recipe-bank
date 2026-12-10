// "Clear filters" in the empty result (public/ui/home.js) redraws the grid it sits in: keyboard focus moves on to the
// first card, never to the search field, which opens a phone keyboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const { document, get } = installBrowser(['view', 'toast', 'stats', 'skip', 'topbar', 'open-add']);
document.documentElement.classList = { toggle() {} };
document.dispatchEvent = () => true;
get('view').querySelectorAll = () => [];
const { state } = await import('../public/ui/core.js');
const { renderHome } = await import('../public/ui/home.js');

test('home: Clear filters in the empty result moves focus to the first card', () => {
  state.recipes = [makeRecipe('alpha', 1), makeRecipe('beta', 2)];
  state.q = 'zzz-nothing-has-this';
  renderHome();
  const grid = get('grid');
  const focused = [];
  get('search').focus = () => focused.push('search');
  grid.querySelector = (sel) => {
    assert.equal(sel, '.card-link');
    const href = /class="card-link" href="([^"]+)"/.exec(grid.innerHTML)?.[1];
    return href ? { focus: () => focused.push(href) } : null;
  };
  assert.match(grid.innerHTML, /data-action="clear">Clear filters/);

  const clear = { dataset: { action: 'clear' } };
  grid.dispatchEvent({ type: 'click', target: { closest: (sel) => (sel === '[data-action]' ? clear : null) } });
  assert.equal(state.q, '');
  assert.deepEqual(focused, ['#/r/alpha']);
});
