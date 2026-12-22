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

// ---------- week plan (public/features/week-plan.mjs) ----------

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

/** A mount point whose selects and add form can take focus, found from the markup it holds. */
function weekRoot() {
  const focused = [];
  const el = Object.assign(new EventTarget(), {
    innerHTML: '',
    querySelectorAll(sel) {
      if (sel !== '[data-move]') return [];
      return [...el.innerHTML.matchAll(/<select data-move="([^"]*)" data-from="([^"]*)"/g)].map(([, move, from]) => ({
        dataset: { move, from },
        focus: () => focused.push(`move:${move}:${from}`),
      }));
    },
    querySelector(sel) {
      if (sel === '[data-add] select[name="recipe"]' && el.innerHTML.includes('data-add')) {
        return { focus: () => focused.push('add:recipe') };
      }
      return null;
    },
  });
  return { el, focused };
}

async function withWindow(fn) {
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  try {
    return await fn();
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
  }
}

test('week plan: moving a meal to another day keeps keyboard focus on its day picker', async () => {
  const { mount } = await import('../public/features/week-plan.mjs');
  await withWindow(() => {
    const { el, focused } = weekRoot();
    const storage = memory();
    storage.setItem('rb:week-plan', JSON.stringify({ version: 1, items: [{ recipe: 'alpha', day: 'mon' }] }));
    const week = mount(el, { recipes: [makeRecipe('alpha', 1)], storage, css: false });

    // On Windows and Linux an arrow key on a closed <select> changes it and fires change at once.
    const picker = { dataset: { move: 'alpha', from: 'mon' }, value: 'tue' };
    fire(el, 'change', { closest: (sel) => (sel === '[data-move]' ? picker : null) });
    assert.deepEqual(week.getPlan().items, [{ recipe: 'alpha', day: 'tue', id: 'alpha|mon' }], 'the meal keeps the id it had on Monday');
    assert.deepEqual(focused, ['move:alpha:tue'], 'focus is on the redrawn picker, now under Tuesday');

    // To "any day" (value ""), and back.
    fire(el, 'change', { closest: (sel) => (sel === '[data-move]' ? { dataset: { move: 'alpha', from: 'tue' }, value: '' } : null) });
    assert.deepEqual(focused.at(-1), 'move:alpha:');
    fire(el, 'change', { closest: (sel) => (sel === '[data-move]' ? { dataset: { move: 'alpha', from: '' }, value: 'wed' } : null) });
    assert.deepEqual(week.getPlan().items, [{ recipe: 'alpha', day: 'wed', id: 'alpha|mon' }]);
    assert.deepEqual(focused, ['move:alpha:tue', 'move:alpha:', 'move:alpha:wed']);
    week.destroy();
  });
});

test('week plan: a move that is not saved puts keyboard focus back on the picker under the old day', async () => {
  const { mount } = await import('../public/features/week-plan.mjs');
  await withWindow(() => {
    for (const day of ['mon', null]) {
      const { el, focused } = weekRoot();
      const items = [{ recipe: 'alpha', day }];
      const full = { getItem: () => JSON.stringify({ version: 1, items }), setItem() { throw new Error('quota'); } };
      const week = mount(el, { recipes: [makeRecipe('alpha', 1)], storage: full, css: false });
      const picker = { dataset: { move: 'alpha', from: day ?? '' }, value: 'tue' };
      fire(el, 'change', { closest: (sel) => (sel === '[data-move]' ? picker : null) });
      assert.deepEqual(week.getPlan().items, items, 'the plan stays as it was');
      assert.deepEqual(focused, [`move:alpha:${day ?? ''}`]);
      week.destroy();
    }
  });
});

test('week plan: adding a meal keeps keyboard focus in the add form', async () => {
  const { mount } = await import('../public/features/week-plan.mjs');
  await withWindow(() => {
    const { el, focused } = weekRoot();
    const week = mount(el, { recipes: [makeRecipe('alpha', 1)], storage: memory(), css: false });
    const form = { elements: { recipe: { value: 'alpha' }, day: { value: 'wed' } } };
    const submit = fire(el, 'submit', { closest: (sel) => (sel === '[data-add]' ? form : null) });
    assert.equal(submit.defaultPrevented, true);
    assert.deepEqual(week.getPlan().items.map(({ recipe, day }) => ({ recipe, day })), [{ recipe: 'alpha', day: 'wed' }]);
    assert.deepEqual(focused, ['add:recipe'], 'focus goes to the recipe picker, ready for the next meal');
    week.destroy();
  });
});

