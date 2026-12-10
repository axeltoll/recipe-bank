// The box that shows the text of a blocked copy (openBox in public/ui/press.js) can be left by touch and by keyboard.
// What the copy buttons say and when the box opens is in test/press-copy.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const { document } = installBrowser([]);
Object.defineProperty(globalThis, 'navigator', {
  configurable: true, value: { clipboard: { async writeText() { throw new Error('blocked'); } } },
});

let focused = null; // the element focused last
document.createElement = (tag) => {
  const el = {
    tag, children: [], listeners: {}, removed: false, className: '',
    addEventListener(type, fn) { el.listeners[type] = fn; },
    append(...nodes) { el.children.push(...nodes); },
    focus() { focused = el; },
    select() {},
    remove() { el.removed = true; },
  };
  return el;
};
const { copyButton } = await import('../public/ui/press.js');

/** Press a copy button while the clipboard is blocked. */
async function blockedCopy() {
  const btn = { isConnected: true, focus() { focused = btn; }, after(box) { btn.box = box; } };
  assert.equal(await copyButton(btn, 'soup'), false);
  assert.equal(focused.value, 'soup', 'the text has focus');
  return { btn, box: btn.box };
}

test('Close takes the box away and puts focus back on the copy button', async () => {
  const { btn, box } = await blockedCopy();
  const close = box.children.at(-1);
  assert.equal(close.tag, 'button');
  assert.equal(close.type, 'button', 'it does not submit the form around it');
  assert.equal(close.textContent, 'Close');
  close.listeners.click();
  assert.equal(box.removed, true);
  assert.equal(focused, btn);
});

test('Escape does the same from anywhere in the box, and only Escape', async () => {
  const { btn, box } = await blockedCopy();
  const key = (name) => {
    const e = { key: name, prevented: false, stopped: false, preventDefault() { e.prevented = true; }, stopPropagation() { e.stopped = true; } };
    box.listeners.keydown(e); // on the box: a key pressed in the text or on Close bubbles to it
    return e;
  };
  key('Tab');
  assert.equal(box.removed, false);
  const e = key('Escape');
  assert.ok(e.prevented && e.stopped, 'a dialog around the box stays open');
  assert.equal(box.removed, true);
  assert.equal(focused, btn);
});
