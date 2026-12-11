// site/js/showcase-core.js: the empty-list message. site/js/showcase.js: clicks on a stand-in DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyMessage, matches } from '../site/js/showcase-core.js';
import { makeRecipe } from './helpers/bank.mjs';
import { installClock } from './helpers/site-dom.mjs';

test('the empty-list message offers Has any only when more than one ingredient is picked', () => {
  for (const keys of [new Set(['egg']), ['egg']]) {
    for (const q of ['', 'zzz']) {
      const m = emptyMessage({ q, keys, mode: 'all' });
      assert.doesNotMatch(m, /Has any/, `one ingredient: Has any finds the same (${q || 'no search'})`);
      assert.match(m, /^No recipe has /);
    }
  }
  for (const keys of [new Set(['egg', 'rice']), ['egg', 'rice']]) {
    assert.match(emptyMessage({ keys, mode: 'all' }), /switching to Has any/);
    assert.match(emptyMessage({ q: 'zzz', keys, mode: 'all' }), /switching to Has any/);
  }
});

test('matches treats a null search like no search, as emptyMessage does', () => {
  const r = makeRecipe('alpha', 1);
  assert.equal(matches(r, { q: null }), true);
  assert.equal(matches(r, { q: undefined }), true);
  assert.match(emptyMessage({ q: null, keys: [] }), /^No recipe matches that search/);
  // With an ingredient picked the message reads `searched`: a null search is no search, not the text "null".
  for (const q of [null, undefined]) {
    const m = emptyMessage({ q, keys: ['egg'] });
    assert.doesNotMatch(m, /matches the search/, String(q));
    assert.equal(m, emptyMessage({ q: '', keys: ['egg'] }));
  }
});

