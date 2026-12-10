// What the packs panel (public/features/packs.mjs) says aloud about an opened pack, and what it promises about a link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../public/features/packs.mjs';
import { exportPack } from '../lib/pack.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A panel with one stand-in per [data-el]; `writes(name)` lists every text written to one. */
function panel(options = {}) {
  const nodes = new Map();
  const node = (name) => {
    if (nodes.has(name)) return nodes.get(name);
    const texts = [];
    const el = { dataset: {}, value: '', innerHTML: '', texts, get textContent() { return texts.at(-1) ?? ''; }, set textContent(v) { texts.push(v); } };
    return nodes.set(name, el).get(name);
  };
  const win = Object.assign(new EventTarget(), { location: { hash: '', href: 'https://bank.example/#/packs' }, navigator: { clipboard: { async writeText() {} } } });
  const element = Object.assign(new EventTarget(), {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
    querySelector: (sel) => (sel.startsWith('[data-el=') ? node(/"([^"]+)"/.exec(sel)[1]) : sel.startsWith('[data-include=') ? { focus() {} } : null),
    querySelectorAll: () => [],
    contains: () => true,
  });
  const fire = (type, target) => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, 'target', { value: target });
    element.dispatchEvent(event);
  };
  mount(element, { recipes: [makeRecipe('alpha', 1)], static: false, readHash: false, fetch: async () => { throw new Error('offline'); }, ...options });
  const open = async (text) => {
    node('file').files = [{ size: text.length, text: async () => text }];
    fire('change', node('file'));
    await tick();
  };
  return { markup: element.innerHTML, node, fire, open };
}
const pack = JSON.stringify(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2), makeRecipe('gamma', 3)], { title: 'Three' }));

test('an opened pack is announced in one line, not recipe by recipe, and a tick does not say it again', async () => {
  const { markup, node, fire, open } = panel();
  assert.match(markup, /<div data-el="plan"><\/div>/, 'the list itself is no live region');
  assert.match(markup, /<p class="pk-said" data-el="plan-said" role="status"><\/p>/);
  await open(pack);
  const said = node('plan-said').texts;
  assert.deepEqual(said.filter(Boolean), ['Three: 2 new · 1 already in your bank']);
  const before = said.length;
  fire('change', { dataset: { include: '1' }, checked: false });
  assert.match(node('plan').innerHTML, /Import 1 recipe</, 'the plan was drawn again');
  assert.equal(said.length, before, 'but nothing was written to the live line');
});

test('each opened pack is announced, also when it has the title and the counts of the one before', async () => {
  const { node, open } = panel();
  const said = node('plan-said').texts;
  for (const id of ['beta', 'gamma']) await open(JSON.stringify(exportPack([makeRecipe(id, id.length)], { title: 'For you' })));
  await new Promise((resolve) => setTimeout(resolve, 80));
  // Emptied first, and filled a moment later: a live region only speaks when its text changes.
  assert.deepEqual(said.filter((text, i) => text !== said[i - 1]), ['For you: 1 new', '', 'For you: 1 new']);
  assert.match(node('plan').innerHTML, /gamma/i);
});

test('a file that is no pack is announced by its own alert alone', async () => {
  const { node, open } = panel();
  await open(pack);
  await open('{ not json');
  assert.match(node('plan').innerHTML, /role="alert"/);
  assert.equal(node('plan-said').textContent, '');
});

test('what a copied link is good for: on the static copy it shows the recipes, it cannot import them', async () => {
  const copyButton = async () => true;
  assert.match(panel({ copyButton }).markup, /Anyone who opens a copied link can import the recipes in it\./);
  const online = panel({ copyButton, static: true });
  assert.doesNotMatch(online.markup, /opens a copied link can import/);
  assert.match(online.markup, /Anyone who opens a copied link can see the recipes in it here\. To import them, paste the link into a Recipe Bank on a computer of your own\./);
  // Without rb.copyButton the status line says it.
  const plain = panel({ static: true });
  plain.fire('change', { dataset: { pick: 'alpha' }, checked: true });
  plain.fire('click', { closest: () => ({ dataset: { act: 'link' } }) });
  await tick();
  assert.equal(plain.node('share-status').textContent, 'Link copied. Anyone who opens it can see these recipes here.');
});
