// "Says why it's gray" (docs/design/BUTTONS.md, pattern 8) on its four controls: the scaler's Fewer, home Clear all,
// the editor's ▶ and packs Import. Small stand-ins for the DOM; `explainDisabled` itself is checked in a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mount as mountScale } from '../public/features/scale.mjs';
import { mount as mountPacks } from '../public/features/packs.mjs';
import { mount as mountEditor } from '../public/features/recipe-editor.mjs';
import { exportPack } from '../lib/pack.mjs';
import { makeRecipe } from './helpers/bank.mjs';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Records the reason on the button, like ui/press.js does with aria-disabled. */
const explainDisabled = (btn, reason) => { btn.why = reason; };

function fire(el, type, target) {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, 'target', { value: target });
  el.dispatchEvent(event);
}

/** A mount point that makes one new stand-in per <button> of each redraw. `focused` is the button holding focus. */
function buttonsRoot() {
  const root = Object.assign(new EventTarget(), { focused: null, buttons: [] });
  let html = '';
  Object.defineProperty(root, 'innerHTML', {
    get: () => html,
    set(v) {
      html = String(v);
      root.focused = null; // the focused button was replaced
      root.buttons = [...html.matchAll(/<button\b[^>]*>/g)].map(([tag]) => {
        const btn = { tag, disabled: / disabled/.test(tag), why: null, focus() { if (!btn.disabled) root.focused = btn; } };
        return btn;
      });
    },
  });
  root.querySelector = (sel) => root.buttons.find((b) => b.tag.includes(sel.slice(1, -1))) ?? null;
  root.press = (step) => fire(root, 'click', { closest: (sel) => (sel === '[data-step]' ? { dataset: { step: String(step) } } : null) });
  return root;
}

// ---------- scaler ----------

test('scaler: Fewer at the lowest amount stays focusable and says why, in the words of the label', () => {
  const why = (serves, factor = 1) => {
    const el = buttonsRoot();
    mountScale(el, { recipe: makeRecipe('alpha', 1, { serves }), factor, css: false, explainDisabled });
    const fewer = el.querySelector('[data-step="-1"]');
    assert.equal(fewer.disabled, false, 'not natively disabled');
    return fewer.why;
  };
  assert.equal(why('4', 1 / 4), 'Already at 1 serving');
  assert.equal(why('4 generous servings', 1 / 4), 'Already at 1 generous serving');
  assert.equal(why('1 large batch (as stated; serving count not given)'), 'Already at 1 large batch');
  assert.equal(why('2 burritos', 1 / 2), 'Already at 1 burrito');
  assert.equal(why('2 sandwiches', 1 / 2), 'Already at 1', 'no guess at a singular');
  assert.equal(why('4', 0.6 / 4), 'Already below 1 serving', 'a household of 0.6 servings');
  assert.equal(why('4'), null, 'Fewer works at 4');
});

test('scaler: a press keeps focus on the same button of the redrawn control, also when Fewer just turned gray', () => {
  const el = buttonsRoot();
  const scaler = mountScale(el, { recipe: makeRecipe('alpha', 1, { serves: '2' }), css: false, explainDisabled });
  assert.equal(el.focused, null, 'the first draw takes no focus');
  el.press(1);
  assert.match(el.focused?.tag ?? '', /aria-label="More"/);
  el.press(-1);
  assert.match(el.focused?.tag ?? '', /aria-label="Fewer"/);
  el.press(-1);
  assert.match(el.focused?.tag ?? '', /aria-label="Fewer"/);
  assert.equal(el.focused.why, 'Already at 1 serving', 'the reason is on the button before it takes focus');
  scaler.setFactor(2);
  assert.equal(el.focused, null, 'a redraw nobody pressed for takes no focus');
  scaler.update({ factor: 1 });
  assert.equal(el.focused, null);
});

