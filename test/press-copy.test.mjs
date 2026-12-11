// Every copy button of the dashboard goes through copyButton (public/ui/press.js): the button itself reads "Copied"
// for a moment, one announcement says what was copied, and a blocked clipboard shows the text selected in a box after
// the button. No toast, status line or window.prompt repeats it, and the clipboard is asked inside the click.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';
import { formatRecipe } from '../lib/draft.mjs';
import { packFromLink } from '../lib/pack.mjs';
import { COPIED_MS } from '../lib/press.mjs';

installUiResolver();
const dom = installBrowser([
  'view', 'toast', 'stats', 'open-add', 'add-dialog', 'add-form', 'add-url', 'add-web', 'add-note',
  'add-detect', 'add-error', 'add-cancel', 'add-submit', 'add-intro',
]);
const { document } = dom;
document.documentElement.dataset.static = '1'; // the Add dialog copies a request only on the static copy
document.documentElement.classList = { toggle() {} };
document.dispatchEvent = () => true;
dom.get('view').querySelectorAll = () => [];
dom.get('view').querySelector = () => null;

// ---------- what press.js needs from the page ----------

const said = []; // announcements, in order
const boxes = []; // text boxes on the page now: { label, text, after, selected, remove() }
const region = {};
Object.defineProperty(region, 'textContent', { set(v) { if (v) said.push(v); } });
document.body.querySelector = () => region;
const plainElement = { addEventListener() {}, textContent: '', hidden: false, closest: () => plainElement, querySelector: () => null };
const byId = document.querySelector;
document.querySelector = (sel) => {
  if (sel === '#add-dialog .press-copy-box') return boxes[0] ?? null;
  return sel.startsWith('.') ? plainElement : byId(sel);
};
document.createElement = (tag) => {
  const el = {
    tag, dataset: {}, children: [], className: '', setAttribute() {}, addEventListener() {}, focus() {},
    append(...nodes) { el.children.push(...nodes); },
    select() { el.isSelected = true; },
    remove() { boxes.splice(boxes.indexOf(el), 1); },
    // Of the box: the words above the text, the text, and whether it is selected.
    get label() { return el.children.find((c) => c.tag === 'label')?.textContent; },
    get text() { return el.children.find((c) => c.tag === 'textarea')?.value; },
    get selected() { return el.children.some((c) => c.tag === 'textarea' && c.isSelected); },
  };
  return el;
};
globalThis.prompt = () => { throw new Error('window.prompt was opened'); };

const clipboard = { writes: [], blocked: false };
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    clipboard: {
      async writeText(text) {
        clipboard.writes.push(text);
        if (clipboard.blocked) throw new Error('blocked');
      },
    },
  },
});

/** Give a stand-in element what copyButton touches; `shown()` is what the button reads now. */
function button(el = {}) {
  return Object.assign(el, {
    innerHTML: 'label',
    isConnected: true,
    style: {},
    offsetWidth: 120,
    childNodes: ['label'],
    classList: { add() {}, remove() {} },
    replaceChildren(...nodes) { el.innerHTML = nodes.join(''); },
    after(box) { box.after = el; boxes.push(box); },
    shown: () => el.innerHTML.replace(/<[^>]*>/g, ''),
  });
}

const { copyButton } = await import('../public/ui/press.js');
const { state } = await import('../public/ui/core.js');
const { renderHome } = await import('../public/ui/home.js');
const { renderQueued } = await import('../public/ui/queue.js');
const { renderRecipe } = await import('../public/ui/recipe.js');
const { setupAdd } = await import('../public/ui/add.js');
const { mount: mountShop } = await import('../public/features/shopping-list.mjs');
const { mount: mountPacks } = await import('../public/features/packs.mjs');
const { mount: mountEditor } = await import('../public/features/recipe-editor.mjs');

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

/**
 * Press a copy button twice, once with a working clipboard and once with a blocked one. `press()` clicks it,
 * `btn` is the button and `holds` a text the copy must contain.
 */
