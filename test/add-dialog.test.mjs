// The Add video dialog (public/ui/add.js). Closing forgets the attempt and re-enables the button.
// The request keeps running, because the server may already have queued the video: a later 201 still
// joins the queue and the queue section of the home page. It leaves the rest of that page and a newer
// dialog alone, and it does not navigate or toast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const dom = installBrowser([
  'view', 'toast', 'stats', 'open-add', 'add-dialog', 'add-form', 'add-url', 'add-web', 'add-note',
  'add-detect', 'add-error', 'add-cancel', 'add-submit', 'add-intro',
]);
const { setupAdd } = await import('../public/ui/add.js');
const { addingText, parseVideoUrl, INSTAGRAM_SHARE } = await import('../lib/video.mjs');
const { state, addQueued, readQueue, finishQueued } = await import('../public/ui/core.js');

const hooks = {
  renders: 0,
  reloadImpl: async () => {},
};
setupAdd({
  rerender: () => { hooks.renders += 1; },
  reload: () => hooks.reloadImpl(),
});

const dialog = dom.get('add-dialog');
const form = dom.get('add-form');
const submit = dom.get('add-submit');
const error = dom.get('add-error');
const url = dom.get('add-url');

function click(id) {
  dom.get(id).dispatchEvent({ type: 'click', preventDefault() {} });
}
function submitForm() {
  form.dispatchEvent({ type: 'submit', preventDefault() {}, defaultPrevented: false });
}
async function flush() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

let pending;
function holdFetch() {
  pending = null;
  globalThis.fetch = (requestUrl, init) => new Promise((resolve, reject) => {
    pending = { requestUrl, init, resolve, reject };
  });
}

function reset() {
  if (dialog.open) dialog.close();
  state.recipes = [];
  readQueue([], Infinity); // empty, and settled: the page also forgets what earlier tests added
  state.invalid = [];
  location.hash = '#/r/kept';
  error.textContent = '';
  url.value = 'https://www.youtube.com/watch?v=abcdefghijk';
  dom.get('add-note').value = '';
  dom.get('add-web').checked = false;
  submit.disabled = false;
  submit.removeAttribute('aria-busy');
  submit.textContent = 'Add to queue';
  hooks.renders = 0;
  hooks.reloadImpl = async () => {};
  holdFetch();
}

test('closing Add video leaves the request running and re-enables the button', async () => {
  reset();
  click('open-add');
  submitForm();
  assert.equal(submit.disabled, true);
  assert.equal(submit.textContent, 'Looking up the title…');

  click('add-cancel');
  assert.equal(dialog.open, false);
  assert.ok(!pending.init.signal?.aborted, 'closing leaves the queue request running');
  click('open-add');
  assert.equal(submit.disabled, false, 'reopening must not leave the button disabled');
  assert.equal(submit.textContent, 'Add to queue');
  assert.equal(submit.getAttribute('aria-busy'), null);
});

test('a cancelled attempt that later gets 201 joins the queue without navigating or closing a newer dialog', async () => {
  reset();
  click('open-add');
  submitForm();
  click('add-cancel');
  click('open-add');
  const queueBefore = state.queue.length;

  pending.resolve({
    ok: true,
    status: 201,
    json: async () => ({ entry: { id: 'q-new', title: 'Soup', status: 'queued' } }),
  });
  await flush();

  assert.equal(location.hash, '#/r/kept', 'a late success must not navigate home');
  assert.equal(dialog.open, true, 'a late success must not close the dialog that is open now');
  assert.equal(state.queue.length, queueBefore + 1);
  assert.equal(state.queue.at(-1).id, 'q-new');
  assert.equal(dom.get('stats').textContent, '0 recipes · 1 in the queue');
  assert.equal(dom.get('toast').textContent, '');
  assert.equal(error.textContent, '');
  assert.equal(hooks.renders, 0, 'a recipe page is not redrawn');
  assert.equal(submit.disabled, false);
});

