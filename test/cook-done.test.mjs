// Done on the last step of cook mode clears that recipe's ingredient ticks and offers Undo, after the dialog has closed.
// Exit, Escape and a route change keep them. Real public/ui/recipe.js, cook.js and press.js on the stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { installUndoBar } from './helpers/undo-bar.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats', 'cook']);
const bar = installUndoBar(dom);
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k),
};
const panels = {};
const byId = dom.document.querySelector;
dom.document.querySelector = (sel) => (sel.startsWith('.recipe-') ? panels[sel] : byId(sel));
const cook = dom.get('cook');
cook.querySelector = () => ({});
cook.querySelectorAll = () => [];
cook.contains = () => false;
dom.document.activeElement = null;

const { state } = await import('../public/ui/core.js');
const { renderRecipe } = await import('../public/ui/recipe.js');
const { closeCook } = await import('../public/ui/cook.js');

const ingredients = ['chicken', 'rice'].map((key) => ({ item: key, key, amount: '1', basis: 'spoken' }));
state.recipes = [makeRecipe('stew', 1, { components: [{ name: 'Main', ingredients, steps: [{ text: 'Brown it.' }, { text: 'Serve it.' }] }] })];

let focusMoved = 0;
function open() {
  for (const sel of ['.recipe-ingredients', '.recipe-steps']) {
    const listeners = {};
    panels[sel] = { listeners, addEventListener: (type, fn) => { listeners[type] = fn; } };
  }
  renderRecipe('stew');
  dom.get('ing-h').closest = () => ({ querySelector: () => ({ focus: () => { focusMoved += 1; } }) });
}
const tick = (key) => panels['.recipe-ingredients'].listeners.change({ target: { dataset: { check: key }, checked: true } });
const ticked = () => (stored.has('rb:checked:stew') ? JSON.parse(stored.get('rb:checked:stew')).ticked.length : 0);
const press = (id) => cook.listeners.click[0]({ target: { closest: () => ({ id }) } });
/** Start cooking with two ingredients ticked; `step` presses Next that many times. Records what the bar said when the dialog closed. */
function cooking(step) {
  stored.clear();
  bar.events.length = 0;
  open();
  tick('0.0');
  tick('0.1');
  dom.get('cook-open').listeners.click[0]({});
  assert.equal(cook.open, true);
  for (let n = 0; n < step; n++) press('cook-next');
  const seen = [];
  cook.listeners.close.unshift(() => seen.push({ open: cook.open, said: bar.text() }));
  return seen;
}

// The undo bar keeps its last words, so the tests that show no toast come first: until one shows, the bar says nothing.
test('Exit, Escape and a route change keep the ticks and show nothing', () => {
  for (const leave of [() => press('cook-close'), () => cook.close(), () => closeCook()]) {
    cooking(1);
    leave();
    assert.equal(cook.open, false);
    assert.equal(ticked(), 2);
    assert.equal(bar.text(), '', 'no toast');
  }
});

test('Done with nothing ticked shows no toast', () => {
  stored.clear();
  open();
  dom.get('cook-open').listeners.click[0]({});
  press('cook-next');
  press('cook-next');
  assert.equal(cook.open, false);
  assert.equal(bar.text(), '');
});

test('Done on the last step unticks this recipe and says so once the dialog has closed; Undo brings the ticks back', () => {
  const seen = cooking(1);
  assert.equal(ticked(), 2);
  focusMoved = 0;
  press('cook-next'); // Done
  assert.equal(cook.open, false);
  assert.deepEqual(seen, [{ open: false, said: '' }], 'the dialog is closed before the toast shows');
  assert.equal(bar.text(), 'Ticks cleared');
  assert.equal(ticked(), 0);
  assert.equal(focusMoved, 0, 'focus stays where cook mode gave it back');
  bar.press();
  assert.equal(ticked(), 2);
});
