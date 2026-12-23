// The packs panel's pure renderers. Importing the module must not touch the DOM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderPicker, renderPlan, esc, mount, importMessage } from '../public/features/packs.mjs';
import { exportPack, planImport, readPack, packFromRead, applyImport, PACK_FORMAT, MAX_PACK_CHARS } from '../lib/pack.mjs';
import { makeRecipe, longLinkPackText, LONG_LINK_RECIPES } from './helpers/bank.mjs';

const HTML = '<img src=x onerror=alert(1)>';

test('the module loads without a DOM and exports mount', () => {
  assert.equal(typeof mount, 'function');
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('renderPicker escapes titles and creators, ticks selected ids and filters', () => {
  const recipes = [
    makeRecipe('alpha', 1, { title: HTML, creator: { name: '"Chef" <b>' } }),
    makeRecipe('beta', 2, { title: 'Banana milk', tags: ['drink'] }),
  ];
  const html = renderPicker(recipes, new Set(['beta']));
  assert.ok(!html.includes('<img'), 'no raw HTML from data');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&quot;Chef&quot; &lt;b&gt;'));
  assert.match(html, /data-pick="beta" checked/);
  assert.match(html, /data-pick="alpha" >/);
  const filtered = renderPicker(recipes, new Set(), 'DRINK');
  assert.ok(filtered.includes('Banana milk'));
  assert.ok(!filtered.includes('data-pick="alpha"'));
  assert.match(renderPicker(recipes, new Set(), 'zzz'), /No recipe matches/);
  assert.match(renderPicker([], new Set()), /No recipes in the bank yet/);
});

test('renderPlan escapes everything that comes from a pack', () => {
  const bad = makeRecipe('broken', 3);
  bad.components[0].ingredients[1].basis = '<script>alert(1)</script>';
  const pack = exportPack([makeRecipe('alpha', 4, { title: HTML }), makeRecipe('dup', 1)], { title: `Pack ${HTML}` });
  pack.recipes.push(bad);
  const plan = planImport(pack, [makeRecipe('alpha', 1)]);
  assert.deepEqual(plan.counts, { new: 0, conflict: 1, duplicate: 1, invalid: 1 });

  const html = renderPlan(plan, { include: new Set([0]), canImport: true });
  assert.ok(!/<img|<script/i.test(html), 'no raw HTML from data');
  assert.ok(html.includes('Pack &lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'problems are shown, escaped');
  assert.match(html, /saved as <code>alpha-2<\/code> because <code>alpha<\/code> is taken/);
  assert.match(html, /same video as <a href="#\/r\/alpha">alpha<\/a>/);
  assert.match(html, /data-include="0" {2}checked/);
  assert.match(html, /data-include="1" disabled/);
  assert.match(html, /Import 1 recipe</);
  assert.match(html, /1 renamed · 1 already in your bank · 1 can’t be imported/);
});

test('renderPlan: import button state and the static-copy note', () => {
  const plan = planImport(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)]), []);
  assert.match(renderPlan(plan, { include: new Set([0, 1]), canImport: true }), /Import 2 recipes<\/button>/);
  assert.match(renderPlan(plan, { include: new Set(), canImport: true }), /data-act="import" disabled/);
  assert.match(renderPlan(plan, { include: new Set([0]), canImport: true, busy: true }), /disabled>Importing…/);
  const staticHtml = renderPlan(plan, { include: new Set([0, 1]), canImport: false });
  assert.ok(!staticHtml.includes('data-act="import"'));
  assert.ok(staticHtml.includes('<p class="pk-note">This online copy can’t save recipes. To import them, open the pack in a Recipe Bank on a computer of your own.</p>'), staticHtml);
  assert.doesNotMatch(staticHtml, /npm start|scripts\/pack\.mjs/, 'no commands for a visitor to the online copy');
});

test('renderPlan shows wrapper errors escaped', () => {
  const html = renderPlan({ ok: false, errors: ['<b>bad</b>'], items: [] });
  assert.match(html, /role="alert">&lt;b&gt;bad&lt;\/b&gt;</);
  const real = renderPlan(planImport(JSON.stringify({ format: PACK_FORMAT, version: 7, recipes: [] }), []));
  assert.match(real, /newer Recipe Bank/);
});

test('packs.css uses custom properties for every colour and spacing value', async () => {
  const css = await readFile(new URL('../public/features/packs.css', import.meta.url), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Literal colours may only appear where a custom property is defined.
  for (const line of rules.split('\n')) {
    if (/^\s*--[\w-]+\s*:/.test(line)) continue;
    assert.doesNotMatch(line, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/i, `literal colour: ${line.trim()}`);
    const m = line.match(/^\s*(margin|padding|gap|row-gap|column-gap)[\w-]*\s*:\s*([^;]+);/);
    if (m) assert.match(m[2], /^(?:var\(--[\w-]+\)|0|auto)(?:\s+(?:var\(--[\w-]+\)|0|auto))*$/, `spacing via custom properties: ${line.trim()}`);
  }
});

// Just enough DOM for mount(): every [data-el] is one stub element, and nothing touches a global document.
function fakePanel() {
  const els = new Map();
  const el = (sel) => els.get(sel) ?? els.set(sel, { dataset: {}, value: '', textContent: '', innerHTML: '', hidden: false }).get(sel);
  const win = Object.assign(new EventTarget(), { location: { hash: '', href: 'http://localhost/' }, fetch: async () => { throw new Error('offline'); } });
  const element = Object.assign(new EventTarget(), {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
    querySelector: el,
    querySelectorAll: () => [],
    contains: () => true,
  });
  return { element, el };
}

test('the file input is cleared on each pick, so the same file can be opened again', async () => {
  const { element, el } = fakePanel();
  const panel = mount(element, { recipes: [], static: false });
  const input = el('[data-el="file"]');
  let reads = 0;
  const file = { size: 20, text: async () => { reads++; return '{ not json'; } };
  const pick = () => {
    input.files = [file];
    input.value = 'C:\\fakepath\\pack.json';
    const e = new Event('change');
    Object.defineProperty(e, 'target', { value: input });
    element.dispatchEvent(e);
  };
  pick();
  assert.equal(input.value, '');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reads, 1);
  assert.match(el('[data-el="plan"]').innerHTML, /not a JSON file/);
  pick();
  assert.equal(input.value, '');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reads, 2);
  panel.destroy();
});

