// "This recipe feeds N" in the shopping list: the form under Meals in the purchase option of
// public/features/shopping-list.mjs. The logic is in lib/purchase.mjs (test/estimates.test.mjs); this file checks the
// markup, storage, Undo, focus and what is said. No DOM: mount() runs against EventTarget stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as ui from '../public/features/shopping-list.mjs';
import { purchaseList } from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const ROOT = resolve(import.meta.dirname, '..');
globalThis.document = new EventTarget();
globalThis.window = new EventTarget();

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), json: (k) => JSON.parse(m.get(k) ?? 'null'), m };
};
const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };

const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const nuggets = {
  id: 'nuggets', title: 'Nuggets', serves: 'about 12 nuggets',
  components: [{ name: 'Main', steps: [], ingredients: [
    ing('Chicken breast', 'chicken', '680g'), ing('Eggs', 'egg', '2'), ing('Flour', 'flour', '100g'), ing('Panko', 'panko', '1 cup'),
  ] }],
};
const pasta = { id: 'pasta', title: 'Pasta', serves: '4', components: [{ name: 'Main', steps: [], ingredients: [ing('Pasta', 'pasta', '500g')] }] };
const soup = {
  id: 'soup', title: 'Soup', serves: null,
  components: [{ name: 'Main', steps: [], ingredients: [ing('Stock', 'stock', '2 cups'), ing('Onion', 'onion', null), ing('Garlic', 'garlic', null)] }],
};
const evil = {
  id: 'evil', title: '<img src=x onerror=alert(1)>', serves: '7 burritos <b>big</b> "x"',
  components: [{ name: 'Main', steps: [], ingredients: [ing('Beef', 'beef', '700g')] }],
};
const recipes = [nuggets, pasta, soup, evil];
const adults = (n) => ({ ...defaultProfile(), people: { ...defaultProfile().people, adult: n } });
const plan = (...ids) => ({ items: ids.map((id) => ({ recipe: id, day: null })) });
const item = (p, key) => p.groups.flatMap((g) => g.items).find((it) => it.key === key);

