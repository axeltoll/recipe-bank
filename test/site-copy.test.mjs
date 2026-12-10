// "Says Copied" on the website's copy buttons: site/js/copy.js on a stand-in DOM (test/helpers/site-dom.mjs), started
// through main.js like on a docs page. The showcase's Copy shopping list is in test/site-audit-showcase.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { installClock, installSiteDom, settle } from './helpers/site-dom.mjs';

const SITE = new URL('../site/', import.meta.url);
const COMMANDS = 'git clone x\ncd x\nnpm start';
let copies = 0;

/** A docs page with one code block: head > (button), code. `clipboard` is what navigator.clipboard is. */
async function loadPage(t, clipboard) {
  const dom = installSiteDom(['head', 'copy', 'code']);
  const { head, copy: button, code } = dom.els;
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { Object.defineProperty(globalThis, 'navigator', navigator); dom.restore(); });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true });
  head.append(button);
  code.textContent = `\n${COMMANDS}\n`;
  Object.assign(button, { hidden: true, offsetWidth: 72, textContent: 'Copy' });
  button.dataset.copyFrom = 'code';
  const copyButtons = (sel) => (sel.includes('[data-copy-from]') ? [button] : []);
  dom.document.querySelectorAll = copyButtons;
  dom.document.querySelector = (sel) => copyButtons(sel)[0] ?? null;
  await import(`../site/js/main.js?site-copy=${++copies}`);
  await settle();
  return {
    ...dom, head, button, tick: installClock(t),
    press: async () => { button.focus(); button.fire('click'); await settle(); },
    region: () => dom.document.getElementById('copy-live'),
    box: () => head.childNodes.find((n) => n !== button) ?? null,
  };
}
const working = () => ({ wrote: [], async writeText(text) { this.wrote.push(text); } });
const blocked = () => ({ async writeText() { throw new Error('NotAllowedError'); } });

test('Copy reads Copied with a check mark for 1.2 s, is said once, and leaves no message behind', async (t) => {
  const clipboard = working();
  const { button, press, region, box, tick } = await loadPage(t, clipboard);
  assert.equal(button.hidden, false, 'the script shows the button');
  const label = [...button.childNodes];
  button.fire('click');
  assert.deepEqual(clipboard.wrote, [COMMANDS], 'the copy starts in the click itself');
  await settle();
  assert.equal(button.textContent, 'Copied');
  assert.match(button.childNodes[0].html, /<svg[^>]*aria-hidden="true"/);
  assert.equal(button.style.minWidth, '72px', 'never narrower than it was');
  assert.ok(box() === null, 'no text box');

  assert.equal(region().getAttribute('role'), 'status');
  const said = [];
  const spoken = Object.getOwnPropertyDescriptor(region(), 'textContent');
  Object.defineProperty(region(), 'textContent', { ...spoken, set(text) { if (text) said.push(text); spoken.set.call(this, text); } });
  tick(1199);
  assert.equal(button.textContent, 'Copied');
  tick(1);
  assert.ok(button.childNodes.length === label.length && label.every((n, i) => n === button.childNodes[i]), 'its own label is back');
  assert.equal(button.style.minWidth, '');
  tick(1000);
  assert.deepEqual(said, ['Copied'], 'one announcement');
  assert.equal(region().textContent, '', 'which does not stay on the page');

  await press();
  assert.equal(button.textContent, 'Copied', 'and it works again');
});

test('a second press keeps Copied up for its full time and does not get stuck on it', async (t) => {
  const { button, press, tick } = await loadPage(t, working());
  await press();
  tick(1000);
  button.offsetWidth = 90; // the width while it reads Copied
  await press();
  assert.equal(button.style.minWidth, '72px');
  tick(1000);
  assert.equal(button.textContent, 'Copied');
  tick(200);
  assert.equal(button.textContent, 'Copy');
  tick(5000);
  assert.equal(button.textContent, 'Copy');
});

test('a blocked or missing clipboard shows the text selected in a labelled box; Escape or Close goes back to the button', async (t) => {
  for (const [name, clipboard] of [['blocked', blocked()], ['missing', undefined]]) {
    await t.test(name, async (st) => {
      const { document, button, head, press, region, box } = await loadPage(st, clipboard);
      await press();
      await press(); // pressed again: still one box
      assert.equal(head.childNodes.length, 2);
      assert.ok(head.childNodes[1] === box(), 'right after the button');
      const [label, field, close] = box().childNodes;
      assert.equal(label.tagName, 'label');
      assert.match(label.textContent, /blocked here.*copy this text yourself/i);
      assert.ok(field.id && label.htmlFor === field.id);
      assert.equal(field.tagName, 'textarea');
      assert.equal(field.value, COMMANDS);
      assert.equal(field.readOnly, true);
      assert.equal(field.selected, true, 'the text is selected');
      assert.ok(document.activeElement === field, 'focus is on the field');
      assert.equal(button.textContent, 'Copy', 'the button does not say Copied');
      assert.ok(region() === null, 'nothing is announced: the focused box has the label');

      const key = (k) => {
        const e = { type: 'keydown', key: k, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; } };
        for (const target of [field, box()]) target.dispatchEvent(e); // it bubbles
        return e;
      };
      key('Control');
      assert.ok(box(), 'only Escape closes it');
      assert.ok(key('Escape').stopped, 'the docs menu does not see this Escape');
      assert.ok(box() === null, 'the box is gone');
      assert.ok(document.activeElement === button, 'focus is on the button');

      assert.equal(close.tagName, 'button');
      assert.equal(close.type, 'button');
      assert.equal(close.textContent, 'Close');
      await press();
      assert.ok(document.activeElement !== button, 'focus is not on the button');
      box().childNodes[2].fire('click');
      assert.ok(box() === null, 'a tap closes it too');
      assert.ok(document.activeElement === button, 'focus is on the button');
    });
  }
});

test('a blocked copy while the button still reads Copied ends that before the box opens', async (t) => {
  const clipboard = working();
  const { button, press, box, tick } = await loadPage(t, clipboard);
  await press();
  tick(300);
  assert.equal(button.textContent, 'Copied');
  const works = clipboard.writeText;
  clipboard.writeText = blocked().writeText;
  const { after } = button;
  let atOpen = null;
  button.after = (node) => { atOpen = button.textContent; after.call(button, node); };
  await press();
  assert.equal(atOpen, 'Copy');
  assert.equal(button.style.minWidth, '');
  assert.ok(box());
  clipboard.writeText = works;
  await press();
  tick(1199);
  assert.equal(button.textContent, 'Copied', 'the next copy reads it for its full time');
  tick(1);
  assert.equal(button.textContent, 'Copy');
});

test('a copy that works after a blocked one takes the box away', async (t) => {
  const clipboard = blocked();
  const { button, press, box } = await loadPage(t, clipboard);
  await press();
  assert.ok(box());
  clipboard.writeText = async () => {};
  await press();
  assert.ok(box() === null, 'no text box');
  assert.equal(button.textContent, 'Copied');
});

test('no page and no stylesheet rule keeps the old status line beside a copy button', async () => {
  const files = (await readdir(SITE)).filter((f) => f.endsWith('.html'));
  for (const f of [...files, 'css/site.css', 'js/showcase-core.js']) {
    assert.doesNotMatch(await readFile(new URL(f, SITE), 'utf8'), /copy-status|code-status|rd-status/, f);
  }
});
