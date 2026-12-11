// A tick belongs to an ingredient, not to a place in the list: after a recipe is edited no tick may sit on an
// ingredient nobody ticked. Real public/ui/recipe.js, cook.js and press.js on the stand-in page; the ticks are read
// from the markup they draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { installUndoBar } from './helpers/undo-bar.mjs';
import { makeRecipe } from './helpers/bank.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats', 'cook']);
const bar = installUndoBar(dom);
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k),
};
const panels = {};
const byId = dom.document.querySelector;
dom.document.querySelector = (sel) => (sel.startsWith('.recipe-') ? panels[sel] : byId(sel));
const cook = dom.get('cook');
cook.querySelector = () => ({});
cook.querySelectorAll = () => [];

const { state } = await import('../public/ui/core.js');
const { renderRecipe } = await import('../public/ui/recipe.js');
const { closeCook } = await import('../public/ui/cook.js');

/** "200 g Flour (for dusting)" → an ingredient; no amount: "- Salt". */
function row(text) {
  const [, amount, item, note] = /^(-|\S+ g|\S+) (.+?)(?: \((.+)\))?$/.exec(text);
  return {
    item, key: item.toLowerCase(), amount: amount === '-' ? null : amount, basis: amount === '-' ? 'unstated' : 'spoken', ...(note && { note }),
  };
}
/** The recipe as saved with these parts: { Dough: ['200 g Flour'] }, or [name, rows] pairs when a name comes twice. */
function save(parts, id = 'bread') {
  const components = (Array.isArray(parts) ? parts : Object.entries(parts))
    .map(([name, rows]) => ({ name, ingredients: rows.map(row), steps: [{ text: 'Mix.' }] }));
  state.recipes = [...state.recipes.filter((r) => r.id !== id), makeRecipe(id, id === 'bread' ? 1 : 2, { components })];
}
function open(id = 'bread') {
  for (const sel of ['.recipe-ingredients', '.recipe-steps']) {
    const listeners = {};
    panels[sel] = { listeners, addEventListener: (type, fn) => { listeners[type] = fn; } };
  }
  renderRecipe(id);
  dom.get('ing-h').closest = () => ({ querySelector: () => null });
}
/** The boxes in `html`: [{ key, name, on }]. */
const boxes = (html) => [...html.matchAll(/data-check="([^"]+)" (checked)?>\s*<span class="ing-text"><span class="ing-name">([^<]*)/g)]
  .map((m) => ({ key: m[1], on: Boolean(m[2]), name: m[3] }));
const ticked = (html = dom.get('view').innerHTML) => boxes(html).filter((b) => b.on).map((b) => b.name);
/** Tick (or untick) the nth row with this name, as a press on it does. */
function tick(name, checked = true, nth = 0) {
  const { key } = boxes(dom.get('view').innerHTML).filter((b) => b.name === name)[nth];
  panels['.recipe-ingredients'].listeners.change({ target: { dataset: { check: key }, checked } });
}
/** Open a recipe nobody has ticked yet, tick `names`, save it as `parts`, open it again: the ticks on the page. */
function after(before, names, parts) {
  stored.clear();
  save(before);
  open();
  for (const name of names) tick(name);
  save(parts);
  open();
  return ticked();
}

const DOUGH = { Dough: ['200 g Flour', '7 g Yeast', '120 g Water'] };

test('ticks follow their ingredients when rows are added, removed or moved', () => {
  assert.deepEqual(after(DOUGH, ['Flour', 'Water'], DOUGH), ['Flour', 'Water'], 'not edited');
  assert.deepEqual(after(DOUGH, ['Yeast'], { Dough: ['5 g Sugar', ...DOUGH.Dough] }), ['Yeast'], 'a row added above');
  assert.deepEqual(after(DOUGH, ['Yeast'], { Dough: ['7 g Yeast', '120 g Water'] }), ['Yeast'], 'a row removed above');
  assert.deepEqual(after(DOUGH, ['Flour'], { Dough: ['120 g Water', '7 g Yeast', '200 g Flour'] }), ['Flour'], 'moved');
  assert.deepEqual(after(DOUGH, ['Flour'], { Dough: ['7 g Yeast', '120 g Water'] }), [], 'removed');
  assert.deepEqual(after(DOUGH, ['Yeast'], { Glaze: ['1 Egg'], ...DOUGH }), ['Yeast'], 'a part added above');
  assert.equal(dom.get('ing-progress').textContent, '1 of 4 ticked');
});

test('a row that reads differently is a new thing to check', () => {
  const edit = (first) => after(DOUGH, ['Flour', 'Water'], { Dough: [first, '7 g Yeast', '120 g Water'] });
  assert.deepEqual(edit('300 g Flour'), ['Water'], 'another amount: 200 g went in');
  assert.deepEqual(edit('200 g Rye flour'), ['Water'], 'another name');
  assert.deepEqual(edit('200 g Flour (for dusting)'), ['Water'], 'another note');
  assert.deepEqual(after({ Chicken: ['- Salt'], Sauce: ['- Honey'] }, ['Salt'], { Chicken: ['1 Egg'], Sauce: ['- Honey', '- Salt'] }), [],
    'salt on the chicken is not salt in the sauce');
  assert.deepEqual(after(DOUGH, ['Flour'], { Base: DOUGH.Dough }), [], 'a part with another name');
});

