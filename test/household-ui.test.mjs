import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProfile } from '../lib/household.mjs';
import { renderHousehold, mount as mountHousehold, HOUSEHOLD_KEY } from '../public/features/household.mjs';
import { renderBudget, mount as mountBudget, BUDGET_KEY, defaultBudget } from '../public/features/budget.mjs';
import { esc, readStored, writeStored } from '../public/features/shared.mjs';

// Only the event/element surface used by mount. No browser globals or dependencies needed.
class Element extends EventTarget {
  markup = '';
  renders = 0;
  get innerHTML() { return this.markup; }
  set innerHTML(html) { this.markup = html; this.renders++; }
  status = { textContent: '', setAttribute() {}, focus() {} };
  summary = { innerHTML: '' };
  ownerDocument = { defaultView: { CustomEvent } };
  contains(target) { return target.inside !== false; }
  querySelector(selector) { return selector === '.rb-budget-summary' ? this.summary : this.status; }
  querySelectorAll() { return []; }
}
const form = (kind, values) => ({ dataset: { rbForm: kind }, elements: { namedItem: (name) => ({ value: String(values[name] ?? '') }) } });
function submit(root, kind, values) {
  const event = new Event('submit', { cancelable: true });
  Object.defineProperty(event, 'target', { value: form(kind, values) });
  root.dispatchEvent(event);
  return event;
}
function profileFields(p = defaultProfile()) {
  const values = { portionSize: p.portionSize, vegetarianDays: p.vegetarianDays, cookingDays: p.cookingDays };
  for (const [k, v] of Object.entries(p.people)) values[`people.${k}`] = v;
  for (const group of ['age', 'size']) for (const [k, v] of Object.entries(p.portionFactors[group])) values[`factor.${group}.${k}`] = v;
  return values;
}
const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};
const throwingStorage = { getItem() { throw Error('read denied'); }, setItem() { throw Error('write denied'); } };
const today = '2026-11-11';

