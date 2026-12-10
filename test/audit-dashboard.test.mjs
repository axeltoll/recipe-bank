// Keyboard focus in dashboard panels that redraw themselves (second-opinion audit of public/).
// A control that is replaced while it has focus drops the reader's place: focus falls to <body>.
// These tests use stand-ins for the DOM, like test/packs-ui.test.mjs and test/features.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mount as mountPacks } from '../public/features/packs.mjs';
import { exportPack } from '../lib/pack.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** An event whose target is `target`, dispatched on `el`. */
function fire(el, type, target) {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, 'target', { value: target });
  el.dispatchEvent(event);
  return event;
}

/**
 * A packs panel stand-in. `[data-el]` nodes count every write to their innerHTML; `[data-include="N"]` resolves to
 * a checkbox that records focus while the plan markup holds it.
 */
function packsPanel(options = {}) {
  const nodes = new Map();
  const writes = new Map();
  const focused = [];
  const node = (name) => {
    if (!nodes.has(name)) {
      let inner = '';
      const el = { dataset: {}, value: '', textContent: '', hidden: false, files: null, select() {} };
      Object.defineProperty(el, 'innerHTML', {
        get: () => inner,
        set(v) { inner = String(v ?? ''); writes.set(name, (writes.get(name) ?? 0) + 1); },
      });
      nodes.set(name, el);
    }
    return nodes.get(name);
  };
  let html = '';
  const win = Object.assign(new EventTarget(), {
    location: { hash: '', href: 'http://127.0.0.1:4780/#/packs' },
    navigator: { clipboard: { async writeText() {} } },
    fetch: async () => { throw new Error('offline'); },
    setTimeout,
  });
  const element = Object.assign(new EventTarget(), {
    classList: { add() {}, remove() {} },
    ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
    querySelector(sel) {
      const include = /^\[data-include="(\d+)"\]$/.exec(sel)?.[1];
      if (include != null) {
        return node('plan').innerHTML.includes(`data-include="${include}"`)
          ? { focus: () => focused.push(`include:${include}`) }
          : null;
      }
      const name = /\[data-el="([^"]+)"\]/.exec(sel)?.[1];
      if (!name || !html.includes(`data-el="${name}"`)) return null;
      return node(name);
    },
    querySelectorAll: () => [],
    contains: () => true,
  });
  Object.defineProperty(element, 'innerHTML', { get: () => html, set: (v) => { html = String(v ?? ''); } });
  const panel = mountPacks(element, { static: false, readHash: false, ...options });
  return { element, panel, node, writes: (name) => writes.get(name) ?? 0, focused };
}

test('packs: ticking a recipe to share keeps the list, so keyboard focus stays on that checkbox', async () => {
  const { element, panel, node, writes } = packsPanel({ recipes: [makeRecipe('alpha', 1), makeRecipe('beta', 2)] });
  await tick();
  assert.match(node('pick').innerHTML, /data-pick="alpha"/);
  const before = writes('pick');

  fire(element, 'change', { dataset: { pick: 'alpha' }, checked: true });
  assert.equal(writes('pick'), before, 'the list holding the focused checkbox is not redrawn');
  assert.equal(node('count').textContent, '1 recipe picked');

  fire(element, 'change', { dataset: { pick: 'beta' }, checked: true });
  fire(element, 'change', { dataset: { pick: 'alpha' }, checked: false });
  assert.equal(writes('pick'), before);
  assert.equal(node('count').textContent, '1 recipe picked');
  panel.destroy();
});

test('packs: ticking a recipe in an opened pack puts focus back on that checkbox after the plan redraws', async () => {
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 'Two' }));
  const { element, panel, node, focused } = packsPanel({ recipes: [] });
  const file = node('file');
  file.files = [{ size: pack.length, text: async () => pack }];
  fire(element, 'change', file);
  await tick(10);
  assert.match(node('plan').innerHTML, /Import 2 recipes/);

  fire(element, 'change', { dataset: { include: '1' }, checked: false });
  assert.match(node('plan').innerHTML, /Import 1 recipe</, 'the Import button counts what is ticked');
  assert.deepEqual(focused, ['include:1'], 'focus returns to the checkbox the reader pressed');
  panel.destroy();
});
