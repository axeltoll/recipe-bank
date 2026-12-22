// Removing a queued video: it leaves the screen at once, and the DELETE is only sent when the Undo time is over, on
// the next removal, or when the page closes (docs/design/DESIGN.md, Components). Real public/ui/press.js, mock clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { installUndoBar } from './helpers/undo-bar.mjs';
import { UNDO_MS } from '../lib/press.mjs';

installUiResolver();
const dom = installBrowser([
  'view', 'toast', 'stats', 'open-add', 'add-dialog', 'add-form', 'add-url', 'add-web', 'add-note',
  'add-detect', 'add-error', 'add-cancel', 'add-submit', 'add-intro',
]);
const bar = installUndoBar(dom);
const { state, addQueued, readQueue, finishRemoval, renderStats } = await import('../public/ui/core.js');
const { renderQueued } = await import('../public/ui/queue.js');
const { renderHome, renderQueue } = await import('../public/ui/home.js');
const { setupAdd } = await import('../public/ui/add.js');
setupAdd({ rerender() {}, async reload() {} });

const entry = (id, title = id) => {
  const videoId = `video-${id}`.padEnd(11, '0').slice(0, 11);
  return { id, status: 'queued', title, video: { platform: 'youtube', id: videoId, url: `https://www.youtube.com/watch?v=${videoId}` } };
};
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const ids = () => state.queue.map((q) => q.id);

/** Start from a queue. Requests are recorded; `answer(i, status)` answers one. */
function start(t, ...entries) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  state.recipes = [];
  state.queue = entries;
  dom.get('toast').textContent = '';
  const requests = [];
  globalThis.fetch = (url, init = {}) => new Promise((resolve, reject) => {
    requests.push({ url, method: init.method ?? 'GET', init, resolve, reject });
  });
  const answer = async (i, status, body = {}) => {
    requests[i].resolve({ ok: status < 400, status, json: async () => body });
    await settle();
  };
  return { requests, answer };
}

/** Draw home. Its queue finds its Remove buttons in the markup and records which control gets focus. */
function home() {
  location.hash = '#/';
  renderHome();
  const focused = [];
  const queue = dom.get('queue');
  let drawn = null;
  let buttons = [];
  const removeButtons = () => {
    if (drawn !== queue.innerHTML) {
      drawn = queue.innerHTML;
      buttons = [...drawn.matchAll(/data-remove="([^"]+)"/g)].map(([, id]) => ({ dataset: { remove: id }, focus: () => focused.push(id) }));
    }
    return buttons;
  };
  queue.querySelectorAll = (sel) => (sel === '[data-remove]' ? removeButtons() : []);
  queue.querySelector = (sel) => removeButtons().find((b) => sel === `[data-remove="${b.dataset.remove}"]`) ?? null;
  dom.get('open-add').focus = () => focused.push('add');
  dom.get('queue-h').focus = () => focused.push('heading');
  const remove = (id) => {
    const button = removeButtons().find((b) => b.dataset.remove === id);
    queue.listeners.click[0]({ currentTarget: queue, target: { closest: (sel) => (sel === '[data-remove]' ? button : null) } });
  };
  return { focused, remove, markup: () => queue.innerHTML };
}