test('importMessage: a recipe the server could not write is named with its reason, never reported as success', () => {
  assert.deepEqual(importMessage({ created: ['alpha'], skipped: [] }), ['Imported 1 recipe: alpha.', 'ok']);
  const [text, kind] = importMessage({
    created: ['alpha'],
    skipped: [{ index: 1, id: 'beta', reason: 'the id is too long for a file name' }, { index: 2, id: 'gamma', reason: 'not selected' }],
  });
  assert.equal(text, 'Imported 1 recipe: alpha. Not imported: beta (the id is too long for a file name).');
  assert.equal(kind, 'error');
  assert.deepEqual(importMessage({ created: [], skipped: [{ index: 0, id: 'alpha', reason: 'the recipe file could not be written' }] }),
    ['Not imported: alpha (the recipe file could not be written).', 'error']);
  assert.deepEqual(importMessage({ created: [], skipped: [{ index: 0, id: 'x', reason: 'not selected' }] }),
    ['Nothing was imported; those recipes are already in your bank.', '']);
});

/** A packs panel whose nodes disappear when it is destroyed, as they do after leaving the page. */
function removablePanel(options = {}) {
  const nodes = new Map();
  const node = (name) => {
    if (!nodes.has(name)) {
      let hidden = false;
      let hiddenWrites = 0;
      const el = {
        dataset: {},
        value: '',
        textContent: '',
        innerHTML: '',
        files: null,
        select() {},
        hiddenWrites: () => hiddenWrites,
      };
      Object.defineProperty(el, 'hidden', {
        get() { return hidden; },
        set(value) { hidden = value; hiddenWrites += 1; },
      });
      nodes.set(name, el);
    }
    return nodes.get(name);
  };
  let html = '';
  const win = Object.assign(new EventTarget(), {
    location: { hash: '', href: '/packs' },
    navigator: { clipboard: options.clipboard ?? { async writeText() {} } },
    fetch: async () => { throw new Error('offline'); },
    setTimeout,
  });
  const element = Object.assign(new EventTarget(), {
    classList: { add() {}, remove() {} },
    ownerDocument: {
      defaultView: win,
      documentElement: { dataset: {} },
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    },
    querySelector(sel) {
      const name = /\[data-el="([^"]+)"\]/.exec(sel)?.[1];
      if (!name || !html.includes(`data-el="${name}"`)) return null;
      return node(name);
    },
    querySelectorAll: () => [],
    contains: () => true,
  });
  Object.defineProperty(element, 'innerHTML', {
    get() { return html; },
    set(value) { html = String(value ?? ''); },
  });
  const panel = mount(element, { static: false, readHash: false, recipes: options.recipes ?? [], ...options, fetch: options.fetch });
  return { element, panel, node, win };
}