const unesc = (s) => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** A mount point that finds elements by a data attribute in the markup it holds, and records what gets focus. */
function page() {
  const focused = [];
  const said = { textContent: '' };
  const find = (sel) => {
    if (sel === '.rb-feature-status') return [said];
    const attr = /^\[data-([a-z-]+)\]$/.exec(sel)?.[1];
    if (!attr) return [];
    return [...el.innerHTML.matchAll(/<(\w+)([^>]*)>/g)]
      .filter(([, , attrs]) => new RegExp(`\\sdata-${attr}(?=[\\s=]|$)`).test(attrs))
      .map(([, tag, attrs]) => {
        const dataset = {};
        for (const [, k, v] of attrs.matchAll(/data-([a-z-]+)(?:="([^"]*)")?/g)) dataset[camel(k)] = unesc(v ?? '');
        const name = `${tag} ${Object.entries(dataset).map(([k, v]) => `${k}=${v}`).join(' ')}`;
        return { tag, dataset, focus: () => focused.push(name) };
      });
  };
  const el = Object.assign(new EventTarget(), {
    innerHTML: '', contains: () => true,
    querySelector: (sel) => find(sel)[0] ?? null,
    querySelectorAll: (sel) => find(sel),
  });
  const fire = (type, target) => {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    el.dispatchEvent(e);
    return e;
  };
  return {
    el, focused, said,
    /** Type `value` into the recipe's field and press Enter (or Save). */
    type(id, value) {
      const form = { dataset: { servesForm: id }, elements: { namedItem: (n) => (n === 'serves' ? { value } : null) } };
      return fire('submit', { closest: (sel) => (sel === '[data-serves-form]' ? form : null) });
    },
    forget(id) {
      const button = find('[data-serves-forget]').find((b) => b.dataset.servesForget === id);
      assert.ok(button, `a Forget button for ${id}`);
      fire('click', { closest: (sel) => (sel === '[data-serves-forget]' ? button : null) });
    },
  };
}

function toasts() {
  const offers = [];
  return { offers, undoToast: (label, actions) => offers.push({ label, ...actions }), labels: () => offers.map((o) => o.label) };
}

const options = (storage, extra = {}) => ({ recipes, plan: plan('nuggets', 'pasta', 'soup'), storage, css: false, household: true, profile: adults(2), ...extra });

// ---------- markup ----------

test('the question is under Meals, only for planned recipes without a plain serving count', () => {
  const p = purchaseList(plan('nuggets', 'pasta', 'soup'), recipes, adults(2));
  const html = ui.renderPurchaseList(p, new Set(), { servesForm: { recipes } });
  const meals = html.indexOf('Meals: ');
  const form = html.indexOf('class="rbf-serves"');
  assert.ok(meals > 0 && form > meals, 'the section comes after the Meals line');
  assert.ok(form < html.indexOf('class="rbf-aisle"'), 'and before the list');
  assert.match(html, /data-serves-form="nuggets"/);
  assert.match(html, /data-serves-form="soup"/);
  assert.doesNotMatch(html, /data-serves-form="pasta"/, 'the creator says 4');
  assert.match(html, /<label for="rbf-serves-nuggets"><span class="rbf-serves-title">Nuggets<\/span> <span>How many adult portions does this make\?<\/span><\/label>/);
  assert.match(html, /<p class="rbf-muted" id="rbf-serves-nuggets-said">The recipe says: about 12 nuggets<\/p>/);
  assert.match(html, /id="rbf-serves-soup-said">The recipe doesn’t say how many it makes\.<\/p>/);
  // The field: a text field with the decimal keyboard (it takes a comma), a 44 px target, described by what the recipe says.
  const field = /<input id="rbf-serves-nuggets"[^>]*>/.exec(html)?.[0];
  assert.ok(field, 'the field has the id the label points at');
  for (const attr of ['name="serves"', 'type="text"', 'inputmode="decimal"', 'autocomplete="off"', 'value=""', 'data-serves-input="nuggets"', 'aria-describedby="rbf-serves-nuggets-said"']) {
    assert.ok(field.includes(attr), attr);
  }
  assert.doesNotMatch(field, /aria-invalid/);
  assert.match(html, /<button type="submit" class="rbf-btn" data-serves-save="nuggets" aria-label="Save your number for Nuggets">Save<\/button>/);
  assert.doesNotMatch(html, /data-serves-forget/, 'nothing to forget yet');
  // Few amounts scale in the soup: it says so, and the field is described by it too.
  assert.match(html, /<p class="rbf-muted" id="rbf-serves-soup-little">Most amounts are not given, so this changes little\.<\/p>/);
  assert.match(html, /aria-describedby="rbf-serves-soup-said rbf-serves-soup-little"/);
  assert.doesNotMatch(html, /rbf-serves-nuggets-little/);
  // Without the option (other callers, the tests of the list itself) there is no form.
  assert.doesNotMatch(ui.renderPurchaseList(p), /rbf-serves/);
});

test('a recipe with your number: Meals says "feeds 7, your number", the field holds it, and Forget is there', () => {
  const p = purchaseList(plan('nuggets', 'pasta'), recipes, adults(2), { servesOverride: { nuggets: 7, pasta: 9 } });
  const html = ui.renderPurchaseList(p, new Set(), { servesForm: { recipes } });
  assert.match(html, /Meals: <a href="#\/r\/nuggets">Nuggets<\/a> <span class="rbf-feeds">\(feeds 7, your number\)<\/span>, <a href="#\/r\/pasta">Pasta<\/a><\/p>/);
  assert.match(html, /<input id="rbf-serves-nuggets"[^>]*value="7"/);
  assert.match(html, /<button type="button" class="rbf-btn rbf-btn-quiet" data-serves-forget="nuggets" aria-label="Forget your number for Nuggets">Forget<\/button>/);
  assert.doesNotMatch(html, /Not scaled:/, 'the nuggets are scaled now');
  assert.doesNotMatch(html, /feeds 9/, 'the creator\'s 4 wins for the pasta');
});

test('every string from a recipe is escaped in the form', () => {
  const p = purchaseList(plan('evil'), recipes, adults(2), { servesOverride: { evil: 2 } });
  const html = ui.renderPurchaseList(p, new Set(), { servesForm: { recipes, error: { id: 'evil', typed: '"><script>x</script>' } } });
  assert.doesNotMatch(html, /<img|<b>big|<script/);
  assert.match(html, /<span class="rbf-serves-title">&lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
  assert.match(html, /The recipe says: 7 burritos &lt;b&gt;big&lt;\/b&gt; &quot;x&quot;/);
  assert.match(html, /aria-label="Save your number for &lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(html, /value="&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/, 'what was typed comes back escaped');
});

// ---------- the form at work ----------

test('typing a number scales the list, is stored, said, and copied as "your number"; a comma works', () => {
  const storage = memory();
  const p = page();
  const heard = [];
  const shop = ui.mount(p.el, options(storage, { announce: (text) => heard.push(text) }));
  assert.equal(item(shop.getPurchase(), 'chicken').amount, '680g', 'not scaled before');
  assert.equal(p.type('nuggets', '4').defaultPrevented, true, 'the form is not sent anywhere');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 4 });
  assert.equal(item(shop.getPurchase(), 'chicken').amount, '340 g', 'the list follows the number');
  assert.match(p.el.innerHTML, /<span class="rbf-feeds">\(feeds 4, your number\)<\/span>/);
  assert.match(shop.getText(), /^Meals: Nuggets \(feeds 4, your number\); Pasta; Soup$/m);
  assert.deepEqual(heard, ['Nuggets: feeds 4, your number. The list is updated.']);
  assert.equal(p.focused.at(-1), 'button servesSave=nuggets', 'focus stays on the form, on its Save button');

  p.type('nuggets', '2,5');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 2.5 });
  assert.equal(heard.at(-1), 'Nuggets: feeds 2.5, your number. The list is updated.');
  assert.deepEqual(shop.getEstimates(), { nuggets: 2.5 });
  shop.destroy();
});

