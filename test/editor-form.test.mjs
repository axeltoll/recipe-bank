// The recipe editor driven like a person does: typing, moving and removing rows, saving. The form is the real
// markup on the small element tree of helpers/tree-dom.mjs; the server is a stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installTreeDom } from './helpers/tree-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const page = installTreeDom();
const { mount } = await import('../public/features/recipe-editor.mjs');
const tick = (ms = 2) => new Promise((resolve) => setTimeout(resolve, ms));

function open(t, options) {
  const host = page.createElement('div');
  page.body.append(host);
  const editor = mount(host, { recipes: [], ...options });
  t.after(() => { editor.destroy(); host.remove(); });
  const $ = (sel) => host.querySelector(sel);
  return {
    host, editor, $,
    press(action, data = {}) {
      const btn = $(`[data-action="${action}"]${Object.entries(data).map(([k, v]) => `[data-${k}="${v}"]`).join('')}`);
      assert.ok(btn && !btn.disabled, `${action} can be pressed`);
      btn.focus();
      btn.dispatchEvent(new Event('click', { bubbles: true }));
    },
    type(path, value) {
      const el = $(`[data-path="${path}"]`);
      el.focus();
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    problems: () => host.querySelectorAll('.re-problem').map((el) => ({ tag: el.tag, text: el.textContent, el })),
  };
}

const twoSteps = () => {
  const r = makeRecipe('alpha', 1);
  r.components[0].steps = [{ text: 'First.' }, { text: 'Second.' }];
  return r;
};

// ---------- focus ----------

test('moving a row to the top or the bottom keeps keyboard focus on that row', (t) => {
  const f = open(t, { recipe: twoSteps() });
  f.press('move-step', { dir: 1, i: 0 });
  assert.deepEqual(f.editor.getRecipe().components[0].steps.map((s) => s.text), ['Second.', 'First.']);
  assert.equal(page.activeElement.attrs['aria-label'], 'Move step 2 up');
  f.press('move-step', { dir: -1, i: 1 });
  assert.equal(page.activeElement.attrs['aria-label'], 'Move step 1 down');
});

// ---------- the problem list ----------

test('a problem names the row by its number in the form, also after blank rows', (t) => {
  const f = open(t, { recipe: makeRecipe('alpha', 1) });
  f.type('components.0.ingredients.0.item', '');
  f.type('components.0.ingredients.0.key', '');
  f.type('components.0.ingredients.0.amount', '');
  f.press('add-ingredient', { c: 0 });
  const row = f.editor.getRecipe().components[0].ingredients.length + 2; // the new row, after the blank first one and the others
  f.type(`components.0.ingredients.${row - 1}.item`, 'Flour');
  f.press('add-component');
  f.press('add-component');
  f.type('components.2.ingredients.0.item', 'Butter');
  f.type('components.2.ingredients.0.key', 'butter');
  f.press('add-step', { c: 0 }); // redraws the list now
  const texts = f.problems().map((p) => p.text);
  assert.equal(texts.length, 2, texts.join('\n'));
  assert.match(texts[0], new RegExp(`^Main › ingredient ${row} \\(Flour\\): add a filter key in lowercase`));
  assert.match(texts[1], /^Part 3: give it a name/);
});

test('every problem of an empty new recipe is a button that focuses a field', (t) => {
  const f = open(t, {});
  const problems = f.problems();
  assert.ok(problems.some((p) => p.text === 'Add an ingredient or a step.'));
  for (const p of problems) {
    assert.equal(p.tag, 'button', p.text);
    p.el.focus();
    p.el.dispatchEvent(new Event('click', { bubbles: true }));
    assert.ok(page.activeElement.dataset.path, p.text);
  }
  assert.equal(page.activeElement.dataset.path, 'components.0.name');

  f.press('remove-component', { c: 0 });
  f.press('focus', { 'path-target': 'components' });
  assert.equal(page.activeElement.dataset.action, 'add-component', 'with no part left, the button that adds one');
});

// ---------- saving ----------

/** A stand-in server: `disk` is recipes/ as a Map, `hold` makes a write wait. */
function server(t, recipes) {
  const s = { disk: new Map(recipes.map((r) => [r.id, structuredClone(r)])), writes: [], hold: null, invalid: [], refuse: null };
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => structuredClone(data) });
    if (method === 'GET') return reply(200, { recipes: [...s.disk.values()], invalid: s.invalid });
    const r = JSON.parse(body);
    s.writes.push(`${method} ${url}`);
    await s.hold;
    if (s.refuse) {
      const problems = s.refuse;
      s.refuse = null;
      return reply(400, { error: 'The recipe does not match the contract.', problems });
    }
    s.disk.set(r.id, r);
    return reply(method === 'POST' ? 201 : 200, { recipe: r, dequeued: [] });
  };
  return s;
}

