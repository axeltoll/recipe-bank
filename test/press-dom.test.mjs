// public/ui/press.js on a small stand-in for the page: the text box of a blocked copy, gray with a reason, and the
// Undo bar. test/press.test.mjs has the timing, test/press-copy.test.mjs the copy buttons of the app.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver } from './helpers/ui-dom.mjs';
import { UNDO_MS } from '../lib/press.mjs';

installUiResolver();

// ---------- the page ----------

const listeners = { document: {}, window: {} };
const on = (map) => (type, fn) => { (map[type] ??= []).push(fn); };
const ids = new Set();

/** An element with what press.js uses: attributes, children, focus, events, and innerHTML with one button in it. */
class El {
  constructor(tag) {
    Object.assign(this, { tag, attrs: {}, dataset: {}, children: [], className: '', style: {}, handlers: {}, text: '' });
    Object.defineProperty(this, 'parent', { value: null, writable: true }); // not enumerable, as in helpers/tree-dom.mjs
    this.classList = { toggle: (name, want) => { this.shown = want; }, add() {}, remove() {} };
    this.addEventListener = on(this.handlers);
  }
  get textContent() { return this.text; }
  set textContent(v) { this.text = v; }
  set id(v) { ids.add(v); this.attrs.id = v; }
  get id() { return this.attrs.id; }
  get isConnected() { for (let el = this; el; el = el.parent) if (el === document.body) return true; return false; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  removeAttribute(name) { delete this.attrs[name]; }
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  after(node) { const { children } = this.parent; children.splice(children.indexOf(this) + 1, 0, node); node.parent = this.parent; }
  before(node) { const { children } = this.parent; children.splice(children.indexOf(this), 0, node); node.parent = this.parent; }
  contains(other) { for (let el = other; el; el = el.parent) if (el === this) return true; return false; }
  closest(sel) {
    if (sel.startsWith('[aria-disabled')) return this.attrs['aria-disabled'] === 'true' && this.dataset.why ? this : null;
    if (sel.includes('dialog[open]')) {
      const modal = (el) => (el.tag === 'dialog' && el.open) || (sel.includes('[aria-modal="true"]') && el.attrs['aria-modal'] === 'true');
      for (let el = this; el; el = el.parent) if (modal(el)) return el;
      return null;
    }
    if (sel.startsWith('textarea')) return this.tag === 'textarea' || this.tag === 'input' ? this : null;
    return null;
  }
  matches(sel) { return sel === ':focus-visible' && this === document.activeElement && Boolean(this.byKeyboard); }
  querySelector(sel) {
    if (sel === ':scope > .press-live') return this.children.find((c) => c.className.includes('press-live')) ?? null;
    return this.parts?.[sel] ?? null;
  }
  set innerHTML(html) {
    if (!html.includes('undo-btn')) return;
    const [label, btn] = [new El('span'), new El('button')];
    this.append(label, btn);
    this.parts = { '.undo-label': label, '.undo-btn': btn };
  }
  focus() { document.activeElement = this; }
  select() { this.selected = true; }
  getBoundingClientRect() { return { left: 0, top: 100, bottom: 144, width: 80 }; }
  /** The event reaches this element, then the ones around it until a handler stops it. */
  fire(type, event = {}) {
    for (let el = this; el && !event.stopped; el = el.parent) for (const fn of el.handlers[type] ?? []) fn(event);
    return event;
  }
}

globalThis.document = {
  body: new El('body'),
  documentElement: { clientWidth: 390, dataset: {} },
  createElement: (tag) => new El(tag),
  addEventListener: on(listeners.document),
  querySelector: (sel) => (sel === '#toast' ? toast : null),
};
document.activeElement = document.body;
globalThis.addEventListener = on(listeners.window);
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} }); // no clipboard: every copy is blocked
const toast = new El('div');
document.body.append(toast);

/** Let every waiting timer run, then go back to the real clock: clearing one left from before a reset drops another. */
const endTimers = () => {
  mock.timers.runAll();
  mock.timers.reset();
};

