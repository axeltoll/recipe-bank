// Browser check of "a tick means bought for the meals that were planned", on the real dashboard and the real recipes.
//   npm run ticks-check            (or: node scripts/ticks-check.mjs <checkout> <output folder>)
// Everything it imports, selectors included, comes from the checkout path in argv[2], so it can also be run from a copy
// of this one file. Only localStorage of a throw-away Chrome profile is written; the
// recipes are read, never changed. Screenshots of the toast go to the output folder.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const out = resolve(process.argv[3] ?? join(tmpdir(), 'ticks-check'));
mkdirSync(out, { recursive: true });
const load = (file) => import(pathToFileURL(join(root, file)).href);
const { withBrowser, assertClean } = await load('scripts/browser/support.mjs');
const { SELECTORS: S } = await load('scripts/browser/selectors.mjs');
const q = JSON.stringify;
// page.waitFor reads a string as a CSS selector; a function is run in the page as an expression.

/** The recipes as the server serves them, and three of them: two with the same ingredient key and one without it. */
function pick(recipes) {
  const keysOf = (r) => new Set(r.components.flatMap((c) => c.ingredients.map((i) => i.key)));
  const count = new Map();
  for (const r of recipes) for (const k of keysOf(r)) count.set(k, (count.get(k) ?? 0) + 1);
  const key = count.has('chicken') && count.get('chicken') >= 2 ? 'chicken'
    : [...count].sort((a, b) => b[1] - a[1])[0][0];
  const withKey = recipes.filter((r) => keysOf(r).has(key));
  const without = recipes.filter((r) => !keysOf(r).has(key));
  // The first meal is also the one cooked: it needs steps and an ingredient to tick.
  const first = withKey.find((r) => r.components.some((c) => c.steps.length)) ?? withKey[0];
  const second = withKey.find((r) => r.id !== first.id);
  assert.ok(first && second && without[0], `three recipes (two with "${key}", one without) are needed, the bank has ${recipes.length}`);
  return { key, first, second, third: without[0] };
}

async function check(page, [origin]) {
  const until = (expression) => page.waitFor(new Function(`return (${expression});`));
  await page.setViewport(1280, 900);
  await page.goto(`${origin}/#/`);
  await page.waitFor(S.cards);
  const recipes = await page.evaluate(`fetch('/api/recipes').then((r) => r.json()).then((j) => j.recipes)`);
  const { key, first, second, third } = pick(recipes);
  console.log(`key "${key}"; meals: ${first.id}, ${second.id}; without it: ${third.id}`);
  await page.evaluate('localStorage.clear()');

  const plan = async () => {
    await page.goto(`${origin}/#/plan`);
    await page.waitFor(S.weekPlan);
  };
  const addMeal = async (id, day) => {
    await page.evaluate(`(() => {
      const form = document.querySelector(${q(S.weekAddForm)});
      form.elements.recipe.value = ${q(id)};
      form.elements.day.value = ${q(day)};
      form.requestSubmit();
    })()`);
    await until(`document.querySelector(${q(S.weekPlan)} + ' a[href="#/r/${encodeURIComponent(id)}"]') !== null`);
  };
  const box = (k = key) => S.shopTick(k);
  const ticked = (k = key) => page.evaluate(`(() => { const b = document.querySelector(${q(box(k))}); return b ? b.checked : null; })()`);
  const tickKey = async () => { await page.click(box()); assert.equal(await ticked(), true, 'ticked'); };
  const step = async (name, fn) => { await fn(); console.log(`PASS ${name}`); };

  await step('tick, then a second meal with the same key: open', async () => {
    await plan();
    await addMeal(first.id, 'mon');
    await page.waitFor(box());
    await tickKey();
    await addMeal(second.id, 'tue');
    assert.equal(await ticked(), false, 'a meal that needs it was added');
  });

  await step('a meal without the key: stays ticked', async () => {
    await tickKey();
    await addMeal(third.id, 'wed');
    assert.equal(await ticked(), true, 'a meal without it was added');
  });

  await step('Clear week, then Undo: ticked again', async () => {
    await page.click(S.weekClear);
    await until(`document.querySelector(${q(S.shoppingList)}) === null`);
    await page.waitFor(`${S.undoToast}.show`);
    await page.click(S.undoButton);
    await page.waitFor(box());
    assert.equal(await ticked(), true, 'Undo brings the meals and their ticks back together');
  });

  await step('Clear week, then the same recipe planned again: open', async () => {
    await page.click(S.weekClear);
    await until(`document.querySelector(${q(S.shoppingList)}) === null`);
    await addMeal(first.id, 'mon');
    await page.waitFor(box());
    assert.equal(await ticked(), false, 'new meal, new id: nothing was bought for it');
  });

  // Cook mode, on a phone-sized window, as the toast has to be seen there.
  await page.setViewport(390, 844, false);
  const recipePage = async () => {
    await page.goto(`${origin}/#/r/${encodeURIComponent(first.id)}`);
    await page.waitFor(S.cookOpen);
  };
  const ingredientsTicked = () => page.evaluate(`document.querySelectorAll(${q(S.recipeTick + ':checked')}).length`);
  const tickIngredient = async () => {
    await page.click(S.recipeTick);
    assert.ok(await ingredientsTicked() >= 1, 'an ingredient is ticked');
  };
  const cookToLastStep = async () => {
    await page.click(S.cookOpen);
    await page.waitFor(`${S.cook}[open]`);
    for (let n = 0; n < 200; n++) {
      const label = await page.evaluate(`document.querySelector(${q(S.cookNext)}).textContent.trim()`);
      if (label === 'Done') return;
      await page.click(S.cookNext);
    }
    throw new Error('never reached the last step');
  };
  const bar = () => page.evaluate(`(() => {
    const el = document.querySelector(${q(S.undoToast)});
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { shown: el.classList.contains('show'), label: el.querySelector(${q(S.undoLabel)}).textContent, visible: r.width > 0 && r.height > 0 && el.contains(at),
      dialogOpen: document.querySelector(${q(S.cook)}).open };
  })()`);

  await step('Exit in cook mode: the ticks stay and no toast', async () => {
    await recipePage();
    await tickIngredient();
    await cookToLastStep();
    await page.click(S.cookClose);
    await until(`!document.querySelector(${q(S.cook)}).open`);
    assert.ok(await ingredientsTicked() >= 1, 'ticks kept after Exit');
    const b = await bar();
    assert.equal(b.shown && b.label === 'Ticks cleared', false, 'no "Ticks cleared" toast after Exit');
  });

  await step('Done in cook mode: the toast shows after the dialog has closed, the ticks are gone, Undo brings them back', async () => {
    await recipePage();
    if (!(await ingredientsTicked())) await tickIngredient();
    await cookToLastStep();
    await page.click(S.cookNext);
    await until(`!document.querySelector(${q(S.cook)}).open`);
    await page.waitFor(`${S.undoToast}.show`);
    const b = await bar();
    assert.deepEqual({ ...b }, { shown: true, label: 'Ticks cleared', visible: true, dialogOpen: false });
    assert.equal(await ingredientsTicked(), 0, 'the ticks are gone');
    await page.screenshot(join(out, 'done-toast-390.png'));
    await page.click(S.undoButton);
    await until(`document.querySelectorAll(${q(S.recipeTick + ':checked')}).length >= 1`);
  });

  assertClean(page);
}

await withBrowser(async (page, origins) => { await check(page, origins); });
console.log('TICKS CHECK ok');
