// The serving control (public/features/scale.mjs) as a screen reader and a keyboard meet it: a change updates the
// control in place, so the live serving count is heard, once, and the pressed button keeps focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installTreeDom } from './helpers/tree-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';
import { mount } from '../public/features/scale.mjs';

const page = installTreeDom();

/** A mounted scaler. `focused` lists every element that takes focus. */
function scaler(serves, options = {}) {
  const el = page.createElement('div');
  page.body.append(el);
  const focused = [];
  const api = mount(el, { recipe: makeRecipe('alpha', 1, { serves }), css: false, ...options });
  const find = (sel) => el.querySelector(sel);
  const press = (sel) => {
    const btn = find(sel);
    btn.focus(); // as a press does
    const { focus } = Object.getPrototypeOf(btn);
    for (const b of el.querySelectorAll('button')) b.focus = () => { if (page.activeElement !== b) focused.push(b.attrs['aria-label'] ?? b.textContent); focus.call(b); };
    btn.dispatchEvent(new Event('click', { bubbles: true }));
  };
  return { el, api, find, press, focused };
}

test('More and Fewer change the number in the live count that is already there, and focus does not move', () => {
  const { find, press, focused } = scaler('4');
  const [count, more] = [find('[data-target]'), find('[data-step="1"]')];
  assert.equal(count.attrs['aria-live'], 'polite');
  press('[data-step="1"]');
  assert.ok(find('[data-target]') === count, 'a new live region would not be announced');
  assert.equal(count.textContent, '5');
  assert.ok(find('[data-step="1"]') === more && page.activeElement === more, 'More keeps focus');
  assert.deepEqual(focused, [], 'and is not read out a second time');
  assert.match(find('.rbf-scale-note').textContent, /^Scaled ×1/);
  press('[data-step="-1"]');
  assert.equal(count.textContent, '4');
  assert.equal(find('.rbf-scale-note').textContent, 'Amounts as the creator gave them.');
  assert.ok(find('[data-reset]') === null);
});

test('Fewer turns gray at 1 and works again after More, in the same control', () => {
  const why = [];
  const { el, find, press } = scaler('2', { explainDisabled: (btn, reason) => { btn.why = reason; why.push(reason); } });
  press('[data-step="-1"]');
  assert.equal(find('[data-step="-1"]').why, 'Already at 1 serving');
  assert.equal(find('[data-step="-1"]').disabled, false, 'it can keep focus');
  press('[data-step="1"]');
  assert.equal(find('[data-step="-1"]').why, null);
  assert.equal(el.querySelectorAll('[data-step="-1"]').length, 1);
  const plain = scaler('2');
  plain.press('[data-step="-1"]');
  assert.equal(plain.find('[data-step="-1"]').disabled, true, 'without a reason to give it is natively disabled');
});

test('a factor keeps focus on its button; Original amounts hands focus on when it goes', () => {
  const { find, press } = scaler(null);
  const double = find('button[data-factor="2"]');
  press('button[data-factor="2"]');
  assert.ok(page.activeElement === double, '×2 keeps focus');
  assert.equal(double.attrs['aria-pressed'], 'true');
  assert.equal(find('button[data-factor="1"]').attrs['aria-pressed'], 'false');
  press('[data-reset]');
  assert.ok(find('[data-reset]') === null);
  assert.ok(page.activeElement === find('button[data-factor="1"]'), 'focus is on ×1, not lost');
  const servings = scaler('4');
  servings.press('[data-step="1"]');
  servings.press('[data-reset]');
  assert.equal(servings.find('[data-target]').textContent, '4');
  assert.ok(page.activeElement === servings.find('[data-step="1"]'));
});

test('the scaled ingredient list follows in place too', () => {
  const recipe = makeRecipe('alpha', 1, { serves: '4', components: [{ name: 'Main', ingredients: [{ item: 'Rice', key: 'rice', amount: '2 cups', basis: 'spoken' }], steps: [] }] });
  const { el, find, press } = scaler('4', { recipe, list: true });
  press('[data-step="1"]');
  assert.equal(el.querySelectorAll('.rbf-scale-list').length, 1);
  assert.match(find('.rbf-scale-list').textContent, /creator: 2 cups/);
  assert.equal(find('.rbf-scale').attrs['data-factor'], '1.25');
});
