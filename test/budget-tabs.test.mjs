// The food budget in two open tabs, and what is typed in its forms when the page redraws around them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mount, BUDGET_KEY } from '../public/features/budget.mjs';

const today = '2026-12-10';
const shop = (total, extra = {}) => ({ date: today, total, currency: 'SEK', ...extra });

/** One store for two tabs. A write in one tab fires `storage` in the other, as a browser does. */
function twoTabs(t) {
  const data = new Map();
  const tabs = [];
  const listeners = new Set();
  const { addEventListener, removeEventListener } = globalThis;
  let mounting = null;
  globalThis.addEventListener = (type, fn) => { if (type === 'storage') listeners.add(Object.assign(fn, { tab: mounting })); };
  globalThis.removeEventListener = (type, fn) => listeners.delete(fn);
  t.after(() => Object.assign(globalThis, { addEventListener, removeEventListener }));
  const open = () => {
    const tab = {};
    const storage = {
      getItem: (k) => data.get(k) ?? null,
      setItem(k, v) {
        data.set(k, String(v));
        for (const fn of [...listeners]) if (fn.tab !== tab) fn({ key: k, newValue: String(v) });
      },
    };
    mounting = tab;
    tab.root = page();
    tab.budget = mount(tab.root, { storage, today });
    tabs.push(tab);
    return tab;
  };
  return { open, listeners, stored: () => JSON.parse(data.get(BUDGET_KEY)) };
}

/** A mount point whose form controls keep a value, a default and their form, from the markup it holds. */
function page() {
  let drawn = null;
  let controls = [];
  const read = () => {
    if (drawn === el.innerHTML) return controls;
    drawn = el.innerHTML;
    controls = [...drawn.matchAll(/<form data-rb-form="([^"]+)">([\s\S]*?)<\/form>/g)].flatMap(([, kind, inner]) =>
      [...inner.matchAll(/<(input|select|textarea)([^>]*)>([\s\S]*?)(?=<(?:input|select|textarea)|$)/g)].map(([, tag, attrs, rest]) => {
        const control = { name: /name="([^"]+)"/.exec(attrs)[1], form: { dataset: { rbForm: kind } } };
        if (tag === 'select') {
          control.options = [...rest.matchAll(/<option value="([^"]+)"( selected)?/g)].map(([, value, on]) => ({ value, defaultSelected: Boolean(on) }));
          control.value = control.options.find((o) => o.defaultSelected).value;
        } else {
          control.defaultValue = /value="([^"]*)"/.exec(attrs)?.[1] ?? '';
          control.value = control.defaultValue;
        }
        return control;
      }));
    return controls;
  };
  const el = Object.assign(new EventTarget(), {
    innerHTML: '', contains: () => true, querySelector: () => null,
    querySelectorAll: (sel) => (sel.startsWith('form input') ? read() : []),
  });
  const fire = (type, target) => {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    el.dispatchEvent(e);
  };
  return Object.assign(el, {
    control: (kind, name) => read().find((c) => c.form.dataset.rbForm === kind && c.name === name),
    type(kind, values) { for (const [name, value] of Object.entries(values)) this.control(kind, name).value = value; },
    send(kind, values = {}) {
      this.type(kind, values);
      const sent = Object.fromEntries(read().filter((c) => c.form.dataset.rbForm === kind).map((c) => [c.name, { value: c.value }]));
      fire('submit', { dataset: { rbForm: kind }, elements: { namedItem: (n) => sent[n] } });
    },
    remove: (index) => fire('click', { closest: () => ({ dataset: { rbRemove: String(index) } }) }),
  });
}

test('what is typed in one form stays when another one is sent or a shop is removed', (t) => {
  const { open, stored } = twoTabs(t);
  const { root } = open();
  root.send('shop', { total: '10' });
  assert.equal(root.control('shop', 'total').value, '', 'the form that was sent is empty again');
  root.type('shop', { total: '99', note: 'half typed' });
  root.type('shops-csv', { csv: 'date,total' });
  root.remove(0);
  root.send('budget', { period: 'month', amount: '500', currency: 'EUR' });
  assert.deepEqual(stored(), { budget: { period: 'month', amount: '500', currency: 'EUR' }, shops: [] });
  assert.equal(root.control('shop', 'total').value, '99');
  assert.equal(root.control('shop', 'note').value, 'half typed');
  assert.equal(root.control('shops-csv', 'csv').value, 'date,total');
  assert.equal(root.control('shop', 'currency').value, 'EUR', 'a field nobody typed in follows the new settings');
  assert.equal(root.control('budget', 'period').value, 'month');
});

test('a shop added in another tab is not lost when this tab saves next', (t) => {
  const { open, listeners, stored } = twoTabs(t);
  const a = open();
  const b = open();
  a.root.type('shop', { note: 'half typed' });
  b.root.send('budget', { amount: '500', period: 'month' });
  b.root.send('shop', { total: '250' });
  b.root.send('shop', { total: '30' });
  assert.match(a.root.innerHTML, /SEK\s*250\.00/, 'the open tab shows it');
  assert.equal(a.root.control('shop', 'note').value, 'half typed');
  assert.equal(a.root.control('budget', 'period').value, 'month');

  a.root.send('shop', { total: '12.50' });
  b.root.remove(1);
  assert.deepEqual(stored(), {
    budget: { period: 'month', amount: '500', currency: 'SEK' },
    shops: [shop('250'), shop('12.50', { note: 'half typed' })],
  });
  assert.match(a.root.innerHTML, /SEK\s*12\.50/);

  // Another key, or a value that is not a budget, changes nothing here.
  const before = a.root.innerHTML;
  for (const fn of listeners) fn({ key: 'rb:week-plan', newValue: '{}' });
  assert.equal(a.root.innerHTML, before);
  a.budget.destroy();
  b.budget.destroy();
  assert.equal(listeners.size, 0);
});