test('the same ingredient twice: each part keeps its own, and two rows that read the same keep theirs only unedited', () => {
  const parts = { Chicken: ['- Salt', '1 Egg'], Sauce: ['- Honey', '- Salt'] };
  assert.deepEqual(after(parts, ['Salt'], { Sauce: parts.Sauce, Chicken: parts.Chicken }), ['Salt']);
  assert.equal(boxes(dom.get('view').innerHTML).find((b) => b.on).key, '1.0', 'in the chicken, which is the second part now');

  const twice = { Dough: ['- Flour', '7 g Yeast', '- Flour'] };
  assert.deepEqual(after(twice, ['Flour', 'Yeast'], twice), ['Flour', 'Yeast']);
  assert.equal(boxes(dom.get('view').innerHTML)[0].on, true, 'the first of the two');
  assert.deepEqual(after(twice, ['Flour', 'Yeast'], { Dough: ['7 g Yeast', '- Flour'] }), ['Yeast'], 'which flour is left?');
  assert.deepEqual(after({ Dough: ['- Flour', '7 g Yeast'] }, ['Flour', 'Yeast'], twice), ['Yeast'], 'which flour was it?');
  assert.deepEqual(after({ Dough: ['- Flour (for the dough)', '- Flour (for dusting)'] }, ['Flour'], { Dough: ['- Flour (for dusting)'] }), [],
    'the note tells them apart');

  const sauces = [['Sauce', ['- Salt', '1 Egg']], ['Sauce', ['- Salt', '2 Limes']]];
  assert.deepEqual(after(sauces, ['Salt'], [sauces[1], sauces[0]]), [], 'two parts with one name have changed places');
});

test('an ingredient that was removed and comes back is ticked again, unless the ticks were changed in between', () => {
  const without = { Dough: ['7 g Yeast', '120 g Water'] };
  assert.deepEqual(after(DOUGH, ['Flour'], without), []);
  save(DOUGH);
  open();
  assert.deepEqual(ticked(), ['Flour'], 'it did go in');

  after(DOUGH, ['Flour'], without);
  tick('Water');
  save(DOUGH);
  open();
  assert.deepEqual(ticked(), ['Water']);
});

test('ticks saved by place, or anything else in storage, start empty and break nothing', () => {
  const rows = ['Dough', 'Flour', '200', null];
  for (const saved of [['0.0', '0.2'], [], 'x', 7, { ticked: [0] }, { rows: 'x', ticked: [0] }, { rows: [rows], ticked: 0 },
    { rows: [null, 5], ticked: [0, 1, 2, -1, 1.5, '0', null, 'length'] }]) {
    save(DOUGH);
    stored.set('rb:checked:bread', JSON.stringify(saved));
    open();
    assert.deepEqual(ticked(), [], JSON.stringify(saved));
    assert.equal(dom.get('ing-progress').textContent, '');
    tick('Yeast');
    open();
    assert.deepEqual(ticked(), ['Yeast'], 'and ticking works from here');
  }
});

test('cook mode shows and changes the same ticks', () => {
  after(DOUGH, ['Yeast'], { Dough: ['5 g Sugar', ...DOUGH.Dough] });
  dom.get('cook-open').listeners.click[0]({});
  assert.deepEqual(ticked(cook.innerHTML), ['Yeast']);
  const water = boxes(cook.innerHTML).find((b) => b.name === 'Water').key;
  for (const fn of cook.listeners.change) fn({ target: { dataset: { check: water }, checked: true } });
  closeCook();
  save(DOUGH);
  open();
  assert.deepEqual(ticked(), ['Yeast', 'Water']);
});

test('Undo of "Untick all" after the recipe was edited ticks the same ingredients, on the page or away from it', () => {
  const edited = { Dough: ['5 g Sugar', '200 g Flour', '9 g Yeast', '120 g Water'] };
  const untickAll = () => dom.get('ing-reset').listeners.click[0]({});
  const heard = () => bar.events.filter((e) => e.type === 'rb:check')
    .map(({ detail: d }) => {
      const [ci, ii] = d.key.split('.');
      return [d.recipe.components[ci].ingredients[ii].item, d.checked, d.all.length];
    });
  for (const away of [false, true]) {
    after(DOUGH, ['Flour', 'Yeast', 'Water'], DOUGH);
    untickAll();
    save(edited);
    save({ Soup: ['1 Onion'] }, 'soup');
    open(away ? 'soup' : 'bread');
    bar.events.length = 0;
    bar.press();
    assert.deepEqual(heard(), [['Flour', true, 1], ['Water', true, 2]], 'the event names the ingredients of the recipe it carries');
    if (away) assert.deepEqual(ticked(), [], 'not the soup');
    open();
    assert.deepEqual(ticked(), ['Flour', 'Water'], 'the yeast has another amount');
  }
});