function act(element, name) {
  const event = new Event('click');
  Object.defineProperty(event, 'target', { value: { closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) } });
  element.dispatchEvent(event);
}

test('a late copy, import or open after leaving packs does not touch a removed status line', async (t) => {
  const errors = [];
  const onRejection = (error) => errors.push(error);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  let rejectCopy;
  const copy = removablePanel({
    recipes: [makeRecipe('alpha', 1)],
    clipboard: { writeText: () => new Promise((_, reject) => { rejectCopy = reject; }) },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pick = new Event('change');
  Object.defineProperty(pick, 'target', { value: { dataset: { pick: 'alpha' }, checked: true } });
  copy.element.dispatchEvent(pick);
  act(copy.element, 'link');
  const linkOut = copy.node('link-out');
  const writesAtAwait = linkOut.hiddenWrites();
  copy.panel.destroy();
  rejectCopy(new Error('clipboard unavailable'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(linkOut.hiddenWrites(), writesAtAwait, 'the copy result must not update the link field after destroy');
  assert.equal(copy.node('share-status').textContent, '');

  let imported = 0;
  let releaseImport;
  const importer = removablePanel({
    recipes: [makeRecipe('alpha', 1)],
    onImported: () => { imported += 1; },
    fetch: (url) => (String(url).includes('/api/packs/import')
      ? new Promise((resolve) => {
        releaseImport = () => resolve({
          ok: true,
          status: 200,
          json: async () => ({ created: ['beta'], skipped: [] }),
        });
      })
      : { ok: true, json: async () => ({ recipes: [], invalid: [] }) }),
  });
  const pack = JSON.stringify(exportPack([makeRecipe('beta', 2)], { title: 't' }));
  const file = importer.node('file');
  file.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: file });
  importer.element.dispatchEvent(change);
  await new Promise((resolve) => setTimeout(resolve, 0));
  act(importer.element, 'import');
  importer.panel.destroy();
  releaseImport();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(imported, 1, 'a finished import still tells the page to reload the bank');

  let releaseText;
  const opener = removablePanel({ recipes: [] });
  const input = opener.node('file');
  input.files = [{ size: 8, text: () => new Promise((resolve) => { releaseText = () => resolve('{'); }) }];
  const open = new Event('change');
  Object.defineProperty(open, 'target', { value: input });
  opener.element.dispatchEvent(open);
  opener.panel.destroy();
  releaseText();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(errors, []);
});

test('the import status line survives the refresh after an import', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1)], { title: 't' }));
  const fetch = async (url) => ({
    ok: true,
    json: async () => (String(url).includes('/api/packs/import')
      ? { created: [], skipped: [{ index: 0, id: 'alpha', reason: 'the recipe file could not be written' }] }
      : { recipes: [], invalid: [] }),
  });
  const panel = mount(element, { recipes: [], static: false, fetch, readHash: false });
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));
  const status = el('[data-el="import-status"]');
  assert.equal(status.textContent, 'Not imported: alpha (the recipe file could not be written).');
  assert.equal(status.dataset.kind, 'error');
  panel.destroy();
});

test('a failed reload after a successful import keeps the confirmation and the bank, and shows nothing as new (#25)', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 't' }));
  const posted = [];
  const fetch = async (url, init) => {
    if (!String(url).includes('/api/packs/import')) throw new Error('offline'); // the reload of the bank
    posted.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ created: ['alpha'], skipped: [{ index: 1, id: 'beta', reason: 'not selected' }] }) };
  };
  // The bank already holds beta's video; alpha is new.
  const panel = mount(element, { recipes: [makeRecipe('beta', 2)], static: false, fetch, readHash: false });
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(el('[data-el="plan"]').innerHTML, /data-status="new"/);
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(posted.map((p) => p.include), [[0]]);
  const status = el('[data-el="import-status"]');
  assert.equal(status.textContent, 'Imported 1 recipe: alpha.');
  assert.equal(status.dataset.kind, 'ok');
  const plan = el('[data-el="plan"]').innerHTML;
  assert.doesNotMatch(plan, /data-status="(new|conflict)"/, 'the recipe just imported is not offered again');
  assert.match(plan, /same video as <a href="#\/r\/alpha">alpha<\/a>/);
  assert.match(plan, /same video as <a href="#\/r\/beta">beta<\/a>/, 'the bank from before the import is kept');
  assert.match(plan, /data-act="import" disabled/);
  panel.destroy();
});

