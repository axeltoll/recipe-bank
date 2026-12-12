// Browser smoke test of the dashboard, live (npm start) and static (a static build). The selectors for the
// redesigned dashboard live in scripts/browser/selectors.mjs, the one place to update after a redesign.
// One data folder, RECIPE_BANK_DIR or else this repository, is used for the file count, the live server and the
// static build (built into a temporary folder, never dist/).
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dataPaths, defaultDataDir, loadRecipes } from '../server.mjs';
import { ROOT, options, browserAvailable, withBrowser, assertClean } from './browser/support.mjs';
import { SELECTORS, TEXT } from './browser/selectors.mjs';
import { isMain } from './is-main.mjs';

export { SELECTORS };

export const checks = ['grid', 'font', 'filters', 'creator', 'recipe', 'timestamp', 'queue', 'keyboard', 'features'];
let opts = { headed: false, only: null }; // set in the try block below, so bad options print a FAIL line
const enabled = (name) => !opts.only || opts.only === name;
const q = JSON.stringify;
const keys = (r) => new Set(r.components.flatMap((c) => c.ingredients.map((i) => i.key)));

/** The data folder the smoke test checks: RECIPE_BANK_DIR, else this repository (as the server picks it). */
export const smokeBank = (env = process.env) => dataPaths(defaultDataDir(env));