/** An event with what the handlers read; `stopped` and `prevented` say what they did. */
const event = (target, more = {}) => {
  const e = { target, stopped: false, prevented: false, defaultPrevented: false, ...more };
  e.preventDefault = () => { e.prevented = true; };
  e.stopPropagation = () => { e.stopped = true; };
  e.stopImmediatePropagation = e.stopPropagation;
  return e;
};
const onPage = (type, e) => { for (const fn of listeners.document[type] ?? []) fn(e); return e; };
const buttonIn = (parent = document.body) => { const btn = new El('button'); parent.append(btn); return btn; };

const { announce, copyButton, explainDisabled, undoToast } = await import('../public/ui/press.js');

// ---------- a blocked copy ----------

/** Press a copy button; `box` is what appears after it, with the text in `field` and the Close button in `close`. */
async function blockedCopy() {
  const btn = buttonIn();
  assert.equal(await copyButton(btn, 'the text'), false);
  const box = btn.parent.children[btn.parent.children.indexOf(btn) + 1];
  const [field, close] = ['textarea', 'button'].map((tag) => box.children.find((c) => c.tag === tag));
  return { btn, box, field, close };
}

test('blocked copy: the text is selected in a labelled box; Escape closes only the box and goes back to the button', async () => {
  const { btn, box, field } = await blockedCopy();
  assert.equal(box.className, 'press-copy-box');
  const label = box.children.find((c) => c.tag === 'label');
  assert.equal(label.htmlFor, field.id);
  assert.equal(field.value, 'the text');
  assert.equal(field.selected, true);
  assert.ok(document.activeElement === field, 'focus is on the field');

  const other = field.fire('keydown', event(field, { key: 'a' }));
  assert.equal(other.prevented, false);
  assert.equal(box.isConnected, true);
  const esc = field.fire('keydown', event(field, { key: 'Escape' }));
  assert.deepEqual([esc.prevented, esc.stopped], [true, true], 'an open dialog around it stays open');
  assert.equal(box.isConnected, false);
  assert.ok(document.activeElement === btn, 'focus is on the btn');
});

test('blocked copy: the Close button does the same for a tap, and so does Escape while it has focus', async () => {
  for (const leave of [
    (close) => close.fire('click', event(close)),
    (close) => {
      const esc = close.fire('keydown', event(close, { key: 'Escape' }));
      assert.deepEqual([esc.prevented, esc.stopped], [true, true]);
    },
  ]) {
    const { btn, box, close } = await blockedCopy();
    assert.equal(close.textContent, 'Close');
    assert.equal(close.type, 'button', 'it does not submit the form around it');
    close.focus();
    leave(close);
    assert.equal(box.isConnected, false);
    assert.ok(document.activeElement === btn, 'focus is on the btn');
  }
});

// ---------- gray with a reason ----------

test('gray: the reason joins the descriptions the button already has, and leaves them when it goes', () => {
  const btn = buttonIn();
  btn.setAttribute('aria-describedby', 'link-help size-help');
  explainDisabled(btn, 'Tick at least one recipe');
  explainDisabled(btn, 'Tick at least one recipe'); // a redraw
  const note = btn.parent.children[btn.parent.children.indexOf(btn) + 1];
  assert.equal(note.textContent, 'Tick at least one recipe');
  assert.equal(btn.getAttribute('aria-describedby'), `link-help size-help ${note.id}`);
  assert.equal(btn.getAttribute('aria-disabled'), 'true');
  explainDisabled(btn, null);
  assert.equal(btn.getAttribute('aria-describedby'), 'link-help size-help');
  assert.equal(btn.getAttribute('aria-disabled'), null);
  assert.equal(note.isConnected, false);
});

test('gray: a button without other descriptions ends with no empty attribute', () => {
  const btn = buttonIn();
  explainDisabled(btn, 'No filters are on');
  assert.match(btn.getAttribute('aria-describedby'), /^press-why-\d+$/);
  explainDisabled(btn, null);
  assert.equal(btn.getAttribute('aria-describedby'), null);
});

test('gray: a description whose note a redraw removed is replaced, not kept beside the new one', () => {
  const btn = buttonIn();
  explainDisabled(btn, 'No filters are on');
  btn.parent.children[btn.parent.children.indexOf(btn) + 1].remove();
  explainDisabled(btn, 'No filters are on');
  const note = btn.parent.children[btn.parent.children.indexOf(btn) + 1];
  assert.equal(btn.getAttribute('aria-describedby'), note.id);
});