test('after an import the page gets the recipes as the server wrote them, and an older stored bank offers nothing twice', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 't' }));
  // The bank has another video under the id alpha, so the server writes alpha-2. The network is lost after the import:
  // the worker answers with the bank it stored before.
  const before = [makeRecipe('alpha', 9)];
  const fetch = async (url) => ({
    ok: true,
    json: async () => (String(url).includes('/api/packs/import')
      ? { created: ['alpha-2', 'beta'], skipped: [] }
      : { recipes: before, invalid: [] }),
  });
  const calls = [];
  const panel = mount(element, { recipes: before, static: false, fetch, readHash: false, onImported: (...args) => calls.push(args) });
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][0], ['alpha-2', 'beta']);
  assert.deepEqual(calls[0][1].map((r) => [r.id, r.video.id]), [
    ['alpha-2', makeRecipe('alpha', 1).video.id], ['beta', makeRecipe('beta', 2).video.id]]);
  assert.doesNotMatch(el('[data-el="plan"]').innerHTML, /data-status="(new|conflict)"/, 'nothing just imported is offered again');
  panel.destroy();
});

/** Open `pack` in a mounted panel, press Import and wait for the end. */
async function importPack(element, el, pack) {
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));
}

test('the offline worker\'s empty stand-in after an import does not empty the bank of the panel', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1)], { title: 't' }));
  const fetch = async (url) => (String(url).includes('/api/packs/import')
    ? { ok: true, json: async () => ({ created: ['alpha'], skipped: [] }) }
    : { ok: true, headers: new Headers({ 'x-rb-fallback': '1' }), json: async () => ({ recipes: [], invalid: [] }) });
  const panel = mount(element, { recipes: [makeRecipe('beta', 2)], static: false, fetch, readHash: false });
  await importPack(element, el, pack);
  assert.equal(el('[data-el="import-status"]').textContent, 'Imported 1 recipe: alpha.');
  const pick = el('[data-el="pick"]').innerHTML;
  assert.match(pick, /data-pick="alpha"/);
  assert.match(pick, /data-pick="beta"/, 'the recipes from before are still there to share');
  panel.destroy();
  // Opened without a network and without a stored copy: not "No recipes in the bank yet".
  const fresh = fakePanel();
  const opened = mount(fresh.element, { static: false, fetch, readHash: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.match(fresh.el('[data-el="pick"]').innerHTML, /Couldn’t load the recipes/);
  opened.destroy();
});

test('only what the server lists as created joins the bank, and a skipped entry without a number skips nothing', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('gamma', 3)], { title: 't' }));
  let created = ['alpha'];
  let skipped = [];
  const fetch = async (url) => ({ ok: true, json: async () => (String(url).includes('/api/packs/import') ? { created, skipped } : { recipes: [], invalid: [] }) });
  const calls = [];
  const options = { recipes: [], static: false, fetch, readHash: false, onImported: (...args) => calls.push(args[1].map((r) => r.id)) };
  let panel = mount(element, options);
  await importPack(element, el, pack);
  assert.deepEqual(calls, [['alpha']]);
  assert.doesNotMatch(el('[data-el="pick"]').innerHTML, /data-pick="gamma"/, 'the server did not write it');
  panel.destroy();

  created = ['alpha-2', 'gamma-2'];
  skipped = [{ index: null, id: 'x', reason: 'y' }];
  const second = fakePanel();
  panel = mount(second.element, options);
  await importPack(second.element, second.el, pack);
  assert.deepEqual(calls[1], ['alpha-2', 'gamma-2']);
  panel.destroy();
});

test('an import the server does not answer says how to start it, in the words of the Add dialog', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1)], { title: 't' }));
  const panel = mount(element, { recipes: [makeRecipe('beta', 2)], static: false, fetch: async () => { throw new TypeError('Failed to fetch'); }, readHash: false });
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));
  const status = el('[data-el="import-status"]');
  assert.equal(status.textContent, 'The Recipe Bank server is not answering. Start it with npm start, then try again.');
  assert.equal(status.dataset.kind, 'error');
  panel.destroy();
});