test('pure renderers escape all user strings including hostile shop notes and errors', () => {
  const attack = '<img src=x onerror="alert(1)">&\'';
  assert.equal(esc(attack), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
  const html = renderBudget(defaultBudget(), [{ date: today, total: '12', currency: 'SEK', note: attack }], { today, household: defaultProfile(), message: attack, errors: [attack] });
  assert.ok(html.includes(esc(attack))); assert.ok(!html.includes('<img'));
  assert.ok(renderHousehold(defaultProfile(), { message: attack, errors: [attack] }).includes(esc(attack)));
  assert.match(renderBudget(defaultBudget(), [], { today }), /No shops recorded yet/);
  assert.match(renderHousehold(defaultProfile()), /<br>2 adult-equivalent servings per meal \(estimate\)/);
  assert.doesNotMatch(renderHousehold(defaultProfile()), /2\.0/);
});

test('storage helpers handle disabled storage, thrown getters, corrupt JSON and write failures', () => {
  for (const storage of [() => throwingStorage, () => null, () => { throw Error('getter'); }, () => ({ getItem: () => '{bad' })]) {
    assert.deepEqual(readStored(storage, 'recipe-bank:test', 'fallback'), { value: 'fallback', available: false });
    assert.equal(writeStored(storage, 'recipe-bank:test', {}), false);
  }
  const storage = memoryStorage();
  assert.equal(writeStored(() => storage, 'recipe-bank:test', { a: 1 }), true);
  assert.deepEqual(readStored(() => storage, 'recipe-bank:test', null).value, { a: 1 });
});

test('household mount saves, emits exact serving interface, validates, reloads and destroys', () => {
  const root = new Element(), storage = memoryStorage();
  const mounted = mountHousehold(root, { storage });
  let detail; root.addEventListener('recipe-bank:household-change', (e) => { detail = e.detail; });
  const values = { ...profileFields(), 'people.child6to10': 1 };
  assert.equal(submit(root, 'household', values).defaultPrevented, true);
  assert.equal(detail.servingsPerMeal, 2.6); assert.equal(detail.profile.people.child6to10, 1);
  assert.equal(JSON.parse(storage.getItem(HOUSEHOLD_KEY)).people.child6to10, 1);
  // What a listener changes in the event detail does not reach storage, nor a panel mounted from it. (The mounted
  // panel itself never re-renders its internal profile after an event: the next render follows the next submit.)
  detail.profile.people.adult = 90;
  assert.equal(JSON.parse(storage.getItem(HOUSEHOLD_KEY)).people.adult, 2);
  const fresh = new Element(); mountHousehold(fresh, { storage }); assert.match(fresh.innerHTML, /2 adults/);
  submit(root, 'household', { ...values, 'people.adult': '' }); assert.equal(root.status.textContent, 'Adults: enter a whole number from 0 to 100.');
  mounted.destroy(); assert.equal(root.innerHTML, '');
  submit(root, 'household', values); assert.equal(root.innerHTML, '');
});

test('both modules remain usable when storage reads and writes throw', () => {
  for (const storage of [throwingStorage, null]) {
    const h = new Element(); mountHousehold(h, { storage });
    assert.match(h.innerHTML, /Storage unavailable/);
    let servings; h.addEventListener('recipe-bank:household-change', (e) => { servings = e.detail.servingsPerMeal; });
    submit(h, 'household', profileFields()); assert.equal(servings, 2);
    assert.match(h.innerHTML, /Storage unavailable/);
    const b = new Element(); const mounted = mountBudget(b, { storage, today });
    submit(b, 'shop', { date: today, total: '12.50', currency: 'SEK', note: 'visit only' });
    assert.match(b.innerHTML, /visit only/); assert.match(b.innerHTML, /Storage unavailable/);
    mounted.destroy(); assert.equal(b.innerHTML, '');
  }
});

test('budget forms, currency flags, event details, household updates, remove and cleanup', () => {
  const root = new Element(), h = new Element(), storage = memoryStorage();
  const mounted = mountBudget(root, { storage, today, householdElement: h });
  let detail; root.addEventListener('recipe-bank:budget-change', (e) => { detail = e.detail; });
  submit(root, 'budget', { period: 'month', amount: '200', currency: 'sek' });
  assert.equal(detail.budget.currency, 'SEK'); assert.equal(detail.budget.period, 'month');
  submit(root, 'shop', { date: today, total: '10', currency: 'SEK', meals: '2', note: 'pantry' });
  assert.equal(detail.summary.perMealMinor, 500); assert.equal(detail.summary.perPersonMinor, 500);
  submit(root, 'shop', { date: today, total: '5', currency: 'USD' });
  assert.match(root.innerHTML, /Other currencies excluded/);
  assert.equal(JSON.parse(storage.getItem(BUDGET_KEY)).shops.length, 2);
  const p = defaultProfile(); p.people.adult = 1;
  const rendersBeforeHouseholdSave = root.renders;
  h.dispatchEvent(new CustomEvent('recipe-bank:household-change', { detail: { profile: p } }));
  assert.equal(root.renders, rendersBeforeHouseholdSave, 'household saves must preserve unsaved budget and shop forms');
  assert.match(root.summary.innerHTML, /Per person<\/dt><dd>SEK\s*10.00/);
  mounted.setHousehold(defaultProfile());
  assert.equal(root.renders, rendersBeforeHouseholdSave);
  assert.match(root.summary.innerHTML, /Per person<\/dt><dd>SEK\s*5.00/);
  detail.shops[0].total = '10000';
  const button = { dataset: { rbRemove: '1' } };
  const click = new Event('click'); Object.defineProperty(click, 'target', { value: { closest: () => button } });
  root.dispatchEvent(click); assert.equal(detail.shops.length, 1); assert.equal(detail.shops[0].total, '10');
  const fresh = new Element(); mountBudget(fresh, { storage, today }); assert.match(fresh.innerHTML, /pantry/);
  submit(root, 'budget', { period: 'year', amount: '-1', currency: 'BAD' });
  assert.equal(root.status.textContent, 'Amount: "-1" is not an amount: write it like 1250 or 12.50. Period: pick week or month. Currency: enter a three-letter currency code, like EUR or SEK.');
  submit(root, 'shop', { date: '2026-02-30', total: '2', currency: 'SEK' }); assert.equal(root.status.textContent, 'Date: pick a real date.');
  mounted.destroy();
  h.dispatchEvent(new CustomEvent('recipe-bank:household-change', { detail: { profile: p } }));
  root.dispatchEvent(click); assert.equal(root.innerHTML, '');
});

test('corrupt persisted shapes are filtered and profile fields are allowlisted', () => {
  const storage = memoryStorage();
  storage.setItem(BUDGET_KEY, JSON.stringify({ budget: null, shops: [{ note: 'bad' }] }));
  const root = new Element(); mountBudget(root, { storage, today });
  assert.match(root.innerHTML, /invalid and was skipped/); assert.match(root.innerHTML, /No shops recorded/);
  storage.setItem(HOUSEHOLD_KEY, JSON.stringify({ people: { adult: 3 }, name: 'never render this' }));
  const h = new Element(); mountHousehold(h, { storage });
  assert.match(h.innerHTML, /3 adults/); assert.ok(!h.innerHTML.includes('never render this'));
});

test('CSV import appends valid rows, emits changes and rejects bad imports without mutation', () => {
  const root = new Element(), storage = memoryStorage();
  mountBudget(root, { storage, today });
  let detail; root.addEventListener('recipe-bank:budget-change', (e) => { detail = e.detail; });
  submit(root, 'shops-csv', { csv: `date,total,currency,meals,note\n${today},12,SEK,2,"Beans, ""big"" tins"` });
  assert.equal(detail.shops.length, 1); assert.equal(detail.shops[0].note, 'Beans, "big" tins');
  assert.match(root.innerHTML, /CSV export/);
  submit(root, 'shops-csv', { csv: 'bad header' });
  assert.match(root.status.textContent, /header must/);
  assert.equal(JSON.parse(storage.getItem(BUDGET_KEY)).shops.length, 1);
});

test('mounts survive a throwing global localStorage getter and a failed write after a valid read', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('blocked getter'); } });
    const h = new Element(), b = new Element();
    mountHousehold(h); mountBudget(b, { today });
    assert.match(h.innerHTML, /Storage unavailable/); assert.match(b.innerHTML, /Storage unavailable/);
    submit(h, 'household', profileFields());
    submit(b, 'shop', { date: today, total: '1', currency: 'SEK' });
    assert.match(h.innerHTML, /Storage unavailable/); assert.match(b.innerHTML, /Storage unavailable/);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
  const quota = { getItem() { return null; }, setItem() { throw Error('quota'); } };
  const root = new Element(); mountBudget(root, { storage: quota, today });
  assert.ok(!root.innerHTML.includes('Storage unavailable'));
  submit(root, 'shop', { date: today, total: '1', currency: 'SEK' });
  assert.match(root.innerHTML, /Storage unavailable/);
});