test('a number that is not valid shows an error at the field, and the last good number stays', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4}');
  const p = page();
  const heard = [];
  const shop = ui.mount(p.el, options(storage, { announce: (text) => heard.push(text) }));
  for (const typed of ['0', '101', 'lots', '-2', '4 people']) {
    p.type('nuggets', typed);
    assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 4 }, typed);
    assert.equal(shop.getPurchase().recipes[0].servesCount, 4, typed);
    const field = /<input id="rbf-serves-nuggets"[^>]*>/.exec(p.el.innerHTML)[0];
    assert.match(field, /aria-invalid="true"/, typed);
    assert.match(field, /aria-describedby="rbf-serves-nuggets-said rbf-serves-nuggets-error"/);
    assert.ok(field.includes(`value="${typed}"`), 'what was typed stays in the field to be fixed');
    assert.match(p.el.innerHTML, /<p class="rbf-serves-error" id="rbf-serves-nuggets-error" role="alert">Type a number above 0 and at most 100, such as 4 or 2\.5\.<\/p>/);
    assert.equal(p.focused.at(-1), 'input servesInput=nuggets keep=serves-nuggets', 'focus goes back to the field');
  }
  assert.deepEqual(heard, [], 'the error is at the field, not in the status line');
  assert.match(p.el.innerHTML, /\(feeds 4, your number\)/);
  // Another tab changes something: the reader is still reading the error, so it stays, but it is not said again.
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4,"soup":3}');
  window.dispatchEvent(Object.assign(new Event('storage'), { key: ui.ESTIMATES_KEY }));
  assert.match(p.el.innerHTML, /\(feeds 3, your number\)/, 'the list was drawn again');
  assert.match(p.el.innerHTML, /<input id="rbf-serves-nuggets"[^>]*value="4 people"[^>]*aria-invalid="true"/);
  assert.match(p.el.innerHTML, /<p class="rbf-serves-error" id="rbf-serves-nuggets-error">Type a number/, 'no second alert');
  p.type('nuggets', '5');
  assert.doesNotMatch(p.el.innerHTML, /rbf-serves-error|aria-invalid/, 'the error goes when the number is saved');
  p.type('nuggets', 'lots');
  shop.update({ plan: plan('pasta') });
  shop.update({ plan: plan('nuggets') });
  assert.doesNotMatch(p.el.innerHTML, /rbf-serves-error|aria-invalid/, 'or when its recipe leaves the plan');
  shop.destroy();
});