test('after a failed reload the share list offers the imported recipe and reopening the pack shows it as in the bank', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1)], { title: 't' }));
  const fetch = async (url) => {
    if (!String(url).includes('/api/packs/import')) throw new Error('offline'); // the reload of the bank
    return { ok: true, json: async () => ({ created: ['alpha'], skipped: [] }) };
  };
  const panel = mount(element, { recipes: [makeRecipe('beta', 2)], static: false, fetch, readHash: false });
  const input = el('[data-el="file"]');
  const open = async () => {
    input.files = [{ size: pack.length, text: async () => pack }];
    const change = new Event('change');
    Object.defineProperty(change, 'target', { value: input });
    element.dispatchEvent(change);
    await new Promise((r) => setTimeout(r, 10));
  };
  await open();
  assert.match(el('[data-el="plan"]').innerHTML, /data-status="new"/);
  assert.doesNotMatch(el('[data-el="pick"]').innerHTML, /data-pick="alpha"/);
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(el('[data-el="import-status"]').textContent, 'Imported 1 recipe: alpha.');

  const pick = el('[data-el="pick"]').innerHTML;
  assert.match(pick, /data-pick="alpha"/, 'the share list offers the recipe just imported');
  assert.match(pick, /data-pick="beta"/, 'and keeps the bank from before');
  await open();
  const plan = el('[data-el="plan"]').innerHTML;
  assert.doesNotMatch(plan, /data-status="(new|conflict)"/, 'opening the pack again does not offer it as new');
  assert.match(plan, /same video as <a href="#\/r\/alpha">alpha<\/a>/);
  panel.destroy();
});

// ---------- #pack= links through packs-feature.js (#19) ----------

/** A panel mount point whose [data-el] nodes are made fresh each time the route draws, as the router does. */
function routeRoot(win) {
  let panel = null;
  const makePanel = () => {
    const nodes = new Map();
    let html = '';
    const element = Object.assign(new EventTarget(), {
      classList: { add() {}, remove() {} },
      ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
      querySelector(sel) {
        const name = /\[data-el="([^"]+)"\]/.exec(sel)?.[1];
        if (!name || !html.includes(`data-el="${name}"`)) return null;
        if (!nodes.has(name)) {
          const node = { dataset: {}, value: '', textContent: '', innerHTML: '', hidden: false };
          node.requestSubmit = () => {
            const submit = new Event('submit', { cancelable: true });
            Object.defineProperty(submit, 'target', { value: node });
            element.dispatchEvent(submit);
          };
          nodes.set(name, node);
        }
        return nodes.get(name);
      },
      querySelectorAll: () => [],
      contains: () => true,
    });
    Object.defineProperty(element, 'innerHTML', { get: () => html, set: (v) => { html = String(v ?? ''); } });
    return element;
  };
  let html = '';
  const root = {
    renders: 0,
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = String(v);
      panel = makePanel();
      root.renders += 1;
    },
    querySelector(sel) {
      if (sel === '[data-part="packs"]') return panel;
      return panel?.querySelector(sel) ?? null;
    },
    plan: () => panel?.querySelector('[data-el="plan"]')?.innerHTML ?? '',
  };
  return root;
}

/**
 * Open `hash` on a page whose router and packs feature add their hashchange listeners in the given order.
 * hashchange is queued after the hash changes, as in a browser. `leaveTo` is a hash the reader moves to in that
 * same hashchange, before the feature swaps the link; `then` are hashes visited after things settle.
 * `until(root, loc)`, when given, is polled every 10 ms (for up to 5 s) until it returns true: use it to wait for
 * the state a test expects, since the feature reads the pack asynchronously. Without it, the wait is until every
 * queued hashchange is delivered, and 30 ms more.
 * Returns `{ root, loc }`: the route root and the location after things settle.
 */