test('home: Remove hides the entry at once, and the DELETE goes out when the Undo time is over', async (t) => {
  const { requests, answer } = start(t, entry('a1', 'Soup <b>'), entry('a2'), entry('a3'));
  const page = home();
  page.remove('a2');
  assert.deepEqual(ids(), ['a1', 'a3']);
  assert.doesNotMatch(page.markup(), /data-remove="a2"/);
  assert.equal(dom.get('stats').textContent, '0 recipes · 2 in the queue');
  assert.equal(bar.text(), 'Removed from the queue: a2');
  assert.deepEqual(page.focused, ['a3'], 'focus goes to the next Remove');
  t.mock.timers.tick(UNDO_MS - 1);
  assert.equal(requests.length, 0);
  t.mock.timers.tick(1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/queue/a2');
  assert.equal(requests[0].method, 'DELETE');
  assert.equal(requests[0].init.keepalive, true);
  assert.equal(requests[0].init.headers['content-type'], 'application/json');
  await answer(0, 200);
  assert.equal(bar.open(), false);
  assert.deepEqual(ids(), ['a1', 'a3']);
  assert.equal(dom.get('toast').textContent, '');

  page.remove('a1');
  assert.equal(bar.text(), 'Removed from the queue: Soup <b>', 'as text: the bar does not read HTML');
  bar.press();
});

test('home: Undo puts the entry back in its old place and asks the server nothing', (t) => {
  const { requests } = start(t, entry('b1'), entry('b2'), entry('b3'));
  const page = home();
  page.remove('b1');
  bar.press();
  assert.deepEqual(ids(), ['b1', 'b2', 'b3']);
  assert.ok(page.markup().indexOf('data-remove="b1"') < page.markup().indexOf('data-remove="b2"'));
  assert.equal(dom.get('stats').textContent, '0 recipes · 3 in the queue');
  assert.deepEqual(page.focused, ['b2', 'b1'], 'focus is on the entry that is back');
  t.mock.timers.tick(UNDO_MS * 2);
  assert.equal(requests.length, 0);
});

test('home: focus after the last row goes to the row before it, then to the heading or Add video', (t) => {
  start(t, entry('c1'), entry('c2'), { ...entry('c3'), status: 'analyzing' });
  const page = home();
  page.remove('c2');
  page.remove('c1');
  assert.deepEqual(page.focused, ['c1', 'heading'], 'c3 is being analyzed: it has no Remove');
  bar.press();

  t.mock.timers.reset();
  start(t, entry('c4'));
  const last = home();
  last.remove('c4');
  assert.equal(dom.get('queue-section').hidden, true);
  assert.deepEqual(last.focused, ['add']);
  bar.press();
});

test('a second removal, or closing the page, sends the DELETE of the first at once', async (t) => {
  const { requests } = start(t, entry('d1'), entry('d2'));
  const page = home();
  page.remove('d1');
  page.remove('d2');
  assert.deepEqual(requests.map((r) => r.url), ['/api/queue/d1']);
  bar.closePage();
  assert.deepEqual(requests.map((r) => r.url), ['/api/queue/d1', '/api/queue/d2']);
  assert.deepEqual(ids(), []);
});

test('reading the queue again does not bring a removed entry back, before or after its DELETE', async (t) => {
  const { requests, answer } = start(t, entry('e1'), entry('e2'));
  const page = home();
  page.remove('e1');
  state.queue = [entry('e1'), entry('e2'), entry('e3')]; // what load() in app.js does
  renderQueue();
  assert.deepEqual(ids(), ['e2', 'e3']);
  assert.doesNotMatch(page.markup(), /data-remove="e1"/);
  t.mock.timers.tick(UNDO_MS);
  await answer(0, 200);
  state.queue = [entry('e1'), entry('e2'), entry('e3')]; // the offline copy can be older than the DELETE
  assert.deepEqual(ids(), ['e2', 'e3']);
  assert.equal(requests.length, 1);

  page.remove('e2');
  state.queue = [entry('e2'), entry('e3')];
  bar.press();
  assert.deepEqual(ids(), ['e2', 'e3'], 'Undo after a reload keeps the place in the new list');
});

test('a video added and removed on this page: Undo brings it back, also after an answer that never had it was drawn', (t) => {
  start(t, entry('g1'));
  addQueued(entry('g2'));
  const page = home();
  page.remove('g2');
  readQueue([entry('g1')], Date.now() - 1000); // Show, with an answer asked for before the add
  assert.deepEqual(ids(), ['g1']);
  bar.press();
  assert.deepEqual(ids(), ['g1', 'g2']);
});

test('a failed DELETE puts the entry back and says so; 404 means it is already gone', async (t) => {
  const { requests, answer } = start(t, entry('f1'), entry('f2'));
  const page = home();
  page.remove('f1');
  t.mock.timers.tick(UNDO_MS);
  await answer(0, 500);
  assert.deepEqual(ids(), ['f1', 'f2']);
  assert.match(page.markup(), /data-remove="f1"/);
  assert.equal(dom.get('toast').textContent, 'Could not remove it');

  dom.get('toast').textContent = '';
  page.remove('f1');
  t.mock.timers.tick(UNDO_MS);
  requests[1].reject(new TypeError('offline'));
  await settle();
  assert.deepEqual(ids(), ['f1', 'f2']);
  assert.equal(dom.get('toast').textContent, 'Could not remove it');

  dom.get('toast').textContent = '';
  page.remove('f1');
  t.mock.timers.tick(UNDO_MS);
  await answer(2, 404);
  assert.deepEqual(ids(), ['f2']);
  assert.equal(dom.get('toast').textContent, '');
});

test('queue page: Remove goes home, and an Undo there draws the entry again', (t) => {
  const { requests } = start(t, entry('g1'), entry('g2'));
  location.hash = '#/q/g1';
  renderQueued('g1');
  const button = dom.get('remove-req');
  button.listeners.click[0]({ currentTarget: button });
  assert.equal(location.hash, '#/', 'home at once, without waiting for the server');
  const page = home();
  assert.doesNotMatch(page.markup(), /data-remove="g1"/);
  bar.press();
  assert.match(page.markup(), /data-remove="g1"/);
  assert.deepEqual(page.focused, ['g1']);
  assert.equal(requests.length, 0);
});

test('Undo on a page of the entry itself lets the router draw that page again', (t) => {
  for (const hash of ['#/q/h1', '#/new/h1']) {
    start(t, entry('h1'));
    home().remove('h1');
    location.hash = hash; // the back button: the page says the entry is gone
    let routed = 0;
    const onHash = () => { routed += 1; };
    window.addEventListener('hashchange', onHash);
    bar.press();
    window.removeEventListener('hashchange', onHash);
    assert.equal(routed, 1, hash);
    assert.deepEqual(ids(), ['h1']);
    t.mock.timers.reset();
  }
});

test('Undo on a page of the entry itself re-routes also on a hand-typed address with a slash or a query', (t) => {
  // Before: the address was compared as text, so "#/q/m1/" took the redraw branch and the page kept saying "gone".
  for (const hash of ['#/q/m1/', '#/q/m1?from=x', '#/new/m1/', '#/q/m1x']) {
    start(t, entry('m1'));
    home().remove('m1');
    location.hash = hash;
    let routed = 0;
    const onHash = () => { routed += 1; };
    window.addEventListener('hashchange', onHash);
    bar.press();
    window.removeEventListener('hashchange', onHash);
    assert.equal(routed, hash === '#/q/m1x' ? 0 : 1, hash);
    assert.deepEqual(ids(), ['m1']);
    t.mock.timers.reset();
  }
});

test('Add video: the same video waits for its DELETE, then is queued again', async (t) => {
  const old = entry('i1');
  const { requests, answer } = start(t, old, entry('i2'));
  const page = home();
  page.remove('i1');
  dom.get('add-dialog').showModal();
  dom.get('add-url').value = old.video.url;
  dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await settle();
  assert.deepEqual(requests.map((r) => r.method), ['DELETE'], 'the POST waits: the server would answer 409');
  assert.equal(bar.open(), false, 'Undo is no longer offered: the entry is being deleted');
  await answer(0, 200);
  assert.deepEqual(requests.map((r) => r.method), ['DELETE', 'POST']);
  await answer(1, 201, { entry: { ...old, id: 'i3' } });
  assert.deepEqual(ids(), ['i2', 'i3']);

  t.mock.timers.tick(UNDO_MS);
  assert.equal(requests.length, 2, 'the DELETE is sent once');
});

test('Add video: another video leaves the removal open; a short link, which can be any video, finishes it', (t) => {
  const { requests } = start(t, entry('j1'));
  home().remove('j1');
  assert.equal(finishRemoval(null), null);
  assert.equal(finishRemoval(entry('other').video), null);
  assert.equal(finishRemoval({ platform: 'web', url: 'https://example.com/soup' }), null);
  assert.equal(requests.length, 0);
  assert.ok(finishRemoval({ platform: 'facebook', id: null, url: 'https://fb.watch/abc/' }) instanceof Promise);
  assert.deepEqual(requests.map((r) => r.url).filter((u) => u.endsWith('/j1')), ['/api/queue/j1']);
  t.mock.timers.tick(UNDO_MS);
});

test('Add video: cancelled while the DELETE of the same video is under way, it is not queued again', async (t) => {
  const old = entry('k1');
  const { requests, answer } = start(t, old, entry('k2'));
  home().remove('k1');
  dom.get('add-dialog').showModal();
  dom.get('add-url').value = old.video.url;
  dom.get('add-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.deepEqual(requests.map((r) => r.method), ['DELETE']);
  dom.get('add-dialog').close();
  await answer(0, 200);
  assert.deepEqual(requests.map((r) => r.method), ['DELETE'], 'nothing was asked after Cancel');
  assert.deepEqual(ids(), ['k2']);
});

test('home: the top bar drops the queue part once the queue is empty', (t) => {
  start(t, entry('c1'));
  const page = home();
  assert.equal(dom.get('stats').textContent, '0 recipes · 1 in the queue');
  page.remove('c1');
  assert.equal(dom.get('stats').textContent, '0 recipes');
});

test('the header counts only videos still waiting: a failed one stays in the list, with Remove, but not in the count', async (t) => {
  // Ids of their own: core.js keeps a removed entry hidden for the whole page, and an earlier test removed f1.
  start(t, entry('w1'), { ...entry('w2'), status: 'analyzing' }, { ...entry('w3'), status: 'failed' });
  const page = home();
  renderStats();
  assert.equal(dom.get('stats').textContent, '0 recipes · 2 in the queue');
  assert.match(page.markup(), /data-remove="w3"/, 'the failed entry is still listed');
  state.queue = [{ ...entry('w4'), status: 'failed' }, { ...entry('w5'), status: 'done' }];
  renderStats();
  assert.equal(dom.get('stats').textContent, '0 recipes', 'nothing is waiting');
});