test('a cancelled attempt that later gets 201 adds to the queue on the home page and leaves the rest of it alone', async () => {
  // The reader has moved on and may be typing in the search field: a full redraw would replace it under them.
  reset();
  location.hash = '#/';
  dom.get('view').innerHTML = '<section id="queue-section"><div id="queue"></div></section>';
  dom.get('queue-section').hidden = true;
  click('open-add');
  submitForm();
  click('add-cancel');

  pending.resolve({
    ok: true,
    status: 201,
    json: async () => ({
      entry: { id: 'q-home', title: 'Soup', status: 'queued', video: { platform: 'youtube', id: 'abcdefghijk', url: url.value } },
    }),
  });
  await flush();

  assert.equal(location.hash, '#/');
  assert.equal(dialog.open, false);
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].id, 'q-home');
  assert.equal(hooks.renders, 0, 'the home page is not drawn again');
  assert.equal(dom.get('queue-section').hidden, false);
  assert.match(dom.get('queue').innerHTML, /Soup/);
  assert.equal(dom.get('toast').textContent, '');
  dom.get('view').innerHTML = '';
});

test('a late error does not write into the dialog after it was closed', async () => {
  reset();
  click('open-add');
  submitForm();
  click('add-cancel');
  click('open-add');

  pending.resolve({ ok: false, status: 400, json: async () => ({ error: 'Not a supported video link yet' }) });
  await flush();

  assert.equal(error.textContent, '');
  assert.equal(dialog.open, true);
  assert.equal(location.hash, '#/r/kept');
});

test('a duplicate found after the dialog closed does not open that recipe', async () => {
  reset();
  let releaseReload;
  hooks.reloadImpl = () => new Promise((resolve) => { releaseReload = resolve; });
  click('open-add');
  submitForm();
  pending.resolve({ ok: false, status: 409, json: async () => ({ recipeId: 'alpha', error: 'Already queued' }) });
  await flush();
  assert.equal(typeof releaseReload, 'function', 'an unknown recipe is reloaded before it is opened');

  click('add-cancel');
  click('open-add');
  releaseReload();
  await flush();

  assert.equal(location.hash, '#/r/kept');
  assert.equal(dialog.open, true);
  assert.equal(error.textContent, '');
});

test('a success while the dialog is still open queues the video and returns home', async () => {
  reset();
  location.hash = '#/r/kept';
  click('open-add');
  submitForm();
  pending.resolve({
    ok: true,
    status: 201,
    json: async () => ({ entry: { id: 'q-new', title: 'Soup', status: 'queued' } }),
  });
  await flush();

  assert.equal(location.hash, '#/');
  assert.equal(dialog.open, false);
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].id, 'q-new');
  assert.equal(submit.disabled, false);
  assert.equal(submit.textContent, 'Add to queue');
});

test('a 409 for the recipe already at this address redraws it, since the hash does not change (#33)', async () => {
  reset();
  // The page shows #/r/alpha ("not found"), and the recipe file was written after the page loaded.
  location.hash = '#/r/alpha';
  click('open-add');
  submitForm();
  pending.resolve({ ok: false, status: 409, json: async () => ({ recipeId: 'alpha', error: 'Already a recipe' }) });
  await flush();

  assert.equal(location.hash, '#/r/alpha');
  assert.equal(dialog.open, false);
  assert.equal(hooks.renders, 1, 'the view is drawn again with the reloaded recipe');
});

test('a 409 for a recipe at another address navigates there and leaves the redraw to the router', async () => {
  reset();
  click('open-add');
  submitForm();
  pending.resolve({ ok: false, status: 409, json: async () => ({ recipeId: 'alpha', error: 'Already a recipe' }) });
  await flush();

  assert.equal(location.hash, '#/r/alpha');
  assert.equal(hooks.renders, 0);
});

test('the hint under the link is written only when it says something else, so typing does not repeat it aloud', () => {
  reset();
  click('open-add');
  const hint = dom.get('add-detect');
  const texts = [];
  let now = hint.textContent;
  Object.defineProperty(hint, 'textContent', { configurable: true, get: () => now, set(v) { now = v; texts.push(v); } });
  for (const typed of ['h', 'ht', 'htt', 'https://www.youtube.com/watch?v=abcdefghijk', 'https://www.youtube.com/watch?v=abcdefghijk&t=1']) {
    url.value = typed;
    url.dispatchEvent({ type: 'input' });
  }
  assert.deepEqual(texts, ['Not a supported video link yet', '✓ YouTube video']);
  assert.equal(hint.className, 'field-hint ok');
  dialog.close();
});