test('a recipe changed elsewhere since it was opened is not overwritten without asking', async (t) => {
  const mine = makeRecipe('alpha', 1);
  const s = server(t, [mine]);
  const f = open(t, { recipe: structuredClone(mine) });
  s.disk.get('alpha').summary = 'Saved in another tab.';
  f.type('title', 'My title');
  f.press('save');
  await tick();
  assert.deepEqual(s.writes, [], 'nothing is written');
  assert.equal(s.disk.get('alpha').summary, 'Saved in another tab.');
  assert.match(f.$('.re-status').textContent, /changed somewhere else since you opened it, so nothing was saved/);
  assert.equal(f.$('.re-status').querySelector('a').href, '#/r/alpha');
  assert.equal(f.editor.getRecipe().title, 'My title', 'what was typed stays');
  assert.equal(f.$('[data-action="save"]').disabled, false);

  f.press('save');
  await tick();
  assert.deepEqual(s.writes, ['PUT /api/recipes/alpha'], 'a second press replaces it');
  assert.equal(s.disk.get('alpha').title, 'My title');
  f.type('title', 'My second title');
  f.press('save');
  await tick();
  assert.equal(s.disk.get('alpha').title, 'My second title', 'its own last save is not "elsewhere"');
});

test('a file another writer left failing the check is not overwritten without asking either', async (t) => {
  const mine = makeRecipe('alpha', 1);
  const s = server(t, [mine]);
  const f = open(t, { recipe: structuredClone(mine) });
  // The server lists such a file under `invalid`, not under `recipes`.
  s.disk.delete('alpha');
  s.invalid = [{ file: 'alpha.json', errors: ['partial recipes must list gaps'] }];
  f.type('title', 'My title');
  f.press('save');
  await tick();
  assert.deepEqual(s.writes, [], 'nothing is written');
  assert.match(f.$('.re-status').textContent, /recipes\/alpha\.json was changed somewhere else.*nothing was saved/);
  f.press('save');
  await tick();
  assert.deepEqual(s.writes, ['PUT /api/recipes/alpha'], 'a second press replaces it');
});

test('a problem the server named is gone from the list once a save is accepted', async (t) => {
  const mine = makeRecipe('alpha', 1);
  const s = server(t, [mine]);
  const f = open(t, { recipe: structuredClone(mine) });
  f.type('title', 'My title');
  s.refuse = ['schema: title: made up by the server'];
  f.press('save');
  await tick();
  assert.equal(f.problems().length, 1);
  f.press('save');
  await tick();
  assert.match(f.$('.re-status').textContent, /^Saved recipes\/alpha\.json/);
  assert.equal(f.problems().length, 0);
});

test('text typed while a save is under way is kept, and is an unsaved change', async (t) => {
  const s = server(t, []);
  let release;
  s.hold = new Promise((resolve) => { release = resolve; });
  const f = open(t, { recipe: undefined });
  const r = makeRecipe('alpha', 1);
  for (const [path, value] of Object.entries({
    'video.url': r.video.url, title: 'Alpha', summary: 'Short.', 'creator.name': 'A creator',
    'components.0.name': 'Main', 'components.0.ingredients.0.item': 'Eggs', 'components.0.ingredients.0.key': 'egg',
  })) f.type(path, value);
  f.press('save');
  await tick();
  f.type('title', 'Alpha with eggs');
  f.type('summary', 'Short. And one more sentence.');
  release();
  await tick();
  assert.equal(s.disk.get('alpha').summary, 'Short.');
  assert.equal(f.editor.getRecipe().summary, 'Short. And one more sentence.');
  assert.equal(f.editor.getRecipe().id, 'alpha', 'the id is the saved file now');
  assert.equal(f.$('[data-path="summary"]').value, 'Short. And one more sentence.');
  assert.equal(f.editor.isDirty(), true);
  f.press('save');
  await tick();
  assert.deepEqual(s.writes, ['POST /api/recipes', 'PUT /api/recipes/alpha']);
  assert.equal(s.disk.get('alpha').title, 'Alpha with eggs');
  assert.equal(f.editor.isDirty(), false);
});

