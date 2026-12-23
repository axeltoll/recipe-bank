// Accessibility of the feature modules: what a screen reader hears after Save, and where keyboard
// focus is after Import. Read from the modules through small stand-ins for the DOM; no browser runs here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { defaultProfile } from '../lib/household.mjs';
import { exportPack } from '../lib/pack.mjs';
import { mount as mountHousehold } from '../public/features/household.mjs';
import { mount as mountBudget } from '../public/features/budget.mjs';
import { mount as mountWeek, UNSAVED_NOTICE } from '../public/features/week-plan.mjs';
import { mount as mountPacks } from '../public/features/packs.mjs';
import { DAMAGED_NOTICE } from '../public/features/shared.mjs';
import { makeRecipe } from './helpers/bank.mjs';

// What the modules reach for on the page: events, and a place for a stylesheet link.
globalThis.document ??= Object.assign(new EventTarget(), { querySelectorAll: () => [], createElement: () => ({}), head: { append() {} } });
globalThis.window ??= new EventTarget();

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
};

// ---------- status lines ----------

/**
 * A status line as a redraw puts it on the page. `said` holds the words written into it afterwards: a live region is
 * read out when its words change, not when it arrives with them.
 */
function statusLine(drawn) {
  let text = drawn;
  const said = [];
  return {
    said,
    isConnected: true,
    get textContent() { return text; },
    set textContent(v) { text = String(v); if (text) said.push(text); },
    setAttribute() {},
  };
}

/** A mount point that makes a new status line from the markup of every redraw. */
function mountPoint() {
  const el = new EventTarget();
  let html = '';
  el.line = null;
  Object.defineProperty(el, 'innerHTML', {
    get: () => html,
    set(v) {
      html = String(v);
      const words = /class="rb-feature-status"[^>]*>([^<]*)</.exec(html)?.[1];
      if (el.line) el.line.isConnected = false;
      el.line = words == null ? null : statusLine(words);
    },
  });
  Object.assign(el, {
    querySelector: (sel) => (sel === '.rb-feature-status' ? el.line : null),
    querySelectorAll: () => [],
    contains: () => true,
    ownerDocument: { defaultView: { CustomEvent }, activeElement: null },
  });
  return el;
}

function submit(el, kind, values) {
  const event = new Event('submit', { cancelable: true });
  const form = { dataset: { rbForm: kind }, elements: { namedItem: (name) => ({ value: String(values[name] ?? '') }) } };
  Object.defineProperty(event, 'target', { value: form });
  el.dispatchEvent(event);
}

function profileFields(p = defaultProfile()) {
  const values = { portionSize: p.portionSize, vegetarianDays: p.vegetarianDays, cookingDays: p.cookingDays };
  for (const [k, v] of Object.entries(p.people)) values[`people.${k}`] = v;
  for (const group of ['age', 'size']) for (const [k, v] of Object.entries(p.portionFactors[group])) values[`factor.${group}.${k}`] = v;
  return values;
}

test('household: Save household is said, not only drawn: the redraw brings a new status line', async () => {
  const el = mountPoint();
  const part = mountHousehold(el, { storage: memoryStorage() });
  submit(el, 'household', profileFields());
  await tick(80);
  assert.deepEqual(el.line?.said, ['Household saved on this device.']);
  assert.equal(el.line.textContent, 'Household saved on this device.');
  part.destroy();
});

test('household: a Save this browser does not keep says so', async () => {
  const el = mountPoint();
  const blocked = { getItem: () => null, setItem() { throw new Error('quota'); } };
  const part = mountHousehold(el, { storage: blocked });
  submit(el, 'household', profileFields());
  await tick(80);
  assert.deepEqual(el.line?.said, ['Storage unavailable or unreadable. Changes last until you leave this page.']);
  part.destroy();
});