test('the error at the field goes with a switch to the creator\'s amounts, a number set from outside, and a recipe that says what it serves', () => {
  const storage = memory();
  const p = page();
  const shop = ui.mount(p.el, options(storage));
  const error = /rbf-serves-error|aria-invalid|value="lots"/;
  p.type('nuggets', 'lots');
  assert.match(p.el.innerHTML, error);
  shop.update({ household: false });
  shop.update({ household: true });
  assert.doesNotMatch(p.el.innerHTML, error, 'the creator\'s amounts and back');

  p.type('nuggets', 'lots');
  shop.setServesEstimate('soup', 3);
  assert.match(p.el.innerHTML, error, 'another recipe\'s number leaves it');
  shop.setServesEstimate('nuggets', 4);
  assert.doesNotMatch(p.el.innerHTML, error, 'its own number');
  assert.match(p.el.innerHTML, /\(feeds 4, your number\)/);

  p.type('nuggets', 'lots');
  shop.update({ recipes: recipes.map((r) => (r === nuggets ? { ...r, serves: '4' } : r)) });
  assert.doesNotMatch(p.el.innerHTML, error, 'the recipe says it now');
  shop.update({ recipes });
  assert.doesNotMatch(p.el.innerHTML, error, 'and it does not come back');
  shop.destroy();
});

test('Forget and an emptied field remove the number, with Undo, also after leaving the page', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4,"soup":3}');
  const { offers, undoToast, labels } = toasts();
  const p = page();
  const shop = ui.mount(p.el, options(storage, { undoToast }));

  p.forget('nuggets');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { soup: 3 });
  assert.equal(shop.getPurchase().recipes[0].estimate, false);
  assert.match(p.el.innerHTML, /Not scaled: Nuggets/);
  assert.equal(p.focused.at(-1), 'button servesSave=nuggets', 'Forget has gone: focus on Save');
  assert.deepEqual(labels(), ['Your number removed: Nuggets']);
  offers[0].undo();
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { soup: 3, nuggets: 4 });
  assert.match(p.el.innerHTML, /\(feeds 4, your number\)/);
  assert.equal(p.focused.at(-1), 'button servesForget=nuggets', 'after Undo, focus on what is back');

  // An emptied field is Forget too.
  p.type('soup', '  ');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 4 });
  assert.deepEqual(labels(), ['Your number removed: Nuggets', 'Your number removed: Soup']);

  // A number typed since the removal stays.
  p.type('soup', '6');
  offers[1].undo();
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 4, soup: 6 });

  // After leaving the page: storage changes, and the list mounted again shows it.
  p.forget('nuggets');
  shop.destroy();
  const changes = [];
  const hear = (e) => changes.push(e.detail.estimates);
  document.addEventListener(ui.ESTIMATES_EVENT, hear);
  offers[2].undo();
  document.removeEventListener(ui.ESTIMATES_EVENT, hear);
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { soup: 6, nuggets: 4 });
  assert.deepEqual(changes, [{ soup: 6, nuggets: 4 }]);
  assert.equal(p.el.innerHTML, '');

  // Back on the page before the Undo.
  const again = page();
  const first = ui.mount(again.el, options(storage, { undoToast }));
  again.forget('soup');
  first.destroy();
  const back = ui.mount(again.el, options(storage, { undoToast }));
  offers[3].undo();
  assert.match(again.el.innerHTML, /data-serves-forget="soup"/);
  assert.deepEqual(back.getEstimates(), { nuggets: 4, soup: 6 });

  // An empty field with no number to forget offers nothing.
  back.update({ plan: plan('nuggets', 'soup') });
  again.forget('soup');
  again.type('soup', '');
  assert.equal(offers.length, 5);
  assert.equal(again.focused.at(-1), 'input servesInput=soup keep=serves-soup', 'nothing to forget: focus on the field, not lost');
  // Forget pressed after another tab removed the number (no storage event yet): same.
  again.type('soup', '3');
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4}');
  again.forget('soup');
  assert.equal(offers.length, 5);
  assert.equal(again.focused.at(-1), 'input servesInput=soup keep=serves-soup');
  back.destroy();
});