async function checkCopy({ press, btn, holds, words }) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    said.length = 0;
    boxes.length = 0;
    clipboard.writes.length = 0;
    clipboard.blocked = false;
    dom.get('toast').textContent = '';

    press();
    assert.equal(clipboard.writes.length, 1, 'the clipboard is asked inside the click');
    assert.ok(clipboard.writes[0].includes(holds), `copied: ${clipboard.writes[0]}`);
    await settle();
    assert.equal(btn.shown(), 'Copied');
    mock.timers.tick(COPIED_MS - 1);
    assert.deepEqual(said, [words], 'one announcement');
    assert.equal(btn.shown(), 'Copied');
    mock.timers.tick(1);
    assert.equal(btn.shown(), 'label', 'the label is back');
    assert.deepEqual(boxes, []);

    clipboard.blocked = true;
    press();
    await settle();
    mock.timers.tick(COPIED_MS);
    assert.equal(btn.shown(), 'label', 'a blocked copy never reads "Copied"');
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].text, clipboard.writes[1]);
    assert.match(boxes[0].label, /blocked here/, 'the box says in words why it is there');
    assert.ok(boxes[0].after === btn, 'the box is right after the button');
    assert.equal(boxes[0].selected, true);
    assert.equal(said.length, 1);
    assert.equal(dom.get('toast').textContent, '', 'no toast for the same news');
  } finally {
    clipboard.blocked = false;
    mock.timers.reset();
  }
}

// ---------- dashboard views ----------

const video = { platform: 'youtube', id: 'abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk' };
const entry = { id: 'q1', status: 'queued', title: 'Soup', video };

test('recipe page: Copy list', async () => {
  state.recipes = [makeRecipe('alpha', 1)];
  renderRecipe('alpha');
  const btn = button(dom.get('copy-list'));
  await checkCopy({
    btn, press: () => btn.listeners.click[0]({ currentTarget: btn }),
    holds: state.recipes[0].components[0].ingredients[0].item, words: 'Shopping list copied',
  });
});

test('home: Copy request on a queue card', async () => {
  state.recipes = [];
  state.queue = [entry];
  renderHome();
  const btn = button({ dataset: { copy: 'q1' } });
  const target = { closest: (sel) => (sel === '[data-copy]' ? btn : null) };
  await checkCopy({
    btn, press: () => dom.get('queue').dispatchEvent({ type: 'click', target }),
    holds: video.id, words: 'Request copied',
  });
});

test('queue page: Copy request', async () => {
  state.queue = [entry];
  renderQueued('q1');
  const btn = button(dom.get('copy-req'));
  await checkCopy({
    btn, press: () => btn.listeners.click[0]({ currentTarget: btn }), holds: video.id, words: 'Request copied',
  });
});

test('Add dialog on the static copy: it closes once the button has read "Copied", and stays open with the text box', async () => {
  setupAdd({ rerender() {} });
  const dialog = dom.get('add-dialog');
  const btn = button(dom.get('add-submit'));
  const open = () => dom.get('open-add').dispatchEvent({ type: 'click' });
  dom.get('add-url').value = video.url;
  let reopens = 0;
  open();
  await checkCopy({
    btn, holds: video.id, words: 'Request copied',
    press() {
      if (!dialog.open) { open(); reopens += 1; } // the first copy closed it
      dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
      assert.equal(dialog.open, true, 'still open: its button is about to answer');
    },
  });
  assert.equal(reopens, 1, 'a finished copy closes the dialog');
  assert.equal(dialog.open, true, 'a blocked copy does not: the request is in it');
  dialog.close();
  open();
  assert.deepEqual(boxes, [], 'the next visit to the dialog starts without the old request');
  dialog.close();
});

test('Add dialog: a copy does not close the dialog the reader closed and opened again', async () => {
  const dialog = dom.get('add-dialog');
  button(dom.get('add-submit'));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const open = () => dom.get('open-add').dispatchEvent({ type: 'click' });
    open();
    dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
    await settle();
    dialog.close();
    open();
    mock.timers.tick(COPIED_MS * 2);
    assert.equal(dialog.open, true);
  } finally {
    mock.timers.reset();
    dialog.close();
  }
});

test('Add dialog: closed and opened again while its button reads "Copied", the next copy says so too', async () => {
  const dialog = dom.get('add-dialog');
  const btn = button(dom.get('add-submit'));
  // As on a real button, the words the dialog writes and what copyButton draws are the same content.
  Object.defineProperty(btn, 'textContent', { configurable: true, get: () => btn.shown(), set(v) { btn.innerHTML = v; } });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const open = () => dom.get('open-add').dispatchEvent({ type: 'click' });
    const submit = () => dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
    open();
    submit();
    await settle();
    assert.equal(btn.shown(), 'Copied');
    dialog.close();
    assert.equal(btn.shown(), 'Copy request', 'closing gives the button its own words back');
    assert.equal(btn.style.minWidth, '');
    open();
    submit();
    await settle();
    assert.equal(btn.shown(), 'Copied');
    mock.timers.tick(COPIED_MS);
    assert.equal(dialog.open, false, 'and the dialog closes when it has read "Copied"');
    assert.equal(btn.shown(), 'Copy request');
  } finally {
    mock.timers.reset();
    dialog.close();
    delete btn.textContent;
    btn.textContent = 'Copy request';
  }
});

