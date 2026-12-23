// Saved records the page cannot read (cut-off JSON) or that another tab has replaced meanwhile. Damaged text is never
// written over without asking: the page shows it, and "Start again" asks first and then lets the page save again. A
// record another tab saved after this tab could not save is loaded, not replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProfile } from '../lib/household.mjs';
import * as shared from '../public/features/shared.mjs';
import { mount as mountHousehold, HOUSEHOLD_KEY } from '../public/features/household.mjs';
import { mount as mountBudget, BUDGET_KEY } from '../public/features/budget.mjs';
import { householdTarget } from '../public/features/household-target.js';
import { mount as mountWeek, addRecipeToWeek, PLAN_KEY } from '../public/features/week-plan.mjs';
import { mount as mountShop, PANTRY_KEY, ESTIMATES_KEY, CHECKED_KEY } from '../public/features/shopping-list.mjs';
import { makeRecipe } from './helpers/bank.mjs';

globalThis.document ??= Object.assign(new EventTarget(), { querySelectorAll: () => [], createElement: () => ({}), head: { append() {} } });
globalThis.window ??= new EventTarget();

const today = '2026-12-10';
const CUT_OFF = '{"note":"<b>mine</b>","shops":[{"total":"412.50"';

/** Storage over `data` (a Map two tabs can share). `full` refuses writes, `blind` refuses reads. */
function storageOn(data = new Map()) {
  const s = {
    data, full: false, blind: false,
    getItem(k) { if (s.blind) throw new Error('blocked'); return data.get(k) ?? null; },
    setItem(k, v) { if (s.full) throw new Error('quota'); data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
    json: (k) => JSON.parse(data.get(k) ?? 'null'),
  };
  return s;
}

/** A mount point that only holds markup and passes events on. */
function page() {
  const el = Object.assign(new EventTarget(), {
    innerHTML: '', setAttribute() {}, focus() {}, contains: () => true, querySelector: () => null, querySelectorAll: () => [],
    ownerDocument: { defaultView: { CustomEvent }, activeElement: null },
  });
  const fire = (type, target) => {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    el.dispatchEvent(e);
  };
  return Object.assign(el, {
    send: (kind, values) => fire('submit', { dataset: { rbForm: kind }, elements: { namedItem: (n) => ({ value: String(values[n] ?? '') }) } }),
    remove: (index) => fire('click', { closest: (sel) => (sel === '[data-rb-remove]' ? { dataset: { rbRemove: String(index) } } : null) }),
    tick: (key) => fire('change', { closest: (sel) => (sel === 'input[data-key]' ? { dataset: { key }, checked: true, closest: () => null } : null) }),
    offers: (key) => el.innerHTML.includes(`data-rb-restart="${key}"`),
    startAgain(key) {
      assert.ok(el.offers(key), `a Start again button for ${key}`);
      fire('click', { closest: (sel) => (sel === '[data-rb-restart]' ? { dataset: { rbRestart: key } } : null) });
    },
  });
}

/** A confirm() that records its questions; `answer` is what it says. */
function asking() {
  const ask = { answer: false, questions: [] };
  ask.confirm = (words) => { ask.questions.push(words); return ask.answer; };
  return ask;
}

function profileFields(changes = {}) {
  const p = defaultProfile();
  const values = { portionSize: p.portionSize, vegetarianDays: p.vegetarianDays, cookingDays: p.cookingDays };
  for (const [k, v] of Object.entries(p.people)) values[`people.${k}`] = v;
  for (const group of ['age', 'size']) for (const [k, v] of Object.entries(p.portionFactors[group])) values[`factor.${group}.${k}`] = v;
  return { ...values, ...changes };
}
const shop = (total) => ({ date: today, total, currency: 'SEK' });
const totals = (storage) => storage.json(BUDGET_KEY).shops.map((s) => s.total);

// ---------- the helpers ----------

test('startAgain removes damaged text only after a yes, and never a record that can be read', () => {
  const storage = storageOn(new Map([['k', CUT_OFF], ['good', '{"a":1}']]));
  const store = shared.makeStore(storage);
  const ask = asking();
  assert.equal(shared.startAgain(store, 'k', 'pantry', ask.confirm), false);
  assert.equal(storage.data.get('k'), CUT_OFF);
  assert.match(ask.questions[0], /pantry.*deleted/s);
  assert.equal(shared.startAgain(store, 'k', 'pantry'), false, 'no way to ask is a no');
  ask.answer = true;
  assert.equal(shared.startAgain(store, 'k', 'pantry', ask.confirm), true);
  assert.equal(storage.data.has('k'), false);
  assert.equal(shared.startAgain(store, 'good', 'pantry', ask.confirm), true);
  assert.equal(storage.data.get('good'), '{"a":1}', 'another tab started again meanwhile: its record stays');
});

test('makeStore with keepDamaged never writes over damaged text; without it (filters) the next write repairs it', () => {
  const storage = storageOn(new Map([['k', CUT_OFF]]));
  const store = shared.makeStore(storage, { keepDamaged: true });
  assert.equal(store.damaged('k'), CUT_OFF);
  assert.equal(store.damaged('none'), null);
  assert.equal(store.set('k', [1]), false);
  assert.equal(storage.data.get('k'), CUT_OFF);
  assert.equal(store.set('none', [1]), true);
  assert.equal(shared.makeStore(null).damaged('k'), null);
  assert.equal(shared.makeStore(storage).set('k', [1]), true);
});

test('the saved text is shown as text, and nothing is drawn when every record can be read', () => {
  const html = shared.renderDamaged([{ key: 'k', what: 'pantry', text: CUT_OFF }, { key: 'fine', what: 'ticks', text: null }]);
  assert.ok(html.includes(shared.esc(CUT_OFF)));
  assert.ok(!html.includes('<b>'));
  assert.match(html, /data-rb-restart="k"[^>]*>Start again</);
  assert.doesNotMatch(html, /fine/);
  assert.equal(shared.renderDamaged([{ key: 'fine', what: 'ticks', text: null }]), '');
});

// ---------- household and budget ----------

test('household: a damaged record can be started again; what was saved in this visit is stored then', () => {
  const storage = storageOn(new Map([[HOUSEHOLD_KEY, CUT_OFF]]));
  const ask = asking();
  const el = page();
  mountHousehold(el, { storage, confirm: ask.confirm });
  assert.ok(el.innerHTML.includes(shared.esc(CUT_OFF)), 'the saved text can be read and copied');
  el.send('household', profileFields({ 'people.adult': 4 }));
  assert.equal(storage.data.get(HOUSEHOLD_KEY), CUT_OFF);
  el.startAgain(HOUSEHOLD_KEY);
  assert.equal(storage.data.get(HOUSEHOLD_KEY), CUT_OFF, 'the answer was no');
  assert.ok(el.offers(HOUSEHOLD_KEY));

  ask.answer = true;
  el.startAgain(HOUSEHOLD_KEY);
  assert.equal(storage.json(HOUSEHOLD_KEY).people.adult, 4);
  assert.equal(householdTarget(() => storage).servings, 4, 'the week plan and scaling read it');
  assert.ok(!el.offers(HOUSEHOLD_KEY));
  assert.doesNotMatch(el.innerHTML, /could not be read/);
  el.send('household', profileFields({ 'people.adult': 3 }));
  assert.equal(storage.json(HOUSEHOLD_KEY).people.adult, 3);
});

test('household: Start again with nothing entered stores nothing until Save', () => {
  const storage = storageOn(new Map([[HOUSEHOLD_KEY, CUT_OFF]]));
  const el = page();
  mountHousehold(el, { storage, confirm: () => true });
  el.startAgain(HOUSEHOLD_KEY);
  assert.equal(storage.data.has(HOUSEHOLD_KEY), false);
  assert.match(el.innerHTML, /Nothing is saved yet/);
  el.send('household', profileFields());
  assert.equal(storage.json(HOUSEHOLD_KEY).people.adult, 2);
});

test('budget: a damaged record can be started again; the shops added in this visit are stored then', () => {
  const storage = storageOn(new Map([[BUDGET_KEY, CUT_OFF]]));
  const ask = asking();
  const el = page();
  mountBudget(el, { storage, today, confirm: ask.confirm });
  assert.ok(el.innerHTML.includes(shared.esc(CUT_OFF)));
  el.send('shop', shop('10'));
  el.send('shop', shop('20'));
  el.startAgain(BUDGET_KEY);
  assert.equal(storage.data.get(BUDGET_KEY), CUT_OFF, 'the answer was no');
  ask.answer = true;
  el.startAgain(BUDGET_KEY);
  assert.deepEqual(totals(storage), ['10', '20']);
  assert.match(el.innerHTML, /Saved on this device\./);
  assert.ok(!el.offers(BUDGET_KEY));
  el.send('shop', shop('30'));
  assert.deepEqual(totals(storage), ['10', '20', '30']);
});

test('the notices say how long an unsaved change really lasts', () => {
  for (const words of [shared.DAMAGED_NOTICE, shared.UNKEPT_NOTICE]) {
    assert.match(words, /until you leave this page/);
    assert.doesNotMatch(words, /visit/);
  }
});

test('budget: after a failed write the next save keeps what another tab saved meanwhile, and says so', () => {
  const data = new Map();
  const [mine, theirs] = [storageOn(data), storageOn(data)];
  const [a, b] = [page(), page()];
  mountBudget(a, { storage: mine, today });
  a.send('shop', shop('1'));
  mountBudget(b, { storage: theirs, today });
  mine.full = true;
  a.send('shop', shop('2'));
  assert.deepEqual(totals(mine), ['1']);
  b.send('shop', shop('3'));
  mine.full = false;
  a.send('shop', shop('4'));
  assert.deepEqual(totals(mine), ['1', '3', '2', '4'], 'their shop, and both of ours');
  assert.match(a.innerHTML, /Another tab had saved a newer budget/);
  a.send('shop', shop('5'));
  assert.deepEqual(totals(mine), ['1', '3', '2', '4', '5']);
  assert.doesNotMatch(a.innerHTML, /Another tab/);
});

test('budget: old settings and a removal from an old list are not applied to a newer record', () => {
  const data = new Map();
  const [mine, theirs] = [storageOn(data), storageOn(data)];
  const [a, b] = [page(), page()];
  const offers = [];
  mountBudget(a, { storage: mine, today, undoToast: (label) => offers.push(label) });
  a.send('shop', shop('1'));
  mountBudget(b, { storage: theirs, today });
  b.send('budget', { period: 'month', amount: '900', currency: 'SEK' });
  a.send('budget', { period: 'week', amount: '500', currency: 'SEK' });
  assert.equal(mine.json(BUDGET_KEY).budget.amount, '900');
  assert.match(a.innerHTML, /Another tab had saved a newer budget/);
  a.send('budget', { period: 'week', amount: '500', currency: 'SEK' });
  assert.equal(mine.json(BUDGET_KEY).budget.amount, '500', 'made again, it counts');

  b.send('shop', shop('2'));
  a.remove(0);
  assert.deepEqual(totals(mine), ['1', '2']);
  assert.deepEqual(offers, [], 'nothing was removed, so there is nothing to undo');
});

test('budget: a record that could not be read at first is not replaced by an empty one', () => {
  const storage = storageOn(new Map([[BUDGET_KEY, JSON.stringify({ budget: { period: 'week', amount: '700', currency: 'SEK' }, shops: [shop('9')] })]]));
  storage.blind = true;
  const el = page();
  mountBudget(el, { storage, today });
  storage.blind = false;
  el.send('shop', shop('4'));
  assert.deepEqual(totals(storage), ['9', '4']);
  assert.equal(storage.json(BUDGET_KEY).budget.amount, '700');
});

test('household: a newer household from another tab is shown, not replaced', () => {
  const data = new Map();
  const [mine, theirs] = [storageOn(data), storageOn(data)];
  const [a, b] = [page(), page()];
  mountHousehold(a, { storage: mine });
  mountHousehold(b, { storage: theirs });
  mine.full = true;
  a.send('household', profileFields({ 'people.adult': 5 }));
  b.send('household', profileFields({ 'people.adult': 3 }));
  mine.full = false;
  a.send('household', profileFields({ 'people.adult': 5 }));
  assert.equal(mine.json(HOUSEHOLD_KEY).people.adult, 3);
  assert.match(a.innerHTML, /Another tab had saved a newer household/);
  assert.match(a.innerHTML, /<strong>3 adults<\/strong>/);
  a.send('household', profileFields({ 'people.adult': 5 }));
  assert.equal(mine.json(HOUSEHOLD_KEY).people.adult, 5);
});

// ---------- week plan and shopping list ----------

const recipes = [makeRecipe('alpha', 1), makeRecipe('beta', 2)];

test('week plan: a damaged plan is kept until Start again', () => {
  const storage = storageOn(new Map([[PLAN_KEY, CUT_OFF]]));
  const ask = asking();
  const el = page();
  const week = mountWeek(el, { recipes, storage, css: false, confirm: ask.confirm });
  assert.ok(el.innerHTML.includes(shared.esc(CUT_OFF)));
  assert.equal(week.add('alpha', 'mon'), false);
  addRecipeToWeek('beta', null, { storage });
  assert.equal(storage.data.get(PLAN_KEY), CUT_OFF);
  el.startAgain(PLAN_KEY);
  assert.equal(storage.data.get(PLAN_KEY), CUT_OFF, 'the answer was no');
  ask.answer = true;
  el.startAgain(PLAN_KEY);
  assert.ok(!el.offers(PLAN_KEY));
  assert.equal(week.add('alpha', 'mon'), true);
  assert.deepEqual(storage.json(PLAN_KEY).items.map((it) => it.recipe), ['alpha']);
  week.destroy();
});

test('shopping list: a damaged pantry, numbers or ticks are kept until Start again, each on its own', () => {
  const storage = storageOn(new Map([PANTRY_KEY, ESTIMATES_KEY, CHECKED_KEY].map((k) => [k, CUT_OFF])));
  const ask = asking();
  const el = page();
  const plan = { items: [{ recipe: 'alpha', day: null, id: 'm1' }] };
  const list = mountShop(el, { recipes, plan, storage, css: false, household: true, confirm: ask.confirm });
  for (const key of [PANTRY_KEY, ESTIMATES_KEY, CHECKED_KEY]) assert.ok(el.offers(key), key);
  list.setPantry(['flour']);
  list.setServesEstimate('alpha', 4);
  el.tick('egg');
  for (const key of [PANTRY_KEY, ESTIMATES_KEY, CHECKED_KEY]) assert.equal(storage.data.get(key), CUT_OFF, key);
  el.startAgain(PANTRY_KEY);
  assert.equal(storage.data.get(PANTRY_KEY), CUT_OFF, 'the answer was no');

  ask.answer = true;
  el.startAgain(PANTRY_KEY);
  assert.deepEqual(storage.json(PANTRY_KEY), ['flour'], 'what was changed on this page is stored');
  assert.ok(!el.offers(PANTRY_KEY));
  assert.equal(storage.data.get(ESTIMATES_KEY), CUT_OFF, 'only the one that was asked about');
  el.startAgain(ESTIMATES_KEY);
  assert.deepEqual(storage.json(ESTIMATES_KEY), { alpha: 4 });
  el.startAgain(CHECKED_KEY);
  assert.deepEqual(Object.keys(storage.json(CHECKED_KEY)), ['egg']);
  assert.doesNotMatch(el.innerHTML, /could not be read|unreadable/);
  list.destroy();

  // On the creator's amounts there is no pantry on the page, so only the ticks are named.
  storage.data.set(PANTRY_KEY, CUT_OFF);
  storage.data.set(CHECKED_KEY, CUT_OFF);
  const plain = mountShop(el, { recipes, plan, storage, css: false, confirm: ask.confirm });
  assert.ok(el.offers(CHECKED_KEY) && !el.offers(PANTRY_KEY));
  el.startAgain(CHECKED_KEY);
  assert.equal(storage.data.has(CHECKED_KEY), false, 'nothing ticked here: nothing to store');
  plain.destroy();
});

test('shopping list: damaged ticks are shown with nothing planned too, on the creator\'s amounts as well', () => {
  const storage = storageOn(new Map([[CHECKED_KEY, CUT_OFF]]));
  const el = page();
  let focused = 0;
  el.focus = () => { focused += 1; };
  const list = mountShop(el, { recipes, plan: { items: [] }, storage, css: false, confirm: () => true });
  assert.ok(el.offers(CHECKED_KEY));
  assert.doesNotMatch(el.innerHTML, /data-copy|data-untick/, 'no empty list around it');
  el.startAgain(CHECKED_KEY);
  assert.equal(el.innerHTML, '', 'nothing planned, nothing damaged: nothing drawn');
  assert.equal(focused, 1, 'the focus goes to the place of the list');
  assert.equal(storage.data.has(CHECKED_KEY), false);
  list.destroy();
});

test('shopping list: what another tab saved while Start again was asking stays', () => {
  const plan = { items: [{ recipe: 'alpha', day: null, id: 'm1' }] };
  for (const [key, theirs, change] of [
    [PANTRY_KEY, ['olive oil'], (list) => list.setPantry(['flour'])],
    [ESTIMATES_KEY, { alpha: 6 }, (list) => list.setServesEstimate('alpha', 4)],
    [CHECKED_KEY, { egg: ['other'] }, (list, el) => el.tick('egg')],
  ]) {
    const storage = storageOn(new Map([[key, CUT_OFF]]));
    const el = page();
    const confirm = () => { storage.data.set(key, JSON.stringify(theirs)); return true; };
    const list = mountShop(el, { recipes, plan, storage, css: false, household: true, confirm });
    change(list, el);
    assert.equal(storage.data.get(key), CUT_OFF, key);
    el.startAgain(key);
    assert.deepEqual(storage.json(key), theirs, key);
    assert.ok(!el.offers(key));
    assert.doesNotMatch(el.innerHTML, /unreadable/, 'the notice goes: this page now shows what is stored');
    if (key === PANTRY_KEY) assert.deepEqual(list.getPantry(), theirs);
    if (key === ESTIMATES_KEY) assert.deepEqual({ ...list.getEstimates() }, theirs);
    list.destroy();
  }
});

test('shopping list: another tab\'s pantry is shown after Start again, also in a list that was given one to begin with', () => {
  const start = (confirmWrites) => {
    const storage = storageOn(new Map([[PANTRY_KEY, CUT_OFF]]));
    const confirm = () => { if (confirmWrites) storage.data.set(PANTRY_KEY, confirmWrites); return true; };
    const el = page();
    const list = mountShop(el, { recipes, plan: { items: [] }, storage, css: false, household: true, pantry: ['salt'], confirm });
    el.startAgain(PANTRY_KEY);
    const pantry = list.getPantry();
    list.destroy();
    return pantry;
  };
  assert.deepEqual(start('["olive oil"]'), ['olive oil']);
  assert.deepEqual(start(null), ['salt'], 'nobody saved: the pantry it was given');
});

test('shopping list: Start again never leaves the focus on a button that is gone, also with nothing planned', () => {
  const marks = { 'input[data-key]': /<input[^>]*data-key=/, '.rbf-pantry-edit summary': /rbf-pantry-edit/, '[data-serves-save]': /data-serves-save/, h2: /<h2/, '.rbf': /class="rbf / };
  const focused = [];
  const el = page();
  el.querySelector = (sel) => (marks[sel]?.test(el.innerHTML) ? { focus: () => focused.push(sel), setAttribute() {} } : null);
  const list = (key, items) => {
    focused.length = 0;
    const storage = storageOn(new Map([[key, CUT_OFF]]));
    const shop = mountShop(el, { recipes, plan: { items }, storage, css: false, household: true, confirm: () => true });
    el.startAgain(key);
    shop.destroy();
    return focused.at(-1);
  };
  const planned = [{ recipe: 'alpha', day: null, id: 'm1' }];
  assert.equal(list(CHECKED_KEY, planned), 'input[data-key]');
  assert.equal(list(CHECKED_KEY, []), '.rbf-pantry-edit summary', 'nothing planned: no boxes');
  assert.equal(list(ESTIMATES_KEY, []), '.rbf-pantry-edit summary', 'nothing planned: no number to save');
  assert.equal(list(PANTRY_KEY, []), '.rbf-pantry-edit summary');
});