test('overflow is shown without dropping shops, and hostile textarea notes stay escaped', () => {
  const html = renderBudget(defaultBudget(), [
    { date: today, total: '90071992547409.91', currency: 'SEK' },
    { date: today, total: '1', currency: 'SEK', note: '</textarea><script>alert(1)</script>' },
    null,
  ], { today });
  assert.match(html, /Combined amounts exceed/);
  assert.match(html, /Remove shop 1/); assert.match(html, /Invalid shop/);
  assert.ok(!html.includes('<script>')); assert.ok(html.includes('&lt;/textarea&gt;'));
});

test('both currency inputs accept a lowercase code, which the submit handler upper-cases', () => {
  const html = renderBudget(defaultBudget(), [], { today });
  const patterns = [...html.matchAll(/<input name="currency" pattern="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(patterns.length, 2, 'budget settings and record a shop');
  for (const p of patterns) {
    // The browser checks the whole value against the pattern (with the v flag).
    const re = new RegExp(`^(?:${p})$`, 'v');
    for (const ok of ['SEK', 'sek', 'Eur']) assert.ok(re.test(ok), `${p} accepts ${ok}`);
    for (const bad of ['SE', 'SEK1', 'S3K', 'kr ']) assert.ok(!re.test(bad), `${p} refuses ${bad}`);
  }
});

test('without a budget amount the summary says so, instead of calling every shop over budget', () => {
  const shops = [{ date: today, total: '500', currency: 'SEK' }];
  const tracker = renderBudget(defaultBudget(), shops, { today });
  assert.doesNotMatch(tracker, /Over budget/);
  assert.doesNotMatch(tracker, /Remaining|No budget set|Not enough data/, 'a tile without a value is left out');
  assert.match(tracker, /<dt>Spent<\/dt><dd>SEK\s*500\.00/);
  const set = (amount) => renderBudget({ period: 'week', amount, currency: 'SEK' }, shops, { today });
  assert.match(set('400'), /<dt>Over budget<\/dt><dd>SEK\s*100\.00/);
  assert.match(set('600'), /<dt>Remaining<\/dt><dd>SEK\s*100\.00/);
});

test('money and portion factors are text fields with a decimal keyboard; counts stay number fields', () => {
  const input = (html, name) => new RegExp(`<input name="${name.replaceAll('.', '\\.')}"[^>]*>`).exec(html)[0];
  const budget = renderBudget({ period: 'week', amount: '1250.50', currency: 'SEK' }, [], { today });
  const household = renderHousehold(defaultProfile());
  for (const tag of [input(budget, 'amount'), input(budget, 'total'), input(household, 'factor.age.toddler'), input(household, 'factor.size.light')]) {
    assert.match(tag, /type="text" inputmode="decimal"/, 'a number field drops or refuses a decimal comma, by the language of the browser');
    assert.match(tag, /required/);
  }
  assert.match(input(budget, 'amount'), /value="1250\.50"/);
  for (const tag of [input(budget, 'meals'), input(household, 'people.adult'), input(household, 'cookingDays')]) assert.match(tag, /type="number"/);
});

/** Submit with controls that remember what is said at them; returns the messages by field name. */
function submitControls(root, kind, values) {
  const said = {};
  const controls = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, {
    value: String(value), setCustomValidity(text) { said[name] = text; }, reportValidity() { said.shown = name; },
  }]));
  const elements = Object.assign(Object.values(controls), { namedItem: (name) => controls[name] });
  const target = { dataset: { rbForm: kind }, elements };
  const fire = (type, t) => { const e = new Event(type, { cancelable: true }); Object.defineProperty(e, 'target', { value: t }); root.dispatchEvent(e); };
  fire('submit', target);
  return { said, edit: (name) => fire('input', Object.assign(controls[name], { form: target })) };
}