test('without undoToast, a removal is said instead', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":4}');
  const p = page();
  const heard = [];
  const shop = ui.mount(p.el, options(storage, { announce: (text) => heard.push(text) }));
  p.forget('nuggets');
  assert.deepEqual(heard, ['Your number removed: Nuggets.']);
  shop.destroy();
});

// ---------- storage ----------

test('junk in storage is dropped when it is read; a stored number for a recipe with servings is kept, not used', () => {
  const storage = memory();
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":"lots","soup":0,"pasta":8,"bad id":3,"__proto__":2}');
  assert.deepEqual(ui.readEstimates({ storage }), { pasta: 8 });
  for (const raw of ['{ not json', '7', '"x"', '[1,2]', 'null']) {
    storage.setItem(ui.ESTIMATES_KEY, raw);
    assert.deepEqual(ui.readEstimates({ storage }), {}, raw);
  }
  assert.deepEqual(ui.readEstimates({ storage: blocked }), {});
  assert.equal(ui.writeEstimates({ nuggets: 3 }, { storage: blocked }), false);
  assert.equal(ui.writeEstimates({ nuggets: 3, 'bad id': 2 }, { storage }), true);
  assert.equal(storage.getItem(ui.ESTIMATES_KEY), '{"nuggets":3}');

  storage.setItem(ui.ESTIMATES_KEY, '{"pasta":8,"nuggets":"x"}');
  const p = page();
  const shop = ui.mount(p.el, options(storage));
  assert.equal(shop.getPurchase().recipes.find((r) => r.id === 'pasta').servesCount, 4, 'the creator\'s number wins');
  assert.doesNotMatch(p.el.innerHTML, /feeds 8|data-serves-form="pasta"/);
  p.type('nuggets', '5');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { pasta: 8, nuggets: 5 }, 'the pasta\'s number is kept, not deleted');
  shop.destroy();
});

test('blocked storage: the number works for this visit, and the list says so once', () => {
  const p = page();
  const shop = ui.mount(p.el, options(blocked));
  p.type('nuggets', '4');
  assert.equal(shop.getPurchase().recipes[0].servesCount, 4, 'kept for the visit');
  assert.equal(p.said.textContent, ui.VISIT_NOTICE);
  assert.match(ui.VISIT_NOTICE, /your numbers/);
  p.type('soup', '2');
  assert.deepEqual(shop.getEstimates(), { nuggets: 4, soup: 2 }, 'the first number is not lost with the second');
  assert.ok(p.el.innerHTML.includes(ui.VISIT_NOTICE), 'the notice stays after the redraw');
  shop.destroy();

  // persist: false keeps it in memory and says nothing.
  const storage = memory();
  const q = page();
  const memoryOnly = ui.mount(q.el, options(storage, { persist: false }));
  q.type('nuggets', '4');
  assert.equal(memoryOnly.getPurchase().recipes[0].servesCount, 4);
  assert.equal(storage.getItem(ui.ESTIMATES_KEY), null);
  assert.equal(q.said.textContent, '');
  memoryOnly.destroy();
});