async function openPackLink(hash, { featureFirst, leaveTo = null, then = [], until = null }) {
  const { install } = await import('../public/features/packs-feature.js');
  const listeners = [];
  let queued = 0;
  const fire = () => {
    queued += 1;
    setTimeout(() => {
      for (const fn of [...listeners]) fn({ type: 'hashchange' });
      queued -= 1;
    }, 0);
  };
  // Every queued hashchange has been delivered, however late; then 30 ms in which an unwanted pack would show up.
  const settled = async () => {
    while (queued) await new Promise((resolve) => setTimeout(resolve, 1));
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  const loc = {
    hash: '#/',
    get href() { return `http://127.0.0.1:4780/${loc.hash}`; },
    replace(h) { loc.hash = h; fire(); },
  };
  const win = Object.assign(new EventTarget(), { location: loc, fetch: async () => { throw new Error('offline'); } });
  const saved = { location: globalThis.location, history: globalThis.history, window: globalThis.window };
  globalThis.location = loc;
  globalThis.history = { replaceState: (s, t, url) => { loc.hash = url; } };
  globalThis.window = { addEventListener: (type, fn) => { if (type === 'hashchange') listeners.push(fn); } };
  const routes = new Map();
  const viewHandlers = [];
  const rb = {
    isStatic: false,
    recipes: () => [],
    addRoute: (name, def) => { routes.set(name, def); },
    on: (name, fn) => { if (name === 'view') viewHandlers.push(fn); },
    reload: async () => {},
    toast() {},
  };
  const root = routeRoot(win);
  const router = () => {
    const name = loc.hash === '#/packs' ? 'packs' : 'home';
    if (name === 'packs') routes.get('packs').render(root);
    for (const fn of viewHandlers) fn({ name });
  };
  try {
    if (featureFirst) install(rb);
    listeners.push(router);
    if (!featureFirst) install(rb);
    if (leaveTo) {
      const leave = () => {
        listeners.splice(listeners.indexOf(leave), 1);
        loc.hash = leaveTo;
        fire();
      };
      listeners.push(leave);
    }
    loc.hash = hash;
    fire();
    // The feature reads and decodes the pack asynchronously: with `until`, wait for that state (a busy CI host can
    // take far longer than a fixed pause); without it, a short pause for tests that assert something stays absent.
    if (until) {
      const deadline = Date.now() + 5000;
      while (!until(root, loc) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    } else {
      await settled();
    }
    for (const next of then) {
      loc.hash = next;
      fire();
      await settled();
    }
  } finally {
    Object.assign(globalThis, saved);
  }
  return { root, loc };
}

test('a #pack= link opens whichever hashchange listener runs first, the router\'s or the feature\'s (#19)', async () => {
  const { packLink } = await import('../lib/pack.mjs');
  const link = packLink(exportPack([makeRecipe('alpha', 1)], { title: 'Shared soups' }), 'http://127.0.0.1:4780/');
  const hash = link.slice(link.indexOf('#'));
  for (const featureFirst of [false, true]) {
    const opened = (root, loc) => loc.hash === '#/packs' && /Shared soups/.test(root.plan());
    const { root, loc } = await openPackLink(hash, { featureFirst, until: opened });
    assert.equal(loc.hash, '#/packs', `featureFirst=${featureFirst}`);
    assert.match(root.plan(), /Shared soups/, `the pack is open (featureFirst=${featureFirst})`);
    assert.match(root.plan(), /data-status="new"/);
  }
});

test('a #pack= link with a bad % escape shows the damaged-link message (#19)', async () => {
  for (const featureFirst of [false, true]) {
    const { root } = await openPackLink('#pack=%E0%A4%A', { featureFirst, until: (r) => /damaged or incomplete/.test(r.plan()) });
    assert.match(root.plan(), /This pack link is damaged or incomplete\./, `featureFirst=${featureFirst}`);
  }
});

test('a #pack= link left before it opens is not opened on a later visit to Share', async () => {
  const { packLink } = await import('../lib/pack.mjs');
  const link = packLink(exportPack([makeRecipe('alpha', 1)], { title: 'Shared soups' }), 'http://127.0.0.1:4780/');
  const hash = link.slice(link.indexOf('#'));
  for (const featureFirst of [false, true]) {
    const { root, loc } = await openPackLink(hash, { featureFirst, leaveTo: '#/', then: ['#/packs'] });
    assert.equal(loc.hash, '#/packs');
    assert.equal(root.renders, 1, `Share drew once, for the later visit (featureFirst=${featureFirst})`);
    assert.doesNotMatch(root.plan(), /Shared soups/, `the stale pack stays closed (featureFirst=${featureFirst})`);
  }
});

test('import posts the pack as the file gave it, so canonical links cannot push it over the size limit', async () => {
  const { element, el } = fakePanel();
  const pack = longLinkPackText();
  const ids = Array.from({ length: LONG_LINK_RECIPES }, (_, i) => `long-link-${i + 1}`);
  const positions = ids.map((_, i) => i);
  let sent = null;
  const fetch = async (url, init) => {
    if (String(url).includes('/api/packs/import')) sent = JSON.parse(init.body);
    return { ok: true, json: async () => (sent ? { created: ids, skipped: [] } : { recipes: [], invalid: [] }) };
  };
  const panel = mount(element, { recipes: [], static: false, fetch, readHash: false });
  const input = el('[data-el="file"]');
  input.files = [{ size: pack.length, text: async () => pack }];
  const change = new Event('change');
  Object.defineProperty(change, 'target', { value: input });
  element.dispatchEvent(change);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(el('[data-el="plan"]').innerHTML, new RegExp(`Import ${LONG_LINK_RECIPES} recipes`));
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => ({ dataset: { act: 'import' } }) } });
  element.dispatchEvent(click);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(sent, 'the import request was sent');
  assert.equal(sent.pack, pack);
  assert.deepEqual(sent.include, positions);
  // What the server does with it: readPack measures the size on what was sent.
  const read = readPack(sent.pack);
  assert.equal(read.ok, true, read.errors[0]);
  assert.ok(JSON.stringify(packFromRead(read)).length > MAX_PACK_CHARS);
  assert.equal(applyImport(planImport(read, []), { include: sent.include }).files.length, LONG_LINK_RECIPES);
  assert.equal(el('[data-el="import-status"]').dataset.kind, 'ok');
  panel.destroy();
});

