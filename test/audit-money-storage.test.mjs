// A saved household or budget that cannot be read is kept as it is: a Save or an Add shop does not write over the
// damaged record, and lasts until the reader leaves the page. Starting again is in damaged-records.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProfile } from '../lib/household.mjs';
import { mount as mountHousehold, HOUSEHOLD_KEY } from '../public/features/household.mjs';
import { mount as mountBudget, BUDGET_KEY } from '../public/features/budget.mjs';
import * as shared from '../public/features/shared.mjs';

// Only the event/element surface mount uses, as in test/household-ui.test.mjs.
class Element extends EventTarget {
  markup = '';
  get innerHTML() { return this.markup; }
  set innerHTML(html) { this.markup = html; }
  status = { textContent: '', setAttribute() {}, focus() {} };
  summary = { innerHTML: '' };
  ownerDocument = { defaultView: { CustomEvent } };
  contains() { return true; }
  querySelector(selector) { return selector === '.rb-budget-summary' ? this.summary : this.status; }
  querySelectorAll() { return []; }
}
const form = (kind, values) => ({ dataset: { rbForm: kind }, elements: { namedItem: (name) => ({ value: String(values[name] ?? '') }) } });
function submit(root, kind, values) {
  const event = new Event('submit', { cancelable: true });
  Object.defineProperty(event, 'target', { value: form(kind, values) });
  root.dispatchEvent(event);
}
function profileFields(p = defaultProfile()) {
  const values = { portionSize: p.portionSize, vegetarianDays: p.vegetarianDays, cookingDays: p.cookingDays };
  for (const [k, v] of Object.entries(p.people)) values[`people.${k}`] = v;
  for (const group of ['age', 'size']) for (const [k, v] of Object.entries(p.portionFactors[group])) values[`factor.${group}.${k}`] = v;
  return values;
}
/** Memory storage that counts the writes per key. */
const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  const writes = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); writes.set(k, (writes.get(k) ?? 0) + 1); },
    writes: (k) => writes.get(k) ?? 0,
  };
};
const today = '2026-11-11';
const DAMAGED_HOUSEHOLD = '{"people":{"adult":3,"teen":1},"portionSize":"heart';
const DAMAGED_BUDGET = '{"budget":{"period":"week","amount":"900","currency":"SEK"},"shops":[{"date":"2026-11-02","total":"412.50","curr';

test('readStoredState tells a stored record that cannot be read from storage that is blocked', () => {
  assert.equal(typeof shared.readStoredState, 'function');
  const read = (storage) => shared.readStoredState(storage, 'k', 'fallback');
  assert.deepEqual(read(() => ({ getItem: () => '{"a":1}' })), { value: { a: 1 }, state: 'ok' });
  assert.deepEqual(read(() => ({ getItem: () => null })), { value: 'fallback', state: 'ok' });
  assert.deepEqual(read(() => ({ getItem: () => '{bad' })), { value: 'fallback', state: 'damaged' });
  for (const storage of [() => null, () => { throw Error('getter'); }, () => ({ getItem() { throw Error('denied'); } })]) {
    assert.deepEqual(read(storage), { value: 'fallback', state: 'unavailable' });
  }
  // readStored keeps its old answer for every caller.
  assert.deepEqual(shared.readStored(() => ({ getItem: () => '{bad' }), 'k', 'fallback'), { value: 'fallback', available: false });
  assert.deepEqual(shared.readStored(() => ({ getItem: () => '{"a":1}' }), 'k', null), { value: { a: 1 }, available: true });
});

test('a damaged saved household stays byte for byte; Save works until the page is left', () => {
  const storage = memoryStorage({ [HOUSEHOLD_KEY]: DAMAGED_HOUSEHOLD });
  const root = new Element();
  const mounted = mountHousehold(root, { storage });
  assert.match(root.innerHTML, /could not be read and is kept as it is/);
  assert.match(root.innerHTML, /until you leave this page/);

  let detail;
  root.addEventListener('recipe-bank:household-change', (e) => { detail = e.detail; });
  submit(root, 'household', { ...profileFields(), 'people.child6to10': 1 });
  assert.equal(detail.servingsPerMeal, 2.6, 'the profile works in memory');
  assert.match(root.innerHTML, /1 child aged 6-10/);
  assert.match(root.innerHTML, /could not be read and is kept as it is/);
  submit(root, 'household', { ...profileFields(), 'people.adult': 4 });
  assert.equal(detail.servingsPerMeal, 4);

  assert.equal(storage.getItem(HOUSEHOLD_KEY), DAMAGED_HOUSEHOLD);
  assert.equal(storage.writes(HOUSEHOLD_KEY), 0);
  mounted.destroy();
  const again = new Element(); mountHousehold(again, { storage });
  assert.match(again.innerHTML, /could not be read and is kept as it is/);
});

test('a damaged saved budget stays byte for byte; Save, Add shop, Remove and Undo work until the page is left', () => {
  const storage = memoryStorage({ [BUDGET_KEY]: DAMAGED_BUDGET });
  const undos = [];
  const root = new Element();
  const mounted = mountBudget(root, { storage, today, undoToast: (label, { undo }) => undos.push(undo) });
  assert.match(root.innerHTML, /could not be read and is kept as it is/);
  assert.match(root.innerHTML, /until you leave this page/);

  let detail;
  root.addEventListener('recipe-bank:budget-change', (e) => { detail = e.detail; });
  submit(root, 'budget', { period: 'week', amount: '500', currency: 'SEK' });
  assert.equal(detail.budget.amount, '500');
  submit(root, 'shop', { date: today, total: '12,50', currency: 'SEK', note: 'visit only shop' });
  submit(root, 'shop', { date: today, total: '7', currency: 'SEK' });
  assert.equal(detail.shops.length, 2, 'the shops work in memory');
  assert.equal(detail.summary.spendMinor, 1950);
  assert.match(root.innerHTML, /visit only shop/);
  assert.match(root.innerHTML, /could not be read and is kept as it is/);

  const button = { dataset: { rbRemove: '1' } };
  const click = new Event('click'); Object.defineProperty(click, 'target', { value: { closest: () => button } });
  root.dispatchEvent(click);
  assert.equal(detail.shops.length, 1);
  mounted.destroy();
  for (const undo of undos) undo(); // after the page has gone: still nothing is written

  assert.equal(storage.getItem(BUDGET_KEY), DAMAGED_BUDGET);
  assert.equal(storage.writes(BUDGET_KEY), 0);
  const again = new Element(); mountBudget(again, { storage, today });
  assert.match(again.innerHTML, /could not be read and is kept as it is/);
});
