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