test('Add dialog: an earlier request shown in a box goes when the link is no longer a video link', async () => {
  const dialog = dom.get('add-dialog');
  button(dom.get('add-submit'));
  const submit = () => dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  boxes.length = 0;
  clipboard.blocked = true;
  try {
    dom.get('open-add').dispatchEvent({ type: 'click' });
    submit();
    await settle();
    assert.equal(boxes.length, 1);
    dom.get('add-url').value = 'not a link';
    submit();
    assert.match(dom.get('add-error').textContent, /Not a supported video link/);
    assert.deepEqual(boxes, [], 'the box held the request for the link before');
  } finally {
    clipboard.blocked = false;
    dom.get('add-url').value = video.url;
    dialog.close();
  }
});

test('Add dialog: a link that is no longer a video link, sent right after a copy, keeps the dialog open with its error', async () => {
  const dialog = dom.get('add-dialog');
  const btn = button(dom.get('add-submit'));
  const submit = () => dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    dom.get('open-add').dispatchEvent({ type: 'click' });
    submit();
    await settle();
    assert.equal(btn.shown(), 'Copied');
    dom.get('add-url').value = 'not a link';
    submit();
    assert.notEqual(btn.shown(), 'Copied', 'nothing was copied this time');
    mock.timers.tick(COPIED_MS * 2);
    assert.equal(dialog.open, true);
    assert.match(dom.get('add-error').textContent, /Not a supported video link/);
  } finally {
    mock.timers.reset();
    dom.get('add-url').value = video.url;
    dialog.close();
  }
});

test('a copy that is answered after its dialog was closed leaves nothing on the button in it', async () => {
  boxes.length = 0;
  const btn = button({ closest: (sel) => (sel === 'dialog:not([open])' ? {} : null) });
  try {
    assert.equal(await copyButton(btn, 'one'), true);
    assert.equal(btn.shown(), 'label');
    clipboard.blocked = true;
    assert.equal(await copyButton(btn, 'two'), false);
    assert.deepEqual(boxes, [], 'no box that takes the focus inside a closed dialog');
  } finally {
    clipboard.blocked = false;
  }
});

test('a copy that is blocked while the button still reads "Copied" ends that at once', async () => {
  const btn = button();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    boxes.length = 0;
    assert.equal(await copyButton(btn, 'one'), true);
    assert.equal(btn.shown(), 'Copied');
    clipboard.blocked = true;
    assert.equal(await copyButton(btn, 'two'), false);
    assert.equal(btn.shown(), 'label', 'not "Copied" above "Copying is blocked here"');
    assert.equal(boxes.length, 1);
    mock.timers.tick(COPIED_MS * 2);
    assert.equal(btn.shown(), 'label');
  } finally {
    clipboard.blocked = false;
    mock.timers.reset();
  }
});

// ---------- feature modules: the function is a mount option, rb.copyButton in the dashboard ----------

const recipes = [makeRecipe('alpha', 1), makeRecipe('beta', 2)];
const fire = (el, type, target) => {
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: target });
  el.dispatchEvent(event);
};

test('plan: Copy list, with the rb:shopping-copy event as before', async () => {
  globalThis.window ??= new EventTarget();
  const el = Object.assign(new EventTarget(), { innerHTML: '', querySelector: () => null });
  const shop = mountShop(el, {
    recipes, plan: { items: [{ recipe: 'alpha', day: null }] }, persist: false, css: false, copyButton,
  });
  const events = [];
  el.addEventListener('rb:shopping-copy', (e) => events.push(e.detail));
  const btn = button();
  await checkCopy({
    btn, press: () => fire(el, 'click', { closest: (sel) => (sel === '[data-copy]' ? btn : null) }),
    holds: shop.getText(), words: 'Shopping list copied',
  });
  const text = shop.getText();
  assert.deepEqual(events, [{ text, copied: true }, { text, copied: false }]);
  shop.destroy();
});