// site/js/showcase.js on a stand-in DOM: innerHTML is parsed into nodes for every tag with an id, a data-*
// attribute or a checkbox, so a test can click them, tick them and see whether a redraw replaced them.
class FakeElement {
  constructor(attrs = {}) {
    this.attrs = { ...attrs };
    this.dataset = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v;
    }
    this.id = attrs.id ?? '';
    this.children = [];
    Object.defineProperty(this, 'parent', { value: null, writable: true }); // not enumerable, as in helpers/tree-dom.mjs
    this.style = {};
    this.childNodes = [];
    this.connected = true;
    this.textContent = '';
    this.hidden = true;
    this.value = '';
    this.checked = false;
    this.listeners = {};
    this.renders = 0;
    this.scrolls = 0;
    this._html = '';
  }
  get innerHTML() { return this._html; }
  set innerHTML(html) {
    this.renders++;
    this._html = html;
    for (const c of this.children) c.connected = false;
    this.children = [...html.matchAll(/<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g)]
      .map(([, , attrs]) => Object.fromEntries([...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, k, v]) => [k, v ?? ''])))
      .filter((a) => a.id || a.type === 'checkbox' || Object.keys(a).some((k) => k.startsWith('data-')))
      .map((a) => Object.assign(new FakeElement(a), { parent: this }));
  }
  // What copy.js adds: the text box after the button, and the live region in the body.
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  after(node) { node.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node); }
  remove() { this.parent.children = this.parent.children.filter((c) => c !== this); this.connected = false; }
  replaceChildren(...nodes) { this.childNodes = nodes; this._html = ''; }
  select() { this.selected = true; }
  matches(sel) {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    const name = /^\[([\w-]+)\]$/.exec(sel)?.[1];
    return name ? name in this.attrs : false;
  }
  closest(sel) { return this.matches(sel) ? this : null; }
  querySelectorAll(sel) { return this.children.filter((c) => c.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  focus() { globalThis.document.activeElement = this; }
  scrollIntoView() { this.scrolls++; }
}

async function loadShowcase(t, { desktop = false } = {}) {
  const ids = ['demo', 'demo-side', 'demo-search', 'demo-chips', 'demo-count', 'demo-list', 'demo-detail', 'demo-fallback'];
  const els = Object.fromEntries(ids.map((id) => [id, new FakeElement({ id })]));
  const keys = ['document', 'matchMedia', 'Element', 'navigator'];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  t.after(() => {
    for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  const body = new FakeElement();
  const document = {
    activeElement: null,
    body,
    createElement: (tagName) => Object.assign(new FakeElement(), { tagName }),
    // demo-more lives inside the chip row and is replaced with it.
    getElementById: (id) => els[id] ?? [...els['demo-chips'].children, ...body.children].find((c) => c.id === id) ?? null,
  };
  const clipboard = { calls: [], writeText(text) { return new Promise((resolve, reject) => clipboard.calls.push({ text, resolve, reject })); } };
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'matchMedia', { value: (q) => ({ matches: desktop && q.includes('min-width') }), configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Element', { value: FakeElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true });
  const { initShowcase } = await import('../site/js/showcase.js');
  initShowcase();
  const click = (target) => els.demo.listeners.click({ target });
  const card = (id) => els['demo-list'].querySelectorAll('[data-recipe]').find((b) => b.dataset.recipe === id);
  const chip = (k) => els['demo-chips'].querySelectorAll('[data-key]').find((b) => b.dataset.key === k);
  // The button as it is on screen now, the text in the box after it (null without a box), and the last announcement.
  const copy = () => els['demo-detail'].querySelector('[data-copy-list]');
  const boxText = () => els['demo-detail'].children.find((c) => c.className === 'copy-box')?.children.find((c) => c.tagName === 'textarea')?.value ?? null;
  const said = () => document.getElementById('copy-live')?.textContent ?? '';
  return { els, document, clipboard, click, card, chip, copy, boxText, said };
}
const readsCopied = (button) => /Copied/.test(button.innerHTML);

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('clicking the recipe that is already open keeps the ticked ingredients and still scrolls to it', async (t) => {
  const { els, click, card } = await loadShowcase(t);
  const detail = els['demo-detail'];
  const first = card('cold-pan-chicken');
  assert.equal(first.getAttribute('aria-pressed'), 'true', 'the first recipe is open');
  const box = detail.querySelector('[type]');
  assert.ok(box, 'the recipe has ingredient checkboxes');
  box.checked = true;
  const renders = detail.renders;

  click(first);
  assert.equal(detail.renders, renders, 'the open recipe is not redrawn');
  assert.ok(box.connected && box.checked, 'the ticked ingredient stays ticked');
  assert.equal(detail.scrolls, 1, 'below 1280 px the recipe is brought into view');
  assert.equal(first.getAttribute('aria-pressed'), 'true');

  click(card('banana-milk'));
  assert.equal(detail.renders, renders + 1, 'another recipe is drawn');
  assert.equal(detail.scrolls, 2);
});

test('deselecting an overflow ingredient takes it out of the collapsed chip row, with focus kept sane', async (t) => {
  const { els, document, click, chip } = await loadShowcase(t);
  const more = () => els['demo-chips'].querySelector('#demo-more');
  assert.ok(chip('egg') === undefined, 'egg is past the first ten chips');
  click(more());
  click(chip('egg'));
  assert.equal(chip('egg').getAttribute('aria-pressed'), 'true');
  click(more()); // Show fewer: egg stays, because it is selected
  assert.ok(chip('egg'), 'a selected overflow chip stays in the collapsed row');

  // A keyboard visitor deselects it: the chip leaves the row and focus goes to Show all, not to a lost node.
  chip('egg').focus();
  click(document.activeElement);
  assert.ok(chip('egg') === undefined, 'the deselected overflow chip is gone from the collapsed row');
  assert.ok(document.activeElement === more(), 'focus is on the Show all button');
  assert.ok(document.activeElement.connected);

  // A chip in the first ten is redrawn too: focus moves to its new copy.
  const key = els['demo-chips'].querySelectorAll('[data-key]')[0].dataset.key;
  const old = chip(key);
  old.focus();
  click(old);
  assert.ok(chip(key) !== old, 'the row was redrawn');
  assert.ok(document.activeElement === chip(key), 'focus is on the same chip in the new row');
  assert.equal(chip(key).getAttribute('aria-pressed'), 'true');

  // A pointer click that left focus elsewhere does not move it.
  document.activeElement = els['demo-search'];
  click(chip(key));
  assert.ok(document.activeElement === els['demo-search'], 'focus stays in the search box');
  assert.equal(chip(key).getAttribute('aria-pressed'), 'false');
});

test('Copy shopping list does not write its word into a recipe opened while the clipboard answered', async (t) => {
  for (const outcome of ['resolve', 'reject']) {
    await t.test(outcome, async (st) => {
      const tick = installClock(st);
      const { clipboard, click, card, copy, boxText, said } = await loadShowcase(st);
      click(copy());
      assert.equal(clipboard.calls.length, 1, 'the copy starts in the click itself');
      click(card('banana-milk'));
      clipboard.calls[0][outcome](new Error('blocked'));
      await settle();
      tick(100);
      assert.deepEqual([readsCopied(copy()), boxText(), said()], [false, null, ''], 'the newly opened recipe says nothing about another list');

      // Away and back while the clipboard answers: the pane on screen is a new one, and it gets the word (or,
      // when copying is blocked, the list itself) instead of the pane it replaced.
      click(copy());
      click(card('cold-pan-chicken'));
      click(card('banana-milk'));
      clipboard.calls[1][outcome](new Error('blocked'));
      await settle();
      tick(100);
      assert.equal(readsCopied(copy()), outcome === 'resolve');
      assert.equal(said(), outcome === 'resolve' ? 'Shopping list copied' : '');
      if (outcome === 'resolve') assert.equal(boxText(), null);
      else assert.match(boxText(), /banana/i);
    });
  }
});

test('opening another recipe or filtering while Copied shows leaves no stale message', async (t) => {
  const tick = installClock(t);
  const { els, clipboard, click, card, copy, said } = await loadShowcase(t);
  const press = async () => { click(copy()); clipboard.calls.at(-1).resolve(); await settle(); tick(100); };
  await press();
  assert.ok(readsCopied(copy()));
  click(card('banana-milk'));
  assert.ok(!readsCopied(copy()), 'the new recipe has its own button');
  tick(1200);
  assert.equal(said(), '');

  // A filter that keeps the recipe keeps its button, which goes back to its label on time.
  await press();
  const button = copy();
  els['demo-search'].value = 'banana';
  els['demo-search'].listeners.input();
  assert.ok(copy() === button, 'the same button');
  assert.ok(readsCopied(button));
  tick(1200);
  assert.ok(!readsCopied(button));
});

test('the box of a blocked copy goes with its recipe: another recipe or a filter never shows an old list', async (t) => {
  const { els, clipboard, click, card, copy, boxText } = await loadShowcase(t);
  const block = async () => { click(copy()); clipboard.calls.at(-1).reject(new Error('blocked')); await settle(); };
  const type = (text) => { els['demo-search'].value = text; els['demo-search'].listeners.input(); };
  await block();
  assert.equal(boxText(), clipboard.calls[0].text, 'the whole list, line by line');
  assert.match(boxText(), /\n/);
  click(card('cold-pan-chicken'));
  assert.ok(boxText(), 'pressing the open recipe again keeps it');

  click(card('banana-milk'));
  assert.equal(boxText(), null);
  await block();
  assert.match(boxText(), /banana/i);
  type('banana');
  assert.match(boxText(), /banana/i, 'a filter that keeps the recipe keeps its list');
  type('zzzz-no-recipe-has-this');
  assert.equal(boxText(), null, 'no recipe, no list');
  type('');
  assert.equal(boxText(), null);
});
