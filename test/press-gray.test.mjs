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
  assert.equal(el.focused?.tag ?? null, null, 'the first draw takes no focus');
  el.press(1);
  assert.match(el.focused?.tag ?? '', /aria-label="More"/);
  el.press(-1);
  assert.match(el.focused?.tag ?? '', /aria-label="Fewer"/);
  el.press(-1);
  assert.match(el.focused?.tag ?? '', /aria-label="Fewer"/);
  assert.equal(el.focused.why, 'Already at 1 serving', 'the reason is on the button before it takes focus');
  scaler.setFactor(2);
  assert.equal(el.focused?.tag ?? null, null, 'a redraw nobody pressed for takes no focus');
  scaler.update({ factor: 1 });
  assert.equal(el.focused?.tag ?? null, null);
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

// ---------- editor ----------

/** The editor over stand-ins: `type(i, value)` types a time for step i, `play(i)` is its ▶ button. */
function editorWith(steps, options) {
  const stub = () => ({ innerHTML: '', textContent: '', classList: { toggle() {} }, querySelector: () => null, addEventListener() {} });
  const body = Object.assign(buttonsRoot(), {
    querySelectorAll: () => body.buttons.filter((b) => b.disabled && b.tag.includes('data-action="play"')),
  });
  body.querySelector = () => null;
  const play = (i) => body.buttons.filter((b) => b.tag.includes('data-action="play"'))[i];
  const parts = new Map([['.re-body', body]]);
  const root = Object.assign(new EventTarget(), {
    querySelector: (sel) => parts.get(sel) ?? parts.set(sel, stub()).get(sel),
    contains: () => true,
    remove() {},
  });
  const saved = { document: globalThis.document, raf: globalThis.requestAnimationFrame };
  globalThis.document = { documentElement: { dataset: {} }, querySelector: () => ({}), createElement: () => root };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame ??= () => {};
  const recipe = makeRecipe('alpha', 1);
  recipe.components[0].steps = steps;
  mountEditor({ append() {} }, { recipe, recipes: [], ...options });
  return {
    play,
    type(i, value) {
      const field = { dataset: { path: `components.0.steps.${i}.t` }, value };
      field.closest = (sel) => (sel === '[data-path]' ? field : { querySelector: () => play(i) });
      fire(root, 'input', field);
    },
    focused: () => body.focused,
    restore() { globalThis.document = saved.document; globalThis.requestAnimationFrame = saved.raf; },
  };
}

test('editor: ▶ says to add a time, and the reason follows what is typed without moving focus', () => {
  const editor = editorWith([{ text: 'Fry.', t: 17 }, { text: 'Serve.' }], { explainDisabled });
  try {
    assert.equal(editor.play(0).why, null, 'this step has a time');
    assert.equal(editor.play(1).disabled, false, 'gray, but focusable');
    assert.equal(editor.play(1).why, 'Add a time like 1:23 to this step');
    editor.type(1, '1:23');
    assert.equal(editor.play(1).why, null);
    editor.type(1, '1:');
    assert.equal(editor.play(1).why, 'Add a time like 1:23 to this step');
    editor.type(0, '');
    assert.equal(editor.play(0).why, 'Add a time like 1:23 to this step');
    assert.equal(editor.play(0).disabled, false);
    assert.equal(editor.focused()?.tag ?? null, null);
  } finally {
    editor.restore();
  }
});

test('editor: without explainDisabled, ▶ is natively disabled while the step has no time', () => {
  const editor = editorWith([{ text: 'Fry.' }], {});
  try {
    assert.equal(editor.play(0).disabled, true);
    editor.type(0, '0:17');
    assert.equal(editor.play(0).disabled, false);
    editor.type(0, '');
    assert.equal(editor.play(0).disabled, true);
  } finally {
    editor.restore();
  }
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

// ---------- wiring and looks ----------

test('the installers hand rb.explainDisabled to the scaler, the editor and packs', async () => {
  const read = (name) => readFile(new URL(`../public/features/${name}`, import.meta.url), 'utf8');
  for (const [file, mounts] of [['scale-feature.js', 1], ['editor-feature.js', 2], ['packs-feature.js', 1]]) {
    assert.equal((await read(file)).match(/explainDisabled: rb\.explainDisabled/g)?.length, mounts, file);
  }
});

test('a gray button with a reason looks like a disabled one and has no hover', async () => {
  for (const file of ['scale.css', 'recipe-editor.css', 'packs.css']) {
    const css = await readFile(new URL(`../public/features/${file}`, import.meta.url), 'utf8');
    const [, gray] = css.match(/:disabled,\s*[^{]*\[aria-disabled='true'\] \{([^}]*)\}/) ?? [];
    assert.match(gray ?? '', /cursor: not-allowed;/, file);
    // The dashboard's gray (test/design.test.mjs), through the module's own names for the same tokens.
    assert.match(gray, /border-color: var\(--(?:_rule|re-rule|pk-rule)\);/, file);
    assert.match(gray, /background: var\(--(?:_inset|re-bg-2|pk-bg-2)\);/, file);
    assert.match(gray, /color: var\(--(?:_muted|re-muted|pk-muted)\);/, file);
    assert.doesNotMatch(gray, /opacity/, file);
    // Forced colours drop these fills: the browser grays only a real `disabled`.
    assert.match(css, /@media \(forced-colors: active\) \{[^@]*\[aria-disabled='true'\] \{ border-color: GrayText; color: GrayText; \}/, file);
    const hovers = css.match(/^.*(?:rbf-btn|re-icon|pk-btn|pk-primary).*:hover.*$/gm);
    assert.ok(hovers.length, file);
    for (const line of hovers) assert.match(line, /:not\(\[aria-disabled='true'\]\)/, `${file}: ${line}`);
  }
});

test('the dashboard\'s own buttons: a gray one has no hover and does not shrink when pressed', async () => {
  const css = (await readFile(new URL('../public/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/[^{};]*\.btn\b[^{};]*:(?:hover|active)\b[^{};]*(?=\{)/g)].flatMap(([selectors]) => selectors.split(/,(?![^(]*\))/));
  assert.ok(rules.some((r) => r.includes(':active')) && rules.filter((r) => r.includes(':hover')).length >= 3, 'the rules were found');
  // :where() adds no weight, so these rules win and lose against the others as before.
  for (const rule of rules) assert.ok(rule.includes(":not(:where(:disabled, [aria-disabled='true'])):"), rule.trim());
});