// The worker's copy can be from before several saves: the list the panel has is newer.
test('an old stored copy after an import does not take an earlier save out of the panel', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('gamma', 3)], { title: 't' }));
  const fetch = async (url) => (String(url).includes('/api/packs/import')
    ? { ok: true, json: async () => ({ created: ['gamma'], skipped: [] }) }
    : { ok: true, headers: new Headers({ 'x-rb-saved': '2026-12-09T09:00:00.000Z' }), json: async () => ({ recipes: [makeRecipe('alpha', 1)], invalid: [] }) });
  const panel = mount(element, { recipes: [makeRecipe('alpha', 1), makeRecipe('beta', 2), makeRecipe('gamma', 9)], static: false, fetch, readHash: false });
  await importPack(element, el, pack);
  const pick = el('[data-el="pick"]').innerHTML;
  for (const id of ['alpha', 'beta', 'gamma']) assert.equal(pick.match(new RegExp(`data-pick="${id}"`, 'g'))?.length, 1, id);
  panel.destroy();
  // With no list from before (it could not be read), the copy is what there is, with what was imported.
  const fresh = fakePanel();
  let sent = false;
  const late = async (url) => {
    if (String(url).includes('/api/packs/import')) sent = true;
    else if (!sent) throw new Error('offline');
    return fetch(url);
  };
  const opened = mount(fresh.element, { static: false, fetch: late, readHash: false });
  await importPack(fresh.element, fresh.el, pack);
  assert.equal(sent, true);
  assert.equal(fresh.el('[data-el="import-status"]').textContent, 'Imported 1 recipe: gamma.');
  const both = fresh.el('[data-el="pick"]').innerHTML;
  for (const id of ['alpha', 'gamma']) assert.equal(both.match(new RegExp(`data-pick="${id}"`, 'g'))?.length, 1, id);
  opened.destroy();
});

test('a tick changed while the import runs changes nothing about what was imported', async () => {
  const { element, el } = fakePanel();
  const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 't' }));
  let sent;
  const calls = [];
  el('[data-include="0"]').focus = () => {}; // the box takes the focus back after the redraw
  const fetch = async (url, options) => {
    if (!String(url).includes('/api/packs/import')) return { ok: true, json: async () => ({ recipes: [], invalid: [] }) };
    sent = JSON.parse(options.body).include;
    const untick = new Event('change');
    Object.defineProperty(untick, 'target', { value: { checked: false, dataset: { include: '0' } } });
    element.dispatchEvent(untick);
    return { ok: true, json: async () => ({ created: ['alpha-2', 'beta-2'], skipped: [] }) };
  };
  const panel = mount(element, { recipes: [], static: false, fetch, readHash: false, onImported: (ids, recipes) => calls.push(recipes.map((r) => r.id)) });
  await importPack(element, el, pack);
  assert.deepEqual(sent, [0, 1]);
  assert.deepEqual(calls, [['alpha-2', 'beta-2']]);
  panel.destroy();
});