test('gray: a press is stopped before the app sees it and shows the reason; a usable button is left alone', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const btn = buttonIn();
    explainDisabled(btn, 'Already at 1 serving');
    const pressed = onPage('click', event(btn));
    assert.deepEqual([pressed.prevented, pressed.stopped], [true, true]);
    const bubble = document.body.children.find((c) => c.className === 'press-why');
    assert.equal(bubble.textContent, 'Already at 1 serving');
    explainDisabled(btn, null);
    assert.equal(bubble.isConnected, false);
    const used = onPage('click', event(btn));
    assert.deepEqual([used.prevented, used.stopped], [false, false]);
  } finally {
    endTimers();
  }
});

test('gray: after a mouse click the reason goes by itself or on a scroll; with keyboard focus it stays and moves along', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const bubble = () => document.body.children.find((c) => c.className === 'press-why');
  const btn = buttonIn();
  try {
    explainDisabled(btn, 'No filters are on');
    btn.focus(); // a click focuses the button, without a focus ring
    const click = () => onPage('click', event(btn));
    click();
    mock.timers.tick(4000);
    assert.equal(bubble(), undefined);
    click();
    onPage('scroll', event(document));
    assert.equal(bubble(), undefined);

    btn.byKeyboard = true;
    click();
    onPage('scroll', event(document));
    mock.timers.tick(4000);
    assert.equal(bubble().textContent, 'No filters are on');
  } finally {
    explainDisabled(btn, null);
    document.activeElement = document.body;
    endTimers();
  }
});

test('announce: of two messages right after each other only the last one is said', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const dialog = Object.assign(new El('dialog'), { open: true });
    document.body.append(dialog);
    announce('First', dialog);
    const region = dialog.children[0];
    const said = [];
    Object.defineProperty(region, 'textContent', { set(v) { if (v) said.push(v); } });
    mock.timers.tick(20);
    announce('Second', dialog);
    mock.timers.tick(100);
    assert.deepEqual(said, ['Second']);
    dialog.remove();
  } finally {
    endTimers();
  }
});

test('gray: in the phone filter sheet the reason is announced inside it, the bubble stays on the page', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const regionIn = (el) => el.children.find((c) => c.className.includes('press-live'));
    const bubbleIn = (el) => el.children.find((c) => c.className === 'press-why');
    const panel = new El('aside');
    document.body.append(panel);
    const btn = buttonIn(panel);
    explainDisabled(btn, 'No filters are on');

    panel.setAttribute('aria-modal', 'true'); // an open sheet: a screen reader may ignore what is outside it
    onPage('click', event(btn));
    mock.timers.tick(50);
    assert.equal(regionIn(panel)?.textContent, 'No filters are on');
    assert.equal(bubbleIn(panel), undefined, 'while the sheet slides in, a fixed bubble in it would be off by its height');
    assert.equal(bubbleIn(document.body)?.textContent, 'No filters are on');

    panel.removeAttribute('aria-modal'); // the same panel inline, from tablet up
    regionIn(panel).textContent = '';
    onPage('click', event(btn));
    mock.timers.tick(50);
    assert.equal(regionIn(panel).textContent, '');
    assert.equal(regionIn(document.body).textContent, 'No filters are on');

    const dialog = new El('dialog'); // in the top layer, above everything outside it: both go inside
    dialog.open = true;
    document.body.append(dialog);
    const inDialog = buttonIn(dialog);
    explainDisabled(inDialog, 'Add a link first');
    onPage('click', event(inDialog));
    mock.timers.tick(50);
    assert.equal(regionIn(dialog).textContent, 'Add a link first');
    assert.equal(bubbleIn(dialog).textContent, 'Add a link first');
    explainDisabled(inDialog, null);
  } finally {
    endTimers();
  }
});