test('a number saved in another tab redraws the list; the plain list reads no numbers', () => {
  const storage = memory();
  const p = page();
  const shop = ui.mount(p.el, options(storage));
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":2}');
  window.dispatchEvent(Object.assign(new Event('storage'), { key: ui.ESTIMATES_KEY }));
  assert.equal(shop.getPurchase().recipes[0].servesCount, 2);
  assert.match(p.el.innerHTML, /\(feeds 2, your number\)/);

  // The creator's amounts: no form, and switching back on reads what was saved meanwhile.
  shop.update({ household: false });
  assert.doesNotMatch(p.el.innerHTML, /rbf-serves|your number/);
  storage.setItem(ui.ESTIMATES_KEY, '{"nuggets":8}');
  shop.update({ household: true });
  assert.equal(shop.getPurchase().recipes[0].servesCount, 8);
  shop.destroy();

  const reads = [];
  const watched = { getItem: (k) => { reads.push(k); return storage.getItem(k); }, setItem: storage.setItem };
  const plain = ui.mount(page().el, { recipes, plan: plan('nuggets'), storage: watched, css: false });
  assert.ok(!reads.includes(ui.ESTIMATES_KEY), reads.join());
  plain.destroy();
});

test('ticks stay when a number changes', () => {
  const storage = memory();
  const p = page();
  const shop = ui.mount(p.el, options(storage));
  const box = { dataset: { key: 'chicken' }, checked: true, closest: () => null };
  const e = new Event('change');
  Object.defineProperty(e, 'target', { value: { closest: (sel) => (sel === 'input[data-key]' ? box : null) } });
  p.el.dispatchEvent(e);
  p.type('nuggets', '3');
  assert.match(p.el.innerHTML, /<input type="checkbox" data-key="chicken" checked>/);
  shop.destroy();
});

// ---------- the dashboard and the docs ----------

test('the Plan page hands the module its announcer, not app.js; the docs name the key, the event and the form', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /\bannounce\b/, 'a feature does not extend app.js');
  const plan = await readFile(join(ROOT, 'public', 'features', 'plan-feature.js'), 'utf8');
  assert.match(plan, /mountShop\([^\n]*announce: /);
  const integration = await readFile(join(ROOT, 'public', 'features', 'INTEGRATION.md'), 'utf8');
  for (const token of ['rb:serves-estimates', 'rb:serves-estimates-change', 'announce']) assert.ok(integration.includes(token), token);
  const purchase = await readFile(join(ROOT, 'public', 'features', 'PURCHASE.md'), 'utf8');
  assert.doesNotMatch(purchase, /comes later/);
  assert.match(purchase, /How many adult portions does this make\?/);
  const css = await readFile(join(ROOT, 'public', 'features', 'shopping-list.css'), 'utf8');
  assert.match(css, /\.rbf-serves-row input \{[^}]*min-height:\s*var\(--_tap\)/, '44 px field');
  assert.match(css, /\.rbf-serves-row input \{[^}]*font-size:\s*max\(1em, 16px\)/, 'no zoom on a phone');
  assert.match(css, /\.rbf-serves-error \{[^}]*background:\s*var\(--_danger-soft\)/);
  assert.match(css, /@media print \{[^}]*\.rbf-purchase \.rbf-serves[,\s{]/, 'the form is not printed');
});

// ---------- review fixes ----------

test('every amount scaled with your number says so; the note says what really happens', () => {
  const p = purchaseList(plan('nuggets', 'pasta'), recipes, adults(2), { servesOverride: { nuggets: 4 } });
  const html = ui.renderPurchaseList(p, new Set(), { servesForm: { recipes } });
  // One item's markup: the chunk between two item starts that holds its checkbox.
  const itemHtml = (key) => html.split('<li class="rbf-item').find((chunk) => chunk.includes(`data-key="${key}"`)) ?? '';
  const chicken = itemHtml('chicken');
  assert.match(chicken, /<span class="rbf-amt rbf-buy"><span aria-hidden="true">340 g<\/span><span class="rbf-said">340 grams<\/span><\/span>\s*<span class="rbf-basis">spoken<\/span>\s*<span class="rbf-yours">uses your number<\/span>/, 'a quiet mark on the item');
  assert.match(chicken, />680g → 340g<\/span><span class="rbf-said">680 grams → 340 grams<\/span><\/span>\s*<span class="rbf-yours">\(your number\)<\/span>/, 'and on the source line');
  assert.doesNotMatch(chicken, /rbf-check/, 'it is not a check');
  const pastaItem = itemHtml('pasta');
  assert.doesNotMatch(pastaItem, /your number/, 'the creator\'s own serving count: no mark');
  assert.doesNotMatch(html, /from a recipe that doesn’t state its servings are shown as the creator gave them/);
  assert.match(html, /or from a recipe that doesn’t state its servings and has no number of yours, are shown as the creator gave them and marked <b>check<\/b>\. An amount scaled with your number says <i>your number<\/i>\./);
});

