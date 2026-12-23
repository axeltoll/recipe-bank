// A redraw must not lose what the reader is typing: keepFocusedField in public/features/shared.mjs, used by the
// shopping list for its "feeds N" fields and its pantry field. Stand-ins for the DOM; only plain values are compared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepFocusedField } from '../public/features/shared.mjs';
import * as ui from '../public/features/shopping-list.mjs';
import { defaultProfile } from '../lib/household.mjs';

globalThis.document = new EventTarget();
globalThis.window = new EventTarget();

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), json: (k) => JSON.parse(m.get(k) ?? 'null') };
};
const unesc = (s) => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/**
 * A mount point that turns the markup it holds into stand-in nodes, one per tag and the same objects until the next
 * redraw. Nodes keep a value, a selection and focus (the stand-in document's activeElement); a node inside a
 * <details> finds it with closest('details').
 */
function page() {
  const doc = { activeElement: null };
  let drawn = null;
  let nodes = [];
  const parse = () => {
    if (drawn === el.innerHTML) return nodes;
    drawn = el.innerHTML;
    let details = null;
    nodes = [];
    for (const m of drawn.matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
      const [, closing, tag, attrs] = m;
      if (tag === 'details') {
        details = closing ? null : { tag, open: /\sopen(?=[\s>]|$)/.test(attrs) };
        continue;
      }
      if (closing) continue;
      const dataset = {};
      for (const [, k, v] of attrs.matchAll(/\sdata-([a-z-]+)(?:="([^"]*)")?/g)) dataset[camel(k)] = unesc(v ?? '');
      const inside = details;
      const node = {
        tag, attrs, dataset,
        value: unesc(/\svalue="([^"]*)"/.exec(attrs)?.[1] ?? ''),
        defaultValue: unesc(/\svalue="([^"]*)"/.exec(attrs)?.[1] ?? ''),
        selectionStart: null, selectionEnd: null, selectionDirection: 'none',
        focus() { doc.activeElement = node; },
        setSelectionRange(start, end, direction = 'none') { Object.assign(node, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); },
        closest: (sel) => (sel === 'details' ? inside : null),
      };
      nodes.push(node);
    }
    return nodes;
  };
  const find = (sel) => {
    const attr = /^\[data-([a-z-]+)\]$/.exec(sel)?.[1];
    return attr ? parse().filter((n) => Object.hasOwn(n.dataset, camel(attr))) : [];
  };
  const el = Object.assign(new EventTarget(), {
    innerHTML: '', ownerDocument: doc,
    contains: (n) => parse().includes(n),
    querySelector: (sel) => find(sel)[0] ?? null,
    querySelectorAll: (sel) => find(sel),
  });
  const field = (keep) => find('[data-keep]').find((n) => n.dataset.keep === keep);
  /** Focus the field, type `text` into it and leave the caret at `caret`. */
  const typeInto = (keep, text, caret = text.length) => {
    const f = field(keep);
    assert.ok(f, `a field with data-keep="${keep}"`);
    f.focus();
    f.value = text;
    f.setSelectionRange(caret, caret);
    return f;
  };
  const submit = (target) => {
    const e = new Event('submit', { cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    el.dispatchEvent(e);
  };
  return { el, doc, field, typeInto, submit };
}

const storageEvent = (key) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const nuggets = { id: 'nuggets', title: 'Nuggets', serves: 'about 12 nuggets', components: [{ name: 'Main', steps: [], ingredients: [ing('Chicken', 'chicken', '680g')] }] };
const soup = { id: 'soup', title: 'Soup', serves: null, components: [{ name: 'Main', steps: [], ingredients: [ing('Stock', 'stock', '2 cups')] }] };
const recipes = [nuggets, soup];
const plan = (...ids) => ({ items: ids.map((id) => ({ recipe: id, day: null })) });
const adults = { ...defaultProfile(), people: { ...defaultProfile().people, adult: 2 } };
const mountList = (p, storage) => ui.mount(p.el, { recipes, plan: plan('nuggets', 'soup'), storage, css: false, household: true, profile: adults });

// ---------- the helper ----------

test('keepFocusedField: the focused field gets back its text, selection and focus after a redraw', () => {
  const doc = { activeElement: null };
  const make = (keep, value) => {
    const f = { dataset: { keep }, value, defaultValue: value, selectionStart: null, selectionEnd: null, selectionDirection: 'none', closest: () => null };
    f.focus = () => { doc.activeElement = f; };
    f.setSelectionRange = (s, e, d) => Object.assign(f, { selectionStart: s, selectionEnd: e, selectionDirection: d });
    return f;
  };
  let fields = [make('a', ''), make('b', '')];
  const element = { ownerDocument: doc, contains: (n) => fields.includes(n), querySelectorAll: () => fields };
  fields[1].focus();
  Object.assign(fields[1], { value: 'typed', selectionStart: 2, selectionEnd: 4, selectionDirection: 'backward' });
  keepFocusedField(element, () => { fields = [make('a', ''), make('b', 'stored')]; });
  assert.ok(doc.activeElement === fields[1], 'focus is on the new field b');
  assert.deepEqual([fields[1].value, fields[1].selectionStart, fields[1].selectionEnd, fields[1].selectionDirection], ['typed', 2, 4, 'backward'],
    'what was typed wins over the value the redraw brought');
  assert.equal(fields[0].value, '');

  // `sent`: the field whose form was just submitted takes what the redraw gives, and focus is left to the caller.
  const before = fields[1];
  before.value = 'sent text';
  keepFocusedField(element, () => { fields = [make('a', ''), make('b', 'saved')]; }, 'b');
  assert.equal(fields[1].value, 'saved');
  assert.ok(doc.activeElement === before, 'focus was not moved');

  // Nothing focused, focus outside the element, or a focused control without data-keep: nothing to keep.
  doc.activeElement = { dataset: {}, value: 'x' };
  let drew = 0;
  keepFocusedField(element, () => { drew++; fields = [make('a', 'A')]; });
  assert.equal(drew, 1, 'the redraw always happens');
  assert.equal(fields[0].value, 'A');
  doc.activeElement = null;
  keepFocusedField(element, () => { fields = [make('a', 'A')]; });
  // A field that is gone after the redraw: nothing to put back, and no error.
  fields[0].focus();
  fields[0].value = 'typed';
  keepFocusedField(element, () => { fields = []; });
  // No document or no contains() (a bare stand-in): just the redraw.
  keepFocusedField({ querySelectorAll: () => [] }, () => { drew++; });
  assert.equal(drew, 2);
});

test('keepFocusedField opens the closed <details> the field is in', () => {
  const doc = { activeElement: null };
  const section = { open: true };
  const make = (value) => {
    const f = { dataset: { keep: 'pantry' }, value, defaultValue: value, closest: (sel) => (sel === 'details' ? section : null) };
    f.focus = () => { doc.activeElement = f; };
    f.setSelectionRange = () => {};
    return f;
  };
  let field = make('');
  const element = { ownerDocument: doc, contains: (n) => n === field, querySelectorAll: () => [field] };
  field.focus();
  field.value = 'olive';
  keepFocusedField(element, () => { section.open = false; field = make(''); });
  assert.equal(section.open, true);
  assert.equal(field.value, 'olive');
});

// ---------- the shopping list ----------

test('a number saved in another tab does not replace what is being typed in the feeds-N field', () => {
  const storage = memory();
  const p = page();
  const shop = mountList(p, storage);
  const old = p.typeInto('serves-nuggets', '5', 1);
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":8}');
  storageEvent(ui.ESTIMATES_KEY);
  assert.equal(shop.getPurchase().recipes[0].servesCount, 8, 'the list follows what is stored');
  const now = p.field('serves-nuggets');
  assert.ok(now !== old, 'the list was drawn again');
  assert.equal(now.value, '5', 'the reader\'s text stays');
  assert.equal(now.selectionStart, 1);
  assert.ok(p.doc.activeElement === now, 'focus is back in the field');

  // A redraw from this tab (the plan or household changing) keeps it too; another field is left alone.
  shop.update({});
  assert.equal(p.field('serves-nuggets').value, '5');
  assert.equal(p.field('serves-soup').value, '');
  assert.ok(p.doc.activeElement === p.field('serves-nuggets'));

  // The recipe leaves the plan: its field goes, and nothing breaks.
  p.typeInto('serves-soup', '3');
  shop.update({ plan: plan('nuggets') });
  assert.equal(p.field('serves-soup'), undefined);
  shop.destroy();
});

test('Save shows the saved number in its field and moves focus to Save; an Add empties the pantry field', () => {
  const storage = memory();
  const p = page();
  const shop = mountList(p, storage);
  p.typeInto('serves-nuggets', '2,5');
  const form = { dataset: { servesForm: 'nuggets' }, elements: { namedItem: (n) => (n === 'serves' ? { value: '2,5' } : null) } };
  p.submit({ closest: (sel) => (sel === '[data-serves-form]' ? form : null) });
  assert.equal(p.field('serves-nuggets').value, '2.5', 'the sent field shows the number as saved');
  assert.equal(p.doc.activeElement?.dataset?.servesSave, 'nuggets');

  // Pantry: what is typed survives another tab's change, and is emptied once it is added.
  p.typeInto('pantry', 'olive');
  storage.setItem(ui.PANTRY_KEY, '["salt"]');
  storageEvent(ui.PANTRY_KEY);
  assert.deepEqual(shop.getPantry(), ['salt']);
  const pantryField = p.field('pantry');
  assert.equal(pantryField.value, 'olive');
  assert.equal(pantryField.closest('details').open, true, 'its closed section opened again');
  assert.ok(p.doc.activeElement === pantryField);

  pantryField.value = 'olive oil';
  const pantryForm = { elements: { pantry: { value: 'olive oil' } } };
  p.submit({ closest: (sel) => (sel === '[data-pantry-form]' ? pantryForm : null) });
  assert.deepEqual(shop.getPantry(), ['salt', 'olive oil']);
  assert.equal(p.field('pantry').value, '', 'added: the field is empty for the next one');
  shop.destroy();
});

test('Forget and its Undo show what is stored, also when a tap leaves the focus in the field (Safari)', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4}');
  const p = page();
  const offers = [];
  const shop = ui.mount(p.el, { recipes, plan: plan('nuggets', 'soup'), storage, css: false, household: true, profile: adults, undoToast: (label, { undo }) => offers.push(undo) });
  p.typeInto('serves-nuggets', '9'); // typed, not saved; the tap on Forget does not take the focus away
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: (sel) => (sel === '[data-serves-forget]' ? { dataset: { servesForget: 'nuggets' } } : null) } });
  p.el.dispatchEvent(click);
  assert.deepEqual(JSON.parse(storage.getItem(ui.ESTIMATES_KEY)), {});
  assert.equal(p.field('serves-nuggets').value, '', 'the forgotten field is empty');
  assert.equal(p.doc.activeElement?.dataset?.servesSave, 'nuggets');
  p.typeInto('serves-nuggets', '9');
  offers.at(-1)();
  assert.equal(p.field('serves-nuggets').value, '4', 'Undo shows the number that is back');
  shop.destroy();
});