test('budget: an amount typed with a decimal comma or spaces is stored plain; one that could be a thousand is refused at its field', () => {
  const root = new Element(), storage = memoryStorage();
  mountBudget(root, { storage, today });
  const stored = () => JSON.parse(storage.getItem(BUDGET_KEY));
  submitControls(root, 'budget', { period: 'week', amount: '1 250,50', currency: 'sek' });
  assert.equal(stored().budget.amount, '1250.50');
  assert.match(root.innerHTML, /name="amount"[^>]*value="1250\.50"/);
  submitControls(root, 'shop', { date: today, total: '12,50', currency: 'SEK', meals: '', note: '' });
  submitControls(root, 'shop', { date: today, total: '1\u202f250', currency: 'JPY', meals: '', note: '' });
  assert.deepEqual(stored().shops.map((s) => s.total), ['12.50', '1250']);

  const { said, edit } = submitControls(root, 'shop', { date: today, total: '1,250', currency: 'SEK', meals: '', note: '' });
  assert.equal(stored().shops.length, 2, 'nothing recorded');
  assert.equal(root.status.textContent, 'Total: "1,250" could be a thousand or a decimal: write it like 1250 or 12.50.');
  assert.equal(said.total, root.status.textContent);
  assert.equal(said.shown, 'total');
  edit('currency');
  assert.equal(said.total, '', 'any change in the form lets it be sent again');

  const settings = submitControls(root, 'budget', { period: 'week', amount: 'free', currency: 'SEK' });
  assert.equal(settings.said.amount, 'Amount: "free" is not an amount: write it like 1250 or 12.50.');
  const currency = submitControls(root, 'shop', { date: today, total: '5', currency: 'XXX', meals: '', note: '' });
  assert.equal(currency.said.shown, undefined, 'a problem of another field is not said at the total');
  assert.equal(root.status.textContent, 'Currency: enter a three-letter currency code, like EUR or SEK.');
});

test('household: portion factors take a decimal comma; one out of range is refused at its field', () => {
  const root = new Element(), storage = memoryStorage();
  mountHousehold(root, { storage });
  const stored = () => JSON.parse(storage.getItem(HOUSEHOLD_KEY));
  submitControls(root, 'household', { ...profileFields(), 'factor.age.toddler': '0,25', 'factor.size.hearty': ' 1.3 ' });
  assert.equal(stored().portionFactors.age.toddler, 0.25);
  assert.equal(stored().portionFactors.size.hearty, 1.3);
  for (const bad of ['12', 'much', '1,2,3', ' ']) {
    const { said } = submitControls(root, 'household', { ...profileFields(), 'factor.age.toddler': bad });
    assert.equal(said.shown, 'factor.age.toddler', bad);
    assert.equal(root.status.textContent, 'Age factor, toddlers under 2: enter a number from 0.1 to 3.');
  }
  assert.equal(stored().portionFactors.age.toddler, 0.25);
});

test('one meal is a meal, in the list of shops and in the summary', () => {
  const html = (...meals) => renderBudget(defaultBudget(), meals.map((n) => ({ date: today, total: '10', currency: 'SEK', meals: n })), { today });
  assert.match(html(1), /· 1 meal<\/span>/);
  assert.match(html(1), /\(1 meal recorded\)/);
  assert.match(html(1, 2), /· 2 meals<\/span>/);
  assert.match(html(1, 2), /\(3 meals recorded\)/);
  assert.match(renderBudget({ period: 'week', amount: '100', currency: 'SEK' }, [], { today }), /\(0 meals recorded\)/);
});

test('with no budget and no shop the summary is not drawn: no empty tiles', () => {
  const html = renderBudget(defaultBudget(), [], { today });
  assert.doesNotMatch(html, /No budget set|Not enough data|<dt>|rb-budget-totals|Spend over time/);
  assert.match(html, /<div class="rb-budget-summary"><\/div>/);
  const budgeted = renderBudget({ period: 'week', amount: '400', currency: 'SEK' }, [], { today });
  assert.match(budgeted, /<dt>Spent<\/dt><dd>SEK\s*0\.00/);
  assert.match(budgeted, /<dt>Remaining<\/dt>/);
  assert.doesNotMatch(budgeted, /Not enough data/);
});