test('budget: Save budget and Add shop are said, not only drawn', async () => {
  const el = mountPoint();
  const part = mountBudget(el, { storage: memoryStorage(), today: '2026-11-11', household: defaultProfile() });
  submit(el, 'budget', { period: 'week', amount: '500', currency: 'SEK' });
  await tick(80);
  assert.deepEqual(el.line?.said, ['Saved on this device.'], 'Save budget');
  submit(el, 'shop', { date: '2026-11-10', total: '120', currency: 'SEK' });
  await tick(80);
  assert.deepEqual(el.line?.said, ['Saved on this device.'], 'Add shop');
  part.destroy();
});

test('household and budget: with a damaged record the notice is also said after Save, not only drawn', async () => {
  const damaged = { getItem: () => '{"cut off', setItem() { assert.fail('damaged text is never written over'); } };
  const home = mountPoint();
  const household = mountHousehold(home, { storage: damaged });
  submit(home, 'household', profileFields());
  const el = mountPoint();
  const budget = mountBudget(el, { storage: damaged, today: '2026-11-11', household: defaultProfile() });
  submit(el, 'shop', { date: '2026-11-10', total: '120', currency: 'SEK' });
  await tick(80);
  assert.deepEqual(home.line?.said, [DAMAGED_NOTICE]);
  assert.deepEqual(el.line?.said, [DAMAGED_NOTICE]);
  household.destroy();
  budget.destroy();
});

const removeShop = (el, index) => {
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: (sel) => (sel === '[data-rb-remove]' ? { dataset: { rbRemove: String(index) } } : null) } });
  el.dispatchEvent(click);
};

test('budget: Remove and Import are said when no Undo toast says them, or when storage did not keep them', async () => {
  const csv = 'date,total,currency,meals,note\n2026-11-10,12,SEK,,\n';
  const el = mountPoint();
  const plain = mountBudget(el, { storage: memoryStorage(), today: '2026-11-11', household: defaultProfile() });
  submit(el, 'shops-csv', { csv });
  await tick(80);
  assert.deepEqual(el.line?.said, ['Saved on this device.'], 'Import without a toast');
  removeShop(el, 0);
  await tick(80);
  assert.deepEqual(el.line?.said, ['Saved on this device.'], 'Remove without a toast');
  plain.destroy();

  const full = { getItem: () => null, setItem() { throw new Error('quota'); } };
  const toasted = mountBudget(el, { storage: full, today: '2026-11-11', household: defaultProfile(), undoToast() {} });
  submit(el, 'shops-csv', { csv });
  removeShop(el, 0);
  await tick(80);
  assert.deepEqual(el.line?.said, ['Storage unavailable or unreadable. Changes last until you leave this page.']);
  toasted.destroy();

  const kept = mountBudget(el, { storage: memoryStorage(), today: '2026-11-11', household: defaultProfile(), undoToast() {} });
  submit(el, 'shops-csv', { csv });
  await tick(80);
  assert.deepEqual(el.line?.said, [], 'the toast says it');
  submit(el, 'shops-csv', { csv: 'date,total,currency,meals,note\n' });
  assert.equal(el.line.textContent, 'No shops in that CSV.');
  kept.destroy();
});

test('week plan: a change this browser does not keep is said, not only drawn', async () => {
  const el = mountPoint();
  const blocked = { getItem: () => null, setItem() { throw new Error('quota'); } };
  const plan = mountWeek(el, { recipes: [makeRecipe('alpha', 1)], storage: blocked, css: false });
  assert.equal(el.line, null, 'no notice before a change');
  assert.equal(plan.add('alpha'), false);
  await tick(80);
  assert.deepEqual(el.line?.said, [UNSAVED_NOTICE]);
  plan.destroy();
});

// ---------- packs: focus after Import ----------