test('a refused save says it was not saved: an id that cannot hold a number, and the 500 cap', () => {
  const long = { id: `r-${'a'.repeat(130)}`, title: 'Long', serves: null, components: [{ name: 'Main', steps: [], ingredients: [ing('Rice', 'rice', '200g')] }] };
  const storage = memory();
  const p = page();
  const heard = [];
  const shop = ui.mount(p.el, { ...options(storage, { announce: (text) => heard.push(text) }), recipes: [...recipes, long], plan: plan(long.id) });
  p.type(long.id, '4');
  assert.equal(storage.getItem(ui.ESTIMATES_KEY), null);
  assert.deepEqual(heard, [], 'no "The list is updated."');
  assert.match(p.el.innerHTML, /role="alert">Not saved: this recipe cannot keep a number in this browser\.<\/p>/);
  assert.equal(p.focused.at(-1), `input servesInput=${long.id} keep=serves-${long.id}`);
  shop.destroy();

  // 500 numbers for recipes that are gone: they are dropped, and the new one is kept.
  const gone = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`gone-${i}`, 2]));
  storage.setItem(ui.ESTIMATES_KEY, JSON.stringify(gone));
  const q = page();
  const second = ui.mount(q.el, options(storage, { announce: (text) => heard.push(text) }));
  q.type('nuggets', '4');
  assert.deepEqual(storage.json(ui.ESTIMATES_KEY), { nuggets: 4 });
  assert.deepEqual(heard, ['Nuggets: feeds 4, your number. The list is updated.']);
  second.destroy();

  // 500 numbers for recipes that are all in the bank: refused, and said so.
  const many = Array.from({ length: 500 }, (_, i) => ({ id: `kept-${i}`, title: `Kept ${i}`, serves: null, components: [] }));
  storage.setItem(ui.ESTIMATES_KEY, JSON.stringify(Object.fromEntries(many.map((r) => [r.id, 2]))));
  const r = page();
  const third = ui.mount(r.el, { ...options(storage, { announce: (text) => heard.push(text) }), recipes: [...recipes, ...many] });
  r.type('nuggets', '4');
  assert.equal(Object.keys(storage.json(ui.ESTIMATES_KEY)).length, 500);
  assert.ok(!Object.hasOwn(storage.json(ui.ESTIMATES_KEY), 'nuggets'));
  assert.equal(heard.length, 1, 'nothing more was said to be saved');
  assert.match(r.el.innerHTML, /role="alert">Not saved: this browser already keeps 500 numbers\. Forget one first\.<\/p>/);
  assert.doesNotMatch(r.el.innerHTML, /feeds 4/);
  third.destroy();
});

test('a serves text of blanks counts as nothing said; the section heading has no fixed id', () => {
  const blank = { ...soup, id: 'blank', title: 'Blank', serves: '   ' };
  const p = purchaseList(plan('blank'), [blank], adults(2));
  const html = ui.renderPurchaseList(p, new Set(), { servesForm: { recipes: [blank] } });
  assert.match(html, /id="rbf-serves-blank-said">The recipe doesn’t say how many it makes\.<\/p>/);
  assert.doesNotMatch(html, /The recipe says:/);
  assert.doesNotMatch(html, /id="rbf-serves-h"/, 'two lists on one page would repeat it');
  assert.match(html, /<section class="rbf-serves">\s*<h3>Your number: how many it feeds<\/h3>/);
});
