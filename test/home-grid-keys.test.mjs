// Arrow keys on the home grid move focus by rows as laid out, including rows a fraction of a pixel uneven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
installBrowser(['view', 'toast', 'stats']);
const { onGridKey } = await import('../public/ui/home.js');

/** One card link per top offset, in a grid element the handler reads them from. */
function grid(tops) {
  const focused = [];
  const links = tops.map((top, i) => {
    const card = { getBoundingClientRect: () => ({ top }) };
    return { i, classList: { contains: (c) => c === 'card-link' }, closest: (sel) => (sel === '.card' ? card : null), focus: () => focused.push(i) };
  });
  const el = { querySelectorAll: (sel) => (sel === '.card-link' ? links : []) };
  const press = (from, key) => {
    let prevented = false;
    onGridKey({ key, target: links[from], currentTarget: el, preventDefault: () => { prevented = true; } });
    return { focused: focused.at(-1), prevented };
  };
  return { press };
}

test('ArrowDown goes to the next row when cards in a row are half a pixel apart', () => {
  // Rounded, 100.5 became 101: a pixel from 100, so the first row counted one card and ArrowDown went to index 1.
  const g = grid([100, 100.5, 100, 220]);
  assert.deepEqual(g.press(0, 'ArrowDown'), { focused: 3, prevented: true });
  assert.equal(g.press(3, 'ArrowUp').focused, 0);
  assert.equal(g.press(1, 'ArrowRight').focused, 2);
});

test('cards a full row apart are still separate rows', () => {
  const g = grid([100, 220, 340]);
  assert.equal(g.press(0, 'ArrowDown').focused, 1);
});
