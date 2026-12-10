// The stand-in elements in test/helpers. When assert.equal fails on an element, Node prints every enumerable link
// from it. With a link back to the parent, the owner or the document, that is every path through the page: one failed
// check on the recipe editor's form filled the memory of the machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installTreeDom } from './helpers/tree-dom.mjs';
import { installSiteDom } from './helpers/site-dom.mjs';
import { installBrowser } from './helpers/ui-dom.mjs';

/** The first enumerable link from `node` that leads back to an object already on the way to it, or null. */
function linkBack(node, path = [], name = 'element') {
  if (path.includes(node)) return name;
  for (const [key, { value, enumerable }] of Object.entries(Object.getOwnPropertyDescriptors(node))) {
    if (!enumerable || value === null || typeof value !== 'object') continue;
    const found = linkBack(value, [...path, node], `${name}.${key}`);
    if (found) return found;
  }
  return null;
}

test('linkBack finds a parent, owner or document link', () => {
  const parent = { children: [] };
  const child = { parent };
  parent.children.push(child);
  assert.equal(linkBack(child), 'element.parent.children.0');
  assert.equal(linkBack(Object.defineProperty(child, 'parent', { enumerable: false })), null);
});

const pages = {
  'tree-dom': () => {
    const page = installTreeDom();
    page.body.innerHTML = `<form>${'<div><input><button>b</button></div>'.repeat(40)}</form>`;
    const input = page.body.querySelector('input');
    input.focus();
    return [page, input, page.createElement('input')];
  },
  'site-dom': (t) => {
    const { els, document, restore } = installSiteDom(['outer', 'inner']);
    t.after(restore);
    els.outer.append(els.inner);
    document.body.append(els.outer);
    els.inner.focus();
    return [document, els.inner, document.createElement('div')];
  },
  'ui-dom': () => {
    const { document, get } = installBrowser(['view', 'toast']);
    get('view').innerHTML = '<button id="one">1</button>';
    return [document, get('one'), get('toast')];
  },
};

for (const [name, build] of Object.entries(pages)) {
  test(`${name}: an element has no enumerable link back, so a failed comparison stays short`, (t) => {
    const [document, a, b] = build(t);
    // First: the comparison below must never run on a page that can fill the memory.
    for (const node of [a, b, document]) assert.equal(linkBack(node), null);
    const seen = (() => { try { assert.equal(a, b); } catch (e) { return e.message; } return ''; })();
    assert.ok(seen && seen.length < 5000, `${seen.length} characters`);
  });
}