test('scaler: without explainDisabled, Fewer is natively disabled at 1', () => {
  const el = buttonsRoot();
  mountScale(el, { recipe: makeRecipe('alpha', 1, { serves: '1' }), css: false });
  assert.equal(el.querySelector('[data-step="-1"]').disabled, true);
});

// ---------- packs ----------

/** The packs panel with `pack` opened; `importBtn()` is the Import button of the latest plan. */
async function openPack(pack, options) {
  const nodes = new Map();
  const node = (name) => nodes.get(name)
    ?? nodes.set(name, name === 'plan' ? buttonsRoot() : { dataset: {}, value: '', textContent: '', innerHTML: '' }).get(name);
  const win = Object.assign(new EventTarget(), { location: { hash: '', href: 'http://127.0.0.1:4780/#/packs' } });
  const importBtn = () => node('plan').querySelector('[data-act="import"]');
  const element = Object.assign(new EventTarget(), {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
    querySelector(sel) {
      if (sel === '[data-act="import"]') return importBtn();
      return node(/"([^"]+)"/.exec(sel)[1]);
    },
    querySelectorAll: () => [],
    contains: () => true,
  });
  node('1').focus = () => {}; // the [data-include] checkboxes
  node('0').focus = () => {};
  mountPacks(element, { recipes: [], static: false, readHash: false, fetch: () => new Promise(() => {}), ...options });
  const text = JSON.stringify(pack);
  node('file').files = [{ size: text.length, text: async () => text }];
  fire(element, 'change', node('file'));
  await tick(5);
  return {
    importBtn,
    include: (i, checked) => fire(element, 'change', { dataset: { include: String(i) }, checked }),
    pressImport: () => fire(element, 'click', { closest: () => ({ dataset: { act: 'import' } }) }),
  };
}
const two = () => exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 'Two' });

test('packs: Import with nothing ticked says to tick a recipe; while importing it is natively disabled', async () => {
  const { importBtn, include, pressImport } = await openPack(two(), { explainDisabled });
  assert.equal(importBtn().why, null);
  include(0, false);
  assert.equal(importBtn().why, null, 'one recipe is still ticked');
  include(1, false);
  assert.equal(importBtn().why, 'Tick at least one recipe');
  assert.equal(importBtn().disabled, false);
  include(1, true);
  assert.equal(importBtn().why, null);
  assert.equal(importBtn().disabled, false);
  pressImport();
  assert.equal(importBtn().disabled, true, 'Importing…');
  assert.equal(importBtn().why, null);
});

test('packs: when no recipe can be ticked, the reason does not ask for a tick', async () => {
  const { importBtn } = await openPack(two(), { recipes: [makeRecipe('alpha', 1), makeRecipe('beta', 2)], explainDisabled });
  assert.equal(importBtn().why, 'No recipe in this pack can be imported');
});

test('packs: without explainDisabled, Import with nothing ticked is natively disabled', async () => {
  const { importBtn, include } = await openPack(two(), {});
  include(0, false);
  include(1, false);
  assert.equal(importBtn().disabled, true);
});

// ---------- home ----------

test('home: Clear all says no filters are on, and works again as soon as one is', async () => {
  installUiResolver();
  const { document, get } = installBrowser(['view', 'grid', 'result-label', 'filter-count', 'filter-done', 'clear', 'active-filters']);
  document.dispatchEvent = () => true;
  const { state } = await import('../public/ui/core.js');
  const { refresh } = await import('../public/ui/home.js');
  const clear = get('clear');
  let note = null;
  clear.after = (el) => { note = el; };

  refresh();
  assert.equal(clear.disabled, false, 'not natively disabled');
  assert.equal(clear.getAttribute('aria-disabled'), 'true');
  assert.equal(note.textContent, 'No filters are on');
  assert.equal(clear.getAttribute('aria-describedby'), note.id);

  note.remove = () => { note = null; };
  state.q = 'rice';
  refresh();
  assert.equal(clear.getAttribute('aria-disabled'), null);
  assert.equal(note, null);
  state.q = '';
});