// ---------- filter panel sections (public/features/filters.mjs) ----------

test('filters: "Clear these" hides itself, so focus moves to its panel, never to a field that opens a phone keyboard', async () => {
  const { mount } = await import('../public/features/filters.mjs');
  const recipes = [makeRecipe('alpha', 1, { tags: ['quick'] })];
  for (const [section, filter] of [['without', { without: ['egg'] }], ['tags', { tags: ['quick'] }], ['nutrition', { minProtein: 30 }]]) {
    const focused = [];
    const el = Object.assign(new EventTarget(), {
      innerHTML: '',
      querySelector: (sel) => (sel === '.rbf-filters' ? { focus: () => focused.push(sel) } : null),
    });
    const panel = mount(el, { recipes, filter, persist: false, css: false, sections: [section] });
    assert.match(el.innerHTML, /data-clear>Clear these/);
    fire(el, 'click', { closest: (sel) => (sel === '[data-clear]' ? {} : null) });
    assert.match(el.innerHTML, /data-clear hidden/, 'the button just pressed is gone');
    assert.match(el.innerHTML, /<section class="rbf rbf-filters"[^>]* tabindex="-1"/, 'the panel can take focus');
    assert.deepEqual(focused, ['.rbf-filters'], `${section}: focus stays in the same panel`);
    panel.destroy();
  }
});

// ---------- household page (public/features/household.mjs, budget.mjs) ----------

/** A mount point that redraws on save; the submit button of a form it holds can take focus. */
function formRoot() {
  const focused = [];
  const root = Object.assign(new EventTarget(), {
    innerHTML: '',
    ownerDocument: { defaultView: { CustomEvent } },
    contains: () => true,
    querySelectorAll: () => [],
    querySelector(sel) {
      const kind = /^\[data-rb-form="([a-z-]+)"\] button\[type="submit"\]$/.exec(sel)?.[1];
      if (kind) return root.innerHTML.includes(`data-rb-form="${kind}"`) ? { focus: () => focused.push(kind) } : null;
      if (sel === '.rb-feature-status') return { textContent: '', setAttribute() {} };
      return null;
    },
  });
  return { root, focused };
}
const submitForm = (root, kind, values) => fire(root, 'submit', {
  dataset: { rbForm: kind },
  elements: { namedItem: (name) => (name in values ? { value: String(values[name]) } : null) },
});

test('household page: saving the household, the budget or a shop keeps keyboard focus on that form\'s button', async () => {
  const { mount: mountHousehold } = await import('../public/features/household.mjs');
  const { mount: mountBudget } = await import('../public/features/budget.mjs');
  const { defaultProfile } = await import('../lib/household.mjs');

  const household = formRoot();
  const h = mountHousehold(household.root, { storage: memory() });
  const p = defaultProfile();
  const fields = { portionSize: p.portionSize, vegetarianDays: p.vegetarianDays, cookingDays: p.cookingDays };
  for (const [k, v] of Object.entries(p.people)) fields[`people.${k}`] = v;
  for (const g of ['age', 'size']) for (const [k, v] of Object.entries(p.portionFactors[g])) fields[`factor.${g}.${k}`] = v;
  submitForm(household.root, 'household', fields);
  assert.match(household.root.innerHTML, /Household saved on this device/);
  assert.deepEqual(household.focused, ['household'], 'the redrawn form\'s Save button has focus');
  h.destroy();

  const budget = formRoot();
  const b = mountBudget(budget.root, { storage: memory(), today: '2026-12-10' });
  submitForm(budget.root, 'budget', { period: 'week', amount: '500', currency: 'SEK' });
  submitForm(budget.root, 'shop', { date: '2026-12-10', total: '120', currency: 'SEK', meals: '', note: '' });
  assert.match(budget.root.innerHTML, /2026-12-10 · /, 'the shop is recorded');
  assert.deepEqual(budget.focused, ['budget', 'shop'], 'Add shop keeps focus there for the next one');
  b.destroy();
});
