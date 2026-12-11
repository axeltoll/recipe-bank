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

test('home: the empty result lists what is on, and its hint fits it', () => {
  const text = () => /<p[^>]*>([^<]*Nothing in the bank[^<]*)<\/p>/.exec(get('grid').innerHTML)?.[1];
  state.recipes = [makeRecipe('alpha', 1)];
  state.keys.clear();
  state.mode = 'all';
  state.q = 'chiken';
  renderHome();
  // Only a search is on: there is no filter to remove.
  assert.equal(text(), 'Nothing in the bank has “chiken”. Check the spelling, or try fewer words.');

  const off = hub.addFilter('without', { test: () => false, active: () => 1, describe: () => ['without egg'] });
  state.keys.add('egg');
  renderHome();
  assert.equal(text(), 'Nothing in the bank fits all of this: “chiken” · with egg · without egg. Try removing a filter.');
  state.keys.add('salt');
  renderHome();
  assert.equal(text(), 'Nothing in the bank fits all of this: “chiken” · with egg, salt · without egg. Try “Has any”, or remove a filter.');
  state.mode = 'any';
  renderHome();
  assert.equal(text(), 'Nothing in the bank fits all of this: “chiken” · with any of egg, salt · without egg. Try removing a filter.');
  off();
  state.q = '';
  state.keys.clear();
  state.mode = 'all';
});

test('home: the result count is written only when it changes, so typing in the search does not repeat it aloud', () => {
  document.createElement = () => ({ dataset: {}, remove() {} }); // the note that says why Clear all is gray comes and goes
  state.recipes = [makeRecipe('alpha', 1), makeRecipe('beta', 2)];
  renderHome();
  const label = get('result-label');
  const texts = [];
  let now = label.textContent;
  Object.defineProperty(label, 'textContent', { configurable: true, get: () => now, set(v) { now = v; texts.push(v); } });
  for (const q of ['z', 'zz', 'zzz', '']) get('search').dispatchEvent({ type: 'input', target: { value: q } });
  assert.deepEqual(texts, ['0 of 2 recipes', '2 recipes']);
});