/** The recipe files in the bank's recipes folder (none when it does not exist yet). */
export async function recipeFiles(recipesDir) {
  try { return (await readdir(recipesDir)).filter((f) => f.endsWith('.json')); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}

/**
 * The recipes the checks open: `step` is a YouTube recipe with a positive step timestamp, required only when the
 * recipe, timestamp or keyboard check runs; `page` is the one the feature routes open (that one, else any),
 * required only when the features check runs. Called before the browser starts, so a bank that lacks one fails
 * at once with that message, not by a timeout.
 */
export function fixtures(recipes, enabled) {
  const step = recipes.find((r) => r.video?.platform === 'youtube' && r.components.some((c) => c.steps.some((s) => s.t > 0)));
  if (!step && ['recipe', 'timestamp', 'keyboard'].some(enabled)) assert.fail('a YouTube recipe with a positive timestamp is required');
  const page = step ?? recipes[0];
  if (!page && enabled('features')) assert.fail('the bank has no recipe, so the features check has no recipe page to open; add a recipe or run another --only check');
  return { step, page };
}

/**
 * True once the home grid has rendered: its cards, or the empty state a bank with no recipes shows instead.
 * Runs in the page as `homeReady`, so it uses nothing from this module.
 */
export function homeRendered(doc, { cards, emptyState }) {
  return Boolean(doc.querySelector(cards) || doc.querySelector(emptyState));
}
// A function, not a string: page.waitFor reads a string as a CSS selector. Built with new Function so its source
// text, which is what the page runs, carries the selectors and needs nothing but `document`.
export const homeReady = new Function(
  `return (${homeRendered})(document, ${q({ cards: SELECTORS.cards, emptyState: SELECTORS.emptyState })});`,
);

/**
 * The feature routes and the selector that says each has rendered. A change of hash answers before the page is drawn
 * again, so a route never waits for something the route before it also shows.
 */
export const featureRoutes = (id) => [
  ['#/plan', SELECTORS.weekPlan], // an empty week draws no shopping list, so only the week is waited for
  ['#/household', SELECTORS.household], ['#/household', SELECTORS.budget],
  ['#/packs', SELECTORS.packs], ['#/new', SELECTORS.editor],
  [`#/edit/${encodeURIComponent(id)}`, SELECTORS.editorFor(id)],
  [`#/r/${encodeURIComponent(id)}`, SELECTORS.scale],
];

async function smoke(page, origin, label, recipes, fileCount) {
  await page.setViewport(1280, 800);
  await page.goto(`${origin}/#/`);
  await page.waitFor(homeReady);
  const ids = () => page.evaluate(`Array.from(document.querySelectorAll(${q(SELECTORS.cards)}), el => decodeURIComponent(el.hash.slice(4))).sort()`);
  const expectIds = async (expected) => assert.deepEqual(await ids(), expected.map((r) => r.id).sort());
  const input = async (selector, value) => page.evaluate(`(() => {
    const input = document.querySelector(${q(selector)});
    input.value = ${q(value)};
    input.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
  if (enabled('grid')) {
    assert.equal((await ids()).length, fileCount, 'one card per recipe file');
    await expectIds(recipes);
    console.log(`PASS ${label}: grid (${fileCount} recipes)`);
  }
  if (enabled('font')) {
    // A remote font is answered by the font stub in cdp.mjs: Chrome must load and decode it with no console error.
    const status = await page.evaluate(`(async () => {
      const face = new FontFace('Smoke stub', 'url(https://fonts.gstatic.com/s/smoke/stub.woff2)');
      await face.load();
      return face.status;
    })()`);
    assert.equal(status, 'loaded', 'the stubbed remote font loads');
    assertClean(page);
    console.log(`PASS ${label}: a remote font is answered with a font Chrome decodes`);
  }
  if (enabled('filters')) {
    if (await page.evaluate(`Boolean(document.querySelector(${q(SELECTORS.more)}))`)) await page.click(SELECTORS.more);
    const available = await page.evaluate(`Array.from(document.querySelectorAll(${q(SELECTORS.chips)}), el => el.dataset.key)`);
    const first = available.find((key) => recipes.some((r) => keys(r).has(key)) && recipes.some((r) => !keys(r).has(key)));
    const second = available.find((key) => key !== first && recipes.some((r) => keys(r).has(first) !== keys(r).has(key)));
    assert.ok(first && second, 'recipe collection must contain two discriminating ingredient chips');
    const chip = SELECTORS.chip;
    await page.click(chip(first));
    const one = recipes.filter((r) => keys(r).has(first));
    await expectIds(one);
    assert.ok(one.length < recipes.length && one.length > 0, 'ingredient chip narrows the grid');
    await page.click(chip(second));
    const all = recipes.filter((r) => keys(r).has(first) && keys(r).has(second));
    await expectIds(all);
    await page.click(SELECTORS.any);
    const any = recipes.filter((r) => keys(r).has(first) || keys(r).has(second));
    await expectIds(any);
    assert.ok(any.length > all.length, 'Has any changes results');
    await page.click(SELECTORS.all);
    await expectIds(all);
    await page.click(SELECTORS.clear);
    await expectIds(recipes);
    console.log(`PASS ${label}: ingredient filters and Has all / Has any`);
  }
  if (enabled('creator')) {
    const recipe = recipes.find((r) => r.creator.name.trim());
    assert.ok(recipe, 'creator fixture exists');
    await input(SELECTORS.search, recipe.creator.name);
    const found = await ids();
    assert.ok(found.includes(recipe.id), 'search finds the creator recipe');
    assert.ok(found.length < recipes.length, 'creator search narrows the grid (this needs recipes from at least two creators in recipes/)');
    await page.click(SELECTORS.clear);
    console.log(`PASS ${label}: creator search`);
  }
  const { step: recipe, page: routeRecipe } = fixtures(recipes, enabled);
  if (['recipe', 'timestamp', 'keyboard'].some(enabled)) {
    await page.click(SELECTORS.card(recipe.id));
    await page.waitFor(SELECTORS.steps);
    if (enabled('recipe')) {
      const ingredients = await page.evaluate(`Array.from(document.querySelectorAll(${q(SELECTORS.ingredients)}), el => el.textContent.trim())`);
      assert.deepEqual(ingredients, recipe.components.flatMap((c) => c.ingredients.map((i) => i.item)));
      const steps = await page.evaluate(`Array.from(document.querySelectorAll(${q(SELECTORS.steps)}), el => el.textContent)`);
      const expected = recipe.components.flatMap((c) => c.steps);
      assert.equal(steps.length, expected.length);
      expected.forEach((s, i) => assert.ok(steps[i].includes(s.text), 'step text present'));
      console.log(`PASS ${label}: recipe ingredients and steps`);
    }
    const step = recipe.components.flatMap((c) => c.steps).find((s) => s.t > 0);
    const timestamp = SELECTORS.timestampAt(step.t);
    const assertStart = async (t) => {
      const src = await page.evaluate(`document.querySelector(${q(SELECTORS.player)}).src`);
      assert.equal(new URL(src).searchParams.get('start'), String(Math.floor(t)));
    };
    if (enabled('timestamp')) {
      await page.click(timestamp);
      await assertStart(step.t);
      console.log(`PASS ${label}: timestamp sets player start=${step.t}`);
    }
    if (enabled('keyboard')) {
      // Start from the document's beginning, then use real Tab events to reach every step button.
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', modifiers: 2 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', modifiers: 2 });
      const count = await page.evaluate(`document.querySelectorAll(${q(SELECTORS.timestamp)}).length`);
      const timed = recipe.components.flatMap((c) => c.steps).filter((s) => s.t != null).length;
      assert.equal(count, timed, 'one button per step with a timestamp');
      const seen = new Set();
      for (let i = 0; i < 300 && seen.size < count; i++) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        const focused = await page.evaluate(`(() => {
          const buttons = Array.from(document.querySelectorAll(${q(SELECTORS.timestamp)}));
          const index = buttons.indexOf(document.activeElement);
          return index < 0 ? null : {index, t: Number(buttons[index].dataset.t)};
        })()`);
        if (!focused) continue;
        seen.add(focused.index);
        // Reset the attribute so the Enter assertion cannot pass on a prior click's value.
        await page.evaluate(`document.querySelector(${q(SELECTORS.player)}).src = 'about:blank'`);
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        if (focused.t > 0) await assertStart(focused.t);
        else {
          const src = await page.evaluate(`document.querySelector(${q(SELECTORS.player)}).src`);
          assert.notEqual(src, 'about:blank', 'Enter activates zero timestamp');
        }
      }
      assert.equal(seen.size, count, 'Tab reaches every step timestamp');
      console.log(`PASS ${label}: keyboard reaches and activates ${count} step buttons`);
    }
  }
  await page.screenshot(join(ROOT, '.smoke', `${label}-recipe.png`));
  if (enabled('queue')) {
    await page.click(SELECTORS.add);
    await input(SELECTORS.url, 'https://example.invalid/not-a-video');
    assert.equal(await page.evaluate(`document.querySelector(${q(SELECTORS.hint)}).textContent`), TEXT.unsupportedLink);
    await page.click(SELECTORS.cancel);
    console.log(`PASS ${label}: unsupported link warning (no queue writes)`);
  }
  if (enabled('features')) {
    // Every feature route renders, without writing anything (no save, no import is clicked).
    await page.goto(`${origin}/#/`);
    await page.waitFor(SELECTORS.withoutChips);
    const nav = await page.evaluate(`Array.from(document.querySelectorAll(${q(SELECTORS.nav)}), (a) => a.textContent.trim())`);
    assert.deepEqual(nav, ['Recipes', 'Week plan', 'Household', 'Share'], 'header navigation lists the feature routes');
    for (const [hash, selector] of featureRoutes(routeRecipe.id)) {
      await page.goto(`${origin}/${hash}`);
      await page.waitFor(selector);
    }
    assert.ok(await page.evaluate(`Boolean(document.querySelector(${q(SELECTORS.addToWeek)}))`), 'recipe page offers Add to week');
    await page.goto(`${origin}/#/new`);
    await page.waitFor(SELECTORS.editorDownload);
    const canSave = await page.evaluate(`Boolean(document.querySelector(${q(SELECTORS.editorSave)}))`);
    assert.equal(canSave, label === 'live', 'the editor saves on the local server and only downloads on the static build');
    console.log(`PASS ${label}: feature routes render; the static editor offers Download JSON only`);
  }
  assertClean(page);
  await page.goto(`${origin}/#/`);
  await page.waitFor(homeReady);
  await page.screenshot(join(ROOT, '.smoke', `${label}-home.png`));
  assertClean(page);
}

if (isMain(import.meta.url)) try {
  opts = options();
  if (opts.only && !checks.includes(opts.only)) throw new Error(`--only must be one of: ${checks.join(', ')}`);
  if (browserAvailable()) {
    const bank = smokeBank();
    const fileCount = (await recipeFiles(bank.recipesDir)).length;
    const { recipes, invalid } = await loadRecipes(bank.recipesDir);
    assert.deepEqual(invalid, [], 'all recipe files must be valid');
    fixtures(recipes, enabled);
    await withBrowser(async (page, [live], startStatic) => {
      try {
        await smoke(page, live, 'live', recipes, fileCount);
        const staticOrigin = await startStatic();
        await smoke(page, staticOrigin, 'static', recipes, fileCount);
      } catch (error) {
        await page.screenshot(join(ROOT, '.smoke', 'failure.png')).catch(() => {});
        throw error;
      }
    }, { ...opts, dataDir: bank.root });
    console.log('PASS: smoke checks complete; no console errors or uncaught exceptions.');
  }
} catch (error) { console.error(`FAIL: ${error.message}`); process.exitCode = 1; }