/** The packs panel over stand-ins, with `pack` opened. `page.focused` is what holds keyboard focus. */
async function openPack(pack, options = {}) {
  const page = { body: { name: 'body' }, focused: null };
  const focusable = (props) => {
    const one = { ...props, focus() { if (!one.disabled && one.connected) page.focused = one; } };
    return one;
  };
  // The plan part: every redraw makes a new Import button and a new title; the ones before leave the page.
  const plan = { drawn: [], button: null, title: null };
  Object.defineProperty(plan, 'innerHTML', {
    get: () => '',
    set(html) {
      for (const old of plan.drawn) old.connected = false;
      const tag = /<button[^>]*data-act="import"[^>]*>/.exec(html)?.[0];
      plan.button = tag ? focusable({ name: 'import', disabled: /\sdisabled[\s>]/.test(tag), connected: true }) : null;
      plan.title = /class="pk-plan-title"[^>]*tabindex="-1"/.test(html) ? focusable({ name: 'title', connected: true }) : null;
      plan.drawn = [plan.button, plan.title].filter(Boolean);
    },
  });
  const nodes = new Map([['plan', plan]]);
  const node = (name) => nodes.get(name)
    ?? nodes.set(name, { dataset: {}, value: '', textContent: '', innerHTML: '', hidden: false }).get(name);
  const win = Object.assign(new EventTarget(), { location: { hash: '', href: 'http://127.0.0.1:4780/#/packs' } });
  const doc = {
    defaultView: win,
    documentElement: { dataset: {} },
    body: page.body,
    get activeElement() { return page.focused?.connected && !page.focused.disabled ? page.focused : page.body; },
  };
  const element = Object.assign(new EventTarget(), {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    ownerDocument: doc,
    querySelector(sel) {
      if (sel === '[data-act="import"]') return plan.button;
      if (sel === '.pk-plan-title') return plan.title;
      const name = /^\[data-el="([^"]+)"\]$/.exec(sel)?.[1];
      if (name) return node(name);
      if (sel.startsWith('[data-include=')) return { focus() {} };
      return null;
    },
    querySelectorAll: () => [],
    contains: () => true,
  });
  const recipes = [makeRecipe('alpha', 1), makeRecipe('beta', 2)];
  const fetch = async (url, init) => (init?.method === 'POST'
    ? { ok: true, status: 201, json: async () => ({ created: ['alpha', 'beta'], skipped: [], counts: {}, dequeued: [] }) }
    : { ok: true, status: 200, json: async () => ({ recipes }) });
  mountPacks(element, { recipes: [], static: false, readHash: false, fetch, ...options });
  const text = JSON.stringify(pack);
  node('file').files = [{ size: text.length, text: async () => text }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: node('file') });
  element.dispatchEvent(change);
  await tick(5);
  return {
    page,
    plan,
    pressImport() {
      plan.button.focus(); // a keyboard press: the button has focus
      const click = new Event('click');
      Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
      element.dispatchEvent(click);
    },
  };
}
const two = () => exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 'Two' });

test('packs: after Import, keyboard focus is back on the Import button, not lost with the redrawn plan', async () => {
  const explainDisabled = (btn, reason) => { btn.why = reason; };
  const { page, plan, pressImport } = await openPack(two(), { explainDisabled });
  pressImport();
  await tick(20);
  assert.ok(plan.button?.why, 'the button says why it is gray now: everything is in the bank');
  assert.ok(page.focused === plan.button && plan.button.connected, `focus is on ${page.focused?.name ?? 'nothing'}`);
});

test('packs: after Import, a natively disabled Import button hands focus to the pack title', async () => {
  const { page, plan, pressImport } = await openPack(two());
  pressImport();
  await tick(20);
  assert.equal(plan.button?.disabled, true);
  assert.ok(page.focused === plan.title && plan.title.connected, `focus is on ${page.focused?.name ?? 'nothing'}`);
});

// ---------- the editor's video ----------

test('editor: the video frame is named after the recipe, not "Recipe video" for every recipe (AUDIT A6)', async () => {
  const source = await readFile(new URL('../public/features/recipe-editor.mjs', import.meta.url), 'utf8');
  const frame = /<iframe[^>]*>/.exec(source)?.[0] ?? '';
  assert.ok(frame, 'the editor has a video frame');
  assert.doesNotMatch(frame, /title="Recipe video"/);
  assert.match(frame, /title="\$\{esc\(`Video: \$\{/);
});
