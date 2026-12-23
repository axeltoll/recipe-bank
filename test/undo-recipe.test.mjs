// "Untick all" on the recipe page (public/ui/recipe.js) can be undone: on that page, on another one, and on that
// page drawn again. Real public/ui/press.js on the stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { installUndoBar } from './helpers/undo-bar.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats']);
const bar = installUndoBar(dom);
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k),
};

// The panels are found by class; the ingredients panel hears the checkboxes.
const panels = {};
const byId = dom.document.querySelector;
dom.document.querySelector = (sel) => (sel.startsWith('.recipe-') ? panels[sel] : byId(sel));
let focused = 0;

const { state } = await import('../public/ui/core.js');
const { renderRecipe } = await import('../public/ui/recipe.js');
const { readTicks } = await import('../lib/catalog.mjs');

function draw(id) {
  for (const sel of ['.recipe-ingredients', '.recipe-steps']) {
    const listeners = {};
    panels[sel] = { listeners, addEventListener: (type, fn) => { listeners[type] = fn; } };
  }
  renderRecipe(id);
  dom.get('ing-h').closest = () => ({ querySelector: () => ({ focus: () => { focused += 1; } }) });
}
const tick = (key, checked) => panels['.recipe-ingredients'].listeners.change({ target: { dataset: { check: key }, checked } });
const untickAll = () => dom.get('ing-reset').listeners.click[0]({});
const ticks = (id) => [...readTicks(state.recipes.find((r) => r.id === id), JSON.parse(stored.get(`rb:checked:${id}`)))];
const checks = () => bar.events.filter((e) => e.type === 'rb:check').map((e) => [e.detail.recipe.id, e.detail.key, e.detail.checked]);

const ingredients = ['chicken', 'rice', 'lime'].map((key) => ({ item: key, key, amount: '1', basis: 'spoken' }));
const recipe = (id, n) => makeRecipe(id, n, { components: [{ name: 'Main', steps: [], ingredients }] });

test('Untick all: Undo brings the ticks back and keeps one made since', () => {
  state.recipes = [recipe('alpha', 1), recipe('beta', 2)];
  draw('alpha');
  assert.equal(dom.get('ing-reset').hidden, true, 'nothing ticked: no button, so nothing to undo');
  tick('0.0', true);
  tick('0.2', true);
  untickAll();
  assert.equal(bar.text(), 'Ticks cleared');
  assert.equal(focused, 1, 'the button is hidden: focus is on the first ingredient');
  assert.deepEqual(ticks('alpha'), []);
  tick('0.1', true);
  bar.events.length = 0;
  let back = 0;
  dom.get('ing-reset').focus = () => { back += 1; };
  bar.press();
  assert.equal(back, 1, 'focus is on the button that is back, as after Undo on the shopping list');
  assert.deepEqual(ticks('alpha').sort(), ['0.0', '0.1', '0.2']);
  assert.equal(dom.get('ing-progress').textContent, '3 of 3 ticked');
  assert.equal(dom.get('ing-reset').hidden, false);
  assert.deepEqual(checks(), [['alpha', '0.0', true], ['alpha', '0.2', true]], 'the same event as a tick');
});

test('Untick all: Undo on another recipe leaves that page alone; back on the recipe it shows the ticks', () => {
  untickAll();
  draw('beta');
  bar.events.length = 0;
  bar.press();
  assert.deepEqual(ticks('alpha').sort(), ['0.0', '0.1', '0.2']);
  assert.equal(stored.has('rb:checked:beta'), false);
  assert.equal(dom.get('ing-progress').textContent, '');
  assert.equal(checks().length, 3);

  draw('alpha');
  assert.equal(dom.get('ing-progress').textContent, '3 of 3 ticked');
  untickAll();
  draw('alpha'); // away and back
  tick('0.0', true);
  bar.press();
  assert.equal(dom.get('ing-progress').textContent, '3 of 3 ticked');
  tick('0.1', false);
  assert.deepEqual(ticks('alpha').sort(), ['0.0', '0.2'], 'the page on screen knows the ticks that are back');
});

test('a tick on an ingredient the recipe no longer has is not counted', () => {
  state.recipes = [recipe('gamma', 3)];
  draw('gamma');
  tick('0.0', true);
  tick('0.2', true);
  // The recipe is edited: the last ingredient goes.
  state.recipes = [makeRecipe('gamma', 3, { components: [{ name: 'Main', steps: [], ingredients: ingredients.slice(0, 2) }] })];
  draw('gamma');
  assert.equal(dom.get('ing-progress').textContent, '1 of 2 ticked', 'one box is ticked on the page');
  tick('0.0', false);
  assert.equal(dom.get('ing-progress').textContent, '');
  assert.equal(dom.get('ing-reset').hidden, true, 'nothing left to untick');
  assert.deepEqual(ticks('gamma'), []);
});

test('the note above the ingredients stays true when the recipe is scaled, and is there only when needed', () => {
  const note = (amounts) => {
    const list = amounts.map((amount, n) => ({ item: `thing ${n}`, key: 'rice', amount, basis: amount ? 'spoken' : 'unstated' }));
    state.recipes = [makeRecipe('alpha', 1, { components: [{ name: 'Main', steps: [], ingredients: list }] })];
    draw('alpha');
    return /<p class="legend">(.*?)<\/p>/.exec(dom.get('view').innerHTML)?.[1] ?? null;
  };
  // The scaling control says "Amounts as the creator gave them." itself, and stops saying it once they are scaled.
  assert.equal(note(['2 cups', null]), "<i>Amount not given</i> means the video didn't say.");
  assert.equal(note(['2 cups', '1 can']), null);
});
