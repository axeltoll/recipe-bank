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
const { state, hub } = await import('../public/ui/core.js');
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

test('home: the × of one feature filter chip names that condition, so the others of its section stay', () => {
  const without = new Set(['pork', 'egg']);
  const off = hub.addFilter('without', {
    test: () => true,
    active: () => without.size,
    describe: () => [...without].map((k) => `without ${k}`),
    clear: (label) => { for (const k of [...without]) if (label == null || label === `without ${k}`) without.delete(k); },
  });
  state.recipes = [makeRecipe('alpha', 1)];
  renderHome();
  const row = get('active-filters');
  const chip = /data-clear-filter="([^"]+)" data-clear-label="(without egg)"/.exec(row.innerHTML);
  assert.ok(chip, row.innerHTML);
  const button = { dataset: { clearFilter: chip[1], clearLabel: chip[2] } };
  document.querySelector = ((query) => (sel) => (sel === '#active-filters button' ? { focus() {} } : query(sel)))(document.querySelector);
  row.dispatchEvent({ type: 'click', target: { closest: () => button } });
  assert.deepEqual([...without], ['pork']);
  assert.match(row.innerHTML, /Remove filter: without pork/);
  off();
});