test('gray: a new reason while the bubble is open is in the bubble too', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const btn = buttonIn();
    const other = buttonIn();
    explainDisabled(btn, 'Already at 1 serving');
    onPage('click', event(btn));
    const bubble = document.body.children.find((c) => c.className === 'press-why');
    Object.assign(bubble, { offsetWidth: 200, offsetHeight: 60 }); // the longer text takes more room
    explainDisabled(other, 'Another button');
    assert.equal(bubble.textContent, 'Already at 1 serving');
    explainDisabled(btn, 'Already below 1 serving');
    assert.equal(bubble.isConnected, true);
    assert.equal(bubble.textContent, 'Already below 1 serving');
    assert.equal(bubble.style.top, '32px', 'placed again: 60 high, 8 above the button at 100');
    explainDisabled(btn, null);
    assert.equal(bubble.isConnected, false);
  } finally {
    endTimers();
  }
});

// ---------- Undo ----------

const bar = () => document.body.children.find((c) => c.className.includes('undo-toast'));
const log = [];
const offer = (name) => undoToast(`${name} removed`, { undo: () => log.push(`undo ${name}`), commit: () => log.push(`commit ${name}`) });

test('undo: the bar shows what went and its button puts it back; nothing is committed then', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    log.length = 0;
    offer('Soup');
    assert.equal(bar().querySelector('.undo-label').textContent, 'Soup removed');
    assert.deepEqual([bar().shown, bar().inert], [true, false]);
    bar().querySelector('.undo-btn').fire('click');
    assert.deepEqual([bar().shown, bar().inert], [false, true], 'out of the way of keyboard and screen reader');
    mock.timers.tick(UNDO_MS * 2);
    assert.deepEqual(log, ['undo Soup']);
  } finally {
    endTimers();
  }
});

test('undo: Ctrl+Z and ⌘Z work while it shows, but a text field keeps its own undo', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    log.length = 0;
    const key = (target, more) => onPage('keydown', event(target, { key: 'z', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more }));
    offer('Soup');
    assert.equal(key(new El('input'), { ctrlKey: true }).prevented, false);
    assert.equal(key(Object.assign(new El('div'), { isContentEditable: true }), { ctrlKey: true }).prevented, false, 'text that can be edited in place');
    assert.equal(key(document.body, { ctrlKey: true, shiftKey: true }).prevented, false, 'Ctrl+Shift+Z is redo');
    assert.deepEqual(log, []);
    assert.equal(key(document.body, { ctrlKey: true }).prevented, true);
    assert.deepEqual(log, ['undo Soup']);
    assert.equal(key(document.body, { ctrlKey: true }).prevented, false, 'nothing left to undo here');
    offer('Stew');
    key(document.body, { metaKey: true });
    assert.deepEqual(log, ['undo Soup', 'undo Stew']);
  } finally {
    endTimers();
  }
});

test('undo: a keydown without a key, as the browser sends when it fills in a form, is left alone', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    log.length = 0;
    offer('Soup');
    assert.equal(onPage('keydown', event(document.body, { key: undefined, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false })).prevented, false);
    assert.deepEqual(log, []);
  } finally {
    endTimers();
  }
});

test('undo: Ctrl+Z does nothing while a dialog covers the bar', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { querySelector } = document;
  try {
    log.length = 0;
    const press = () => onPage('keydown', event(document.body, { key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }));
    offer('Soup');
    document.querySelector = (sel) => (sel === 'dialog[open]' ? new El('dialog') : querySelector(sel));
    assert.equal(press().prevented, false);
    assert.deepEqual(log, [], 'nobody can see what it would undo');
    document.querySelector = querySelector;
    assert.equal(press().prevented, true);
    assert.deepEqual(log, ['undo Soup']);
  } finally {
    document.querySelector = querySelector;
    endTimers();
  }
});

test('undo: leaving the page commits at once', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    log.length = 0;
    offer('Soup');
    for (const fn of listeners.window.pagehide) fn();
    mock.timers.tick(UNDO_MS * 2);
    assert.deepEqual(log, ['commit Soup'], 'once');
  } finally {
    endTimers();
  }
});

test('undo: the returned function ends its own offer only', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    log.length = 0;
    const endSoup = offer('Soup');
    const endStew = offer('Stew');
    assert.deepEqual(log, ['commit Soup'], 'the next removal finished it');
    endSoup();
    assert.deepEqual(log, ['commit Soup'], 'the offer open now is not its own');
    endStew();
    endStew();
    assert.deepEqual(log, ['commit Soup', 'commit Stew']);
  } finally {
    endTimers();
  }
});