test('the fields carry the stable data-keep attribute the helper looks for', () => {
  const p = page();
  const shop = mountList(p, memory());
  assert.match(p.el.innerHTML, /<input id="rbf-serves-nuggets"[^>]*\sdata-keep="serves-nuggets"/);
  assert.match(p.el.innerHTML, /<input name="pantry"[^>]*\sdata-keep="pantry"/);
  shop.destroy();
});

test('a field the reader did not change takes the newer stored value; only focus and the caret are kept', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4}');
  const p = page();
  const shop = mountList(p, storage);
  const f = p.field('serves-nuggets');
  assert.equal(f.value, '4');
  f.focus();
  f.setSelectionRange(1, 1);
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":8}');
  storageEvent(ui.ESTIMATES_KEY);
  const now = p.field('serves-nuggets');
  assert.equal(now.value, '8', 'not the stale 4: Enter would write it over the 8');
  assert.ok(p.doc.activeElement === now, 'focus stays in the field');
  assert.equal(now.selectionStart, 1);
  shop.destroy();

  // The helper alone: value equal to defaultValue is not put back.
  const doc = { activeElement: null };
  const make = (value) => {
    const n = { dataset: { keep: 'k' }, value, defaultValue: value, closest: () => null, setSelectionRange() {} };
    n.focus = () => { doc.activeElement = n; };
    return n;
  };
  let fields = [make('old')];
  const element = { ownerDocument: doc, contains: (n) => fields.includes(n), querySelectorAll: () => fields };
  fields[0].focus();
  keepFocusedField(element, () => { fields = [make('new')]; });
  assert.equal(fields[0].value, 'new');
  assert.ok(doc.activeElement === fields[0]);
});