/** A packs panel whose `[data-el]` nodes and text box are stand-ins; `node(name)` is one of them. */
function packsPanel(options) {
  const nodes = new Map();
  const node = (name) => nodes.get(name) ?? nodes.set(name, { dataset: {}, value: '', textContent: '', innerHTML: '', hidden: true, select() {} }).get(name);
  const win = Object.assign(new EventTarget(), {
    location: { hash: '', href: 'http://127.0.0.1:4780/#/packs' }, navigator: globalThis.navigator, fetch: async () => { throw new Error('offline'); },
  });
  const element = Object.assign(new EventTarget(), {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    ownerDocument: { defaultView: win, documentElement: { dataset: {} } },
    querySelector(sel) {
      if (sel === '.press-copy-box') return boxes[0] ?? null;
      return node(/\[data-el="([^"]+)"\]/.exec(sel)[1]);
    },
    querySelectorAll: () => [],
    contains: () => true,
  });
  const panel = mountPacks(element, { recipes, static: false, readHash: false, ...options });
  return { element, panel, node };
}

test('packs: Copy link; what a link gives away is said beside the button, not announced again', async () => {
  const { element, panel, node } = packsPanel({ copyButton });
  const btn = button({ dataset: { act: 'link' } });
  const press = () => fire(element, 'click', { closest: () => btn });
  assert.match(element.innerHTML, /<p class="pk-sub" id="(pk\w+)-link">Anyone who opens a copied link can import the recipes in it\.<\/p>/);
  assert.match(element.innerHTML, /data-act="link" aria-describedby="pk\w+-link">Copy link/);

  press();
  await settle();
  assert.match(node('share-status').textContent, /Pick at least one recipe first/);
  fire(element, 'change', { dataset: { pick: 'alpha' }, checked: true });
  await checkCopy({ btn, press, holds: '#pack=', words: 'Link copied' });
  assert.deepEqual(packFromLink(clipboard.writes[0]).entries.map((x) => x.recipe.id), ['alpha']);
  assert.equal(node('share-status').textContent, '', 'the earlier problem is gone and the copy adds no second message');
  assert.equal(node('link-out').hidden, true, 'the panel\'s own link field is not used');

  fire(element, 'change', { dataset: { pick: 'alpha' }, checked: false });
  press();
  await settle();
  assert.match(node('share-status').textContent, /Pick at least one recipe first/);
  assert.deepEqual(boxes, [], 'the link of an earlier choice does not stay below the problem');
  panel.destroy();
});

test('packs without copyButton: the status line and the link field, as before', async () => {
  const { element, panel, node } = packsPanel({});
  assert.doesNotMatch(element.innerHTML, /Anyone who opens a copied link|aria-describedby/);
  fire(element, 'change', { dataset: { pick: 'alpha' }, checked: true });
  fire(element, 'click', { closest: () => ({ dataset: { act: 'link' } }) });
  await settle();
  assert.equal(node('share-status').textContent, 'Link copied. Anyone who opens it can import these recipes.');
  panel.destroy();
});

test('editor: Copy JSON leaves the status line alone', async () => {
  const parts = new Map();
  const root = Object.assign(new EventTarget(), {
    dataset: {},
    querySelector: (sel) => parts.get(sel) ?? parts.set(sel, {
      innerHTML: '', textContent: '', classList: { toggle() {} }, querySelector: () => null, addEventListener() {}, focus() {},
    }).get(sel),
    contains: () => true,
    remove() {},
  });
  const { createElement } = document;
  document.createElement = () => root;
  const editor = mountEditor({ append() {} }, { recipe: recipes[0], recipes, copyButton });
  document.createElement = createElement;
  const btn = button({ dataset: { action: 'copy' } });
  await checkCopy({
    btn, press: () => fire(root, 'click', { closest: () => btn }),
    holds: formatRecipe(editor.getRecipe()), words: 'JSON copied',
  });
  assert.equal(root.querySelector('.re-status').textContent, '');
  editor.destroy();
});

test('the dashboard hands rb.copyButton to the plan, packs and editor modules', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const [file, mounts] of [['plan-feature.js', 1], ['packs-feature.js', 1], ['editor-feature.js', 2]]) {
    const src = await readFile(new URL(`../public/features/${file}`, import.meta.url), 'utf8');
    assert.equal(src.split('copyButton: rb.copyButton').length - 1, mounts, file);
  }
});