test('a link the server refuses is explained in the words of the dialog, not of the API: what to paste, or the web page box', async () => {
  reset();
  url.value = 'https://example.com/a-recipe';
  click('open-add');
  submitForm();
  pending.resolve({
    ok: false,
    status: 400,
    json: async () => ({ error: 'Paste a video link from YouTube or X. For another HTTPS page, set allowWeb: true.' }),
  });
  await flush();

  assert.doesNotMatch(error.textContent, /allowWeb/);
  assert.match(error.textContent, /^Not a supported video link\. Paste a link from YouTube, .+ or X, or tick “It's a web page” for any other site\.$/);
  assert.equal(dialog.open, true);
});

test('a server that does not answer is named with the command that starts it, without code marks, and what to do then', async () => {
  reset();
  click('open-add');
  submitForm();
  pending.reject(new TypeError('Failed to fetch'));
  await flush();

  assert.doesNotMatch(error.textContent, /`/);
  assert.equal(error.textContent, 'The Recipe Bank server is not answering. Start it with npm start, then try again.');
  assert.equal(submit.disabled, false);
});

// ---------- the button says what it waits for ----------

const add = (link, web = false) => {
  url.value = link;
  dom.get('add-web').checked = web;
  click('open-add');
  url.value = link; // opening resets the form in a browser; the stand-in form keeps its values
  submitForm();
};

test('addingText: the words come from the link, and change at most once', () => {
  const at = (link, ms, options) => addingText(parseVideoUrl(link, options), ms);
  for (const link of ['https://youtu.be/abcdefghijk', 'https://www.tiktok.com/@cook/video/12345', 'https://www.pinterest.com/pin/12345/', 'https://x.com/cook/status/12345']) {
    for (const ms of [0, 2999, 3000, 60_000]) assert.equal(at(link, ms), 'Looking up the title…', link);
  }
  for (const link of ['https://pin.it/AbC123', 'https://vm.tiktok.com/AbC123/', 'https://vt.tiktok.com/AbC123/']) {
    assert.equal(at(link, 0), 'Checking the link…', link);
    assert.equal(at(link, 2999), 'Checking the link…', link);
    assert.equal(at(link, 3000), 'Looking up the title…', link);
  }
  for (const ms of [0, 3000, 60_000]) {
    assert.equal(at('https://fb.watch/AbC123/', ms), 'Checking the link…', 'Facebook has no title lookup');
    assert.equal(at('https://www.facebook.com/reel/12345', ms), 'Adding…');
    assert.equal(at('https://www.instagram.com/reel/AbC123/', ms), 'Adding…');
    assert.equal(at('https://example.com/soup', ms, { allowWeb: true }), 'Adding…');
    assert.equal(addingText(null, ms), 'Adding…', 'a link this page cannot read: the server answers 400');
  }
});

test('a short link: the button checks the link, then looks up the title, and stays locked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  reset();
  add('https://pin.it/AbC123');
  assert.equal(submit.textContent, 'Checking the link…');
  assert.equal(submit.getAttribute('aria-busy'), 'true');
  await flush();
  t.mock.timers.tick(2999);
  assert.equal(submit.textContent, 'Checking the link…');
  t.mock.timers.tick(1);
  assert.equal(submit.textContent, 'Looking up the title…');
  assert.equal(submit.disabled, true);
  assert.equal(submit.getAttribute('aria-busy'), 'true');
  click('add-cancel');
});

test('the words stop changing on an answer, an error and Cancel', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ends = {
    answer: () => pending.resolve({ ok: false, status: 400, json: async () => ({ error: 'no' }) }),
    error: () => pending.reject(new Error('offline')),
    Cancel: () => click('add-cancel'),
  };
  for (const [name, end] of Object.entries(ends)) {
    reset();
    add('https://pin.it/AbC123');
    await flush();
    t.mock.timers.tick(1000);
    end();
    await flush();
    assert.equal(submit.textContent, 'Add to queue', name);
    t.mock.timers.tick(10_000);
    assert.equal(submit.textContent, 'Add to queue', `${name}: the timer is gone`);
    if (dialog.open) click('add-cancel');
  }
});

test('the words of a cancelled add never reach the next one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  reset();
  add('https://pin.it/AbC123');
  await flush();
  t.mock.timers.tick(2000);
  click('add-cancel');
  add('https://www.instagram.com/reel/AbC123/');
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(submit.textContent, 'Adding…');
  click('add-cancel');
});

test('the button has room for its longest words from the start', async () => {
  const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  // Measured in Chrome: "Looking up the title…" needs 228 px. Never wider than the dialog, also with larger text.
  // It grows from 15rem, not from its words, or both buttons would jump between 480 and 767 px.
  assert.match(css, /\.dialog-actions \[type='submit'\] \{ flex-basis: 15rem; min-width: min\(15rem, 100%\); \}/);
  assert.match(css, /\.dialog-actions \.btn \{ flex: 1 1 auto; white-space: normal; \}/, 'large text wraps inside the button');
});

test('adding a video leaves the list the queue was read from alone: the late answer is compared with it', () => {
  reset();
  const read = [{ id: 'q-old', status: 'queued' }];
  state.queue = read;
  addQueued({ id: 'q-new', status: 'queued' });
  assert.deepEqual(state.queue.map((q) => q.id), ['q-old', 'q-new']);
  assert.deepEqual(read.map((q) => q.id), ['q-old']);
});

test('a video added here stays when an older answer is drawn, once, and goes when a newer one lacks it', () => {
  reset();
  const at = Date.now();
  const read = [{ id: 'q-old', status: 'queued' }];
  readQueue(read, at - 5000);
  addQueued({ id: 'q-mine', status: 'queued' }, at);
  addQueued({ id: 'q-mine', status: 'queued' }, at);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-old', 'q-mine'], 'an entry that is there already is not added twice');
  readQueue(read, at - 4950);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-old', 'q-mine']);
  readQueue(read, at + 1);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-old']);
});

test('an Instagram share link gets the words that help with it, with and without the web page box', async () => {
  for (const web of [false, true]) {
    reset();
    url.value = 'https://www.instagram.com/share/reel/BA12345678/';
    dom.get('add-web').checked = web;
    click('open-add');
    submitForm();
    pending.resolve({ ok: false, status: 400, json: async () => ({ error: INSTAGRAM_SHARE }) });
    await flush();
    assert.equal(error.textContent, INSTAGRAM_SHARE, `web page box: ${web}`);
  }
});

test('with the web page box ticked, a refused link is not answered with "tick the box"', async () => {
  const refuse = async (link) => {
    reset();
    url.value = link;
    dom.get('add-web').checked = true;
    click('open-add');
    submitForm();
    pending.resolve({ ok: false, status: 400, json: async () => ({ error: 'For another HTTPS page, set allowWeb: true.' }) });
    await flush();
    return error.textContent;
  };
  assert.equal(await refuse('http://example.com/curry'), 'A web page link has to start with https://. Check the link and try again.');
  assert.equal(await refuse('  HTTP://example.com/curry'), 'A web page link has to start with https://. Check the link and try again.');
  // Starts with https:// already, or is no link at all: say what works.
  for (const link of ['https://localhost/curry', 'curry']) {
    const said = await refuse(link);
    assert.match(said, /^Not a supported link\. Paste a video link from YouTube, .+ or X, or the full https:\/\/ address of a public web page\.$/, link);
  }
  dom.get('add-web').checked = false;
});

test('a video whose recipe was saved leaves the queue at once, and an older queue does not bring it back', () => {
  const at = Date.now();
  const video = { platform: 'youtube', id: 'testvideo51', url: 'https://www.youtube.com/shorts/testvideo51' };
  const other = { id: 'q-other', status: 'queued', video: { platform: 'youtube', id: 'testvideo52', url: 'https://youtu.be/testvideo52' } };
  readQueue([other], Infinity);
  addQueued({ id: 'q-soup', status: 'queued', video }, at);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-other', 'q-soup']);
  finishQueued([{ ...video, url: 'https://youtu.be/testvideo51' }]);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-other'], 'the server said the entry is gone');
  readQueue([other], at - 5000); // no network: the stored copy from before the video was added
  assert.deepEqual(state.queue.map((q) => q.id), ['q-other']);
  finishQueued([undefined, {}]);
  assert.deepEqual(state.queue.map((q) => q.id), ['q-other'], 'a recipe without a video finishes nothing');
  readQueue([], Infinity);
});