test('the form drawn again after such a save leaves the cursor where the typing was', async (t) => {
  const r = makeRecipe('alpha', 1);
  const s = server(t, [r]);
  let release;
  s.hold = new Promise((resolve) => { release = resolve; });
  const f = open(t, { recipe: structuredClone(r) });
  f.type('title', 'My title');
  f.press('save');
  await tick();
  f.type('summary', 'Short and sweet.');
  Object.assign(page.activeElement, { selectionStart: 5, selectionEnd: 5 }); // typing in the middle of the text
  // A browser puts the cursor of a field it has just drawn at the start: the next letter would land there.
  const proto = Object.getPrototypeOf(page.activeElement);
  proto.setSelectionRange = function select(...range) { this.range = range; };
  t.after(() => { delete proto.setSelectionRange; });
  release();
  await tick();
  assert.equal(page.activeElement.dataset.path, 'summary');
  assert.deepEqual(page.activeElement.range, [5, 5]);
});

// ---------- the player ----------

test('the open video player stays while rows are added, moved, removed and restored', (t) => {
  const f = open(t, { recipe: twoSteps() });
  const player = f.$('[data-player]');
  player.open = true;
  player.dispatchEvent(new Event('toggle'));
  const video = player.querySelector('iframe');
  assert.ok(video);
  const part = player.closest('fieldset');
  part.remove = () => assert.fail('an iframe that leaves the page loads again');
  const order = () => f.$('.re-body').children.map((el) => el.tag).join(' ');
  const before = order();

  f.press('add-step', { c: 0 });
  assert.equal(page.activeElement.dataset.path, 'components.0.steps.2.text');
  f.type('components.0.steps.2.text', 'Third.');
  f.press('move-step', { dir: -1, i: 2 });
  f.press('remove-step', { i: 0 });
  f.press('undo');
  assert.equal(order(), before);
  assert.equal(f.host.querySelectorAll('[data-player]').length, 1);
  assert.ok(f.$('iframe') === video, 'the same video is still on the page');
  assert.deepEqual(f.editor.getRecipe().components[0].steps.map((s) => s.text), ['First.', 'Third.', 'Second.']);
  assert.equal(f.$('[data-path="components.0.steps.1.text"]').value, 'Third.');

  delete part.remove;
  player.open = false;
  f.press('add-step', { c: 0 });
  assert.ok(f.$('[data-player]') !== player, 'a closed player is drawn anew with the rest');
});

// ---------- offline audit, 14 Dec ----------

// With offline use on, a GET of /api/recipes that gets no network answer is given the copy the worker stored
// (x-rb-saved) or its empty stand-in (x-rb-fallback). Neither says what is on disk now. Taken for the disk, a copy
// from before another tab's save matched what this editor opened, and the PUT replaced that save unseen.
test('a saved copy from the offline worker is not taken for the recipe on disk', async (t) => {
  for (const [label, headers, listed] of [
    ['a stored copy', { 'x-rb-saved': '2026-12-14T08:00:00.000Z' }, (mine) => [mine]],
    ['the empty stand-in', { 'x-rb-fallback': '1' }, () => []],
  ]) {
    const mine = makeRecipe('alpha', 1);
    const disk = new Map([['alpha', { ...structuredClone(mine), summary: 'Saved in another tab.' }]]);
    const writes = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
      if (method === 'GET') {
        return new Response(JSON.stringify({ recipes: listed(structuredClone(mine)), invalid: [] }), {
          headers: { 'content-type': 'application/json', ...headers },
        });
      }
      writes.push(`${method} ${url}`);
      const r = JSON.parse(body);
      disk.set(r.id, r);
      return new Response(JSON.stringify({ recipe: r, dequeued: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const f = open(t, { recipe: structuredClone(mine) });
      f.type('title', 'My title');
      f.press('save');
      await tick(10);
      assert.deepEqual(writes, [], `${label}: nothing is written`);
      assert.equal(disk.get('alpha').summary, 'Saved in another tab.', label);
      assert.equal(f.$('.re-status').textContent, 'The Recipe Bank server is not answering. Start it with npm start, then try again.', label);
      assert.equal(f.editor.getRecipe().title, 'My title', `${label}: what was typed stays`);
    } finally {
      globalThis.fetch = real;
    }
  }
});
