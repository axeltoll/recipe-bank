// The website's pages against the code they describe, and the stylesheet rules a keyboard or high contrast user
// depends on. Found by reading every page next to the module that does the work; nothing here runs a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadRecipes } from '../server.mjs';
import { ingredientKeys, validateRecipe } from '../lib/recipe.mjs';
import { validateSchema } from '../lib/json-schema.mjs';
import { PAGES } from '../scripts/browser/selectors.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const read = (...path) => readFile(join(ROOT, ...path), 'utf8');
const page = (name) => read('site', name);
/** The readable text of an HTML fragment, entities decoded and spaces collapsed. */
const text = (html) => html.replace(/<\/?(?:a|code|em|strong|span)\b[^>]*>/g, '').replace(/<[^>]*>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const sentences = (str) => str.split(/(?<=[.!?])\s+/);

test('the home page promises a jump to the moment in the video for YouTube only', async () => {
  // A bank holds Instagram recipes too; the recipe page shows their times as plain text.
  assert.match(await read('public', 'ui', 'recipe.js'), /const seekable = r\.video\.platform === 'youtube';/);
  const html = await page('index.html');
  const description = /<meta name="description" content="([^"]*)"/.exec(html)[1];
  assert.doesNotMatch(description, /jump/, 'the description cannot hold the condition, so it makes no such promise');
  const claims = sentences(text(/<main[\s\S]*<\/main>/.exec(html)[0])).filter((s) => /jump to|play the video from|plays the embedded video from/.test(s));
  assert.equal(claims.length, 3, 'the hero, how it works and the showcase note speak of it');
  for (const s of claims) assert.match(s, /YouTube/, s);
});

test('the command on the recipe format page lists the ingredient keys in use, each once', { skip: process.platform === 'win32' && 'needs a POSIX shell' }, async () => {
  const command = text(/<code id="keys-command">([\s\S]*?)<\/code>/.exec(await page('recipe-format.html'))[1]);
  const lines = execFileSync('sh', ['-c', command], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  const listed = lines.map((line) => /^"key": *"([^"]*)"$/.exec(line)?.[1] ?? line);
  const { recipes } = await loadRecipes(join(ROOT, 'recipes'));
  assert.deepEqual(listed.sort(), [...new Set(recipes.flatMap(ingredientKeys))].sort());
});

test('the tour of a recipe page names the copy button as the dashboard does, and the link for a video without an embed', async () => {
  const recipe = await read('public', 'ui', 'recipe.js');
  const label = /id="copy-list">.*?<span class="label-wide">([^<]*)<\/span>/.exec(recipe)[1];
  const tour = /<h2 id="tour-recipe">[\s\S]*?<\/ol>/.exec(await page('getting-started.html'))[0];
  assert.ok(tour.includes(`<strong>${label}.</strong>`), `the tour names the button "${label}"`);
  assert.match(recipe, /This link can't be embedded\./);
  assert.match(text(tour), /The original video is embedded from its platform, or linked when it cannot be embedded,/);
});

test('the format pages name the rules npm run validate takes from the JSON Schema', async () => {
  // Each change passes validateRecipe and still fails npm run validate, which applies the schema after it.
  const schema = JSON.parse(await read('schema', 'recipe.schema.json'));
  const good = JSON.parse(await read('recipes', 'banana-milk.json'));
  const nutrition = { per: 'glass', basis: 'description', calories: 100 };
  assert.deepEqual(validateSchema(schema, { ...good, nutrition }), []);
  for (const change of [
    { creator: { ...good.creator, handle: 'nameonly' } },
    { nutrition: { calories: 100 } },
    { nutrition: { ...nutrition, basis: 'unstated' } },
    { nutrition: { ...nutrition, calories: '100' } },
  ]) {
    const recipe = { ...good, ...change };
    assert.deepEqual(validateRecipe(recipe, good.id), [], JSON.stringify(change));
    assert.ok(validateSchema(schema, recipe).length, JSON.stringify(change));
  }
  assert.match(validateRecipe({ ...good, creator: { ...good.creator, url: 'example.com' } }, good.id).join(), /creator\.url/);

  const rules = text(/<h2 id="validate">[\s\S]*?(?=<h2 id="queue">)/.exec(await page('recipe-format.html'))[0]);
  assert.match(rules, /schema\/recipe\.schema\.json/);
  assert.match(rules, /handle starts with @/);
  assert.match(rules, /nutrition has a per and a basis other than unstated, with the calories and macros as numbers/);
  assert.match(rules, /creator\.url is an http or https link when present/);
  const sheet = text(/<h2 id="cs-top">[\s\S]*?<\/table>/.exec(await page('recipe-format-cheatsheet.html'))[0]);
  assert.match(sheet, /handle \(starts with @\)/);
  assert.match(sheet, /nutrition Optional, only as stated; per and basis required/);
});

test('the self-hosting page says what a visitor without a login can change: recipes too, not only the queue', async () => {
  const server = await read('server.mjs');
  assert.match(server, /req\.method === 'PUT' && one/);
  assert.match(server, /path === '\/api\/packs\/import'/);
  const start = text(/<h2 id="start">[\s\S]*?(?=<h2 id="data">)/.exec(await page('self-hosting.html'))[0]);
  const warning = sentences(start).find((s) => s.startsWith('Anyone who can reach it'));
  assert.match(warning, /save or replace recipes, import packs/);
  assert.match(warning, /add to the queue and remove from it/);
});

test('the pages say the offline version needs https or localhost, as the dashboard does', async () => {
  // A phone opens a self-hosted dashboard over plain http, where browsers have no service worker.
  assert.match(await read('public', 'ui', 'offline.js'), /Offline use does not work here: it needs a recent browser and an https address, or localhost on this computer\./);
  const { features } = JSON.parse(await read('site', 'data', 'features.json'));
  assert.match(features.find((f) => f.id === 'offline').text, /https or on localhost/);
  const phone = /<summary>Does the dashboard work on a phone\?<\/summary>\s*<p>([\s\S]*?)<\/p>/.exec(await page('index.html'))[1];
  assert.match(text(phone), /offline version needs an https address/);
  const start = text(/<h2 id="start">[\s\S]*?(?=<h2 id="data">)/.exec(await page('self-hosting.html'))[0]);
  assert.match(start, /offline version needs an https address/);
});

test('the device check claims the pages it opens, and the analysis figure the files its steps change', async () => {
  // scripts/device-check.mjs measures PAGES: no queued video, no edit form and no cook mode among them.
  assert.doesNotMatch(PAGES.map(([, hash]) => (typeof hash === 'function' ? hash('x') : hash)).join(), /#\/q\/|#\/edit\//);
  const { features } = JSON.parse(await read('site', 'data', 'features.json'));
  assert.match(features.find((f) => f.id === 'browser-smoke-test').text, /device-check measures the main pages at five widths/);
  // Step 6 takes the entry out of data/queue.json, which is in the repository too.
  const caption = text(/<figcaption>Steps 2 to 4[\s\S]*?<\/figcaption>/.exec(await page('how-analysis-works.html'))[0]);
  assert.match(caption, /Only the finished recipe \(step 5\) and the cleared queue entry \(step 6\) change the repository\./);
});

// ---------- the stylesheet, for a keyboard and for high contrast ----------

test('the fixed action bar and scrolling boxes leave the focused element and its ring in view', async () => {
  const css = await read('site', 'css', 'site.css');
  // The bar (a 48 px button, 8 px above and below, a border: 65 px) is fixed to the bottom below 1280 px: without room
  // there, Tab puts the next link or question under it. --s-8 is 64 px, so the ring needs --s-3 more.
  assert.match(css, /\.sticky-cta \{\s*position: fixed;[^}]*bottom: 0;/);
  assert.match(css, /\nhtml:has\(body\.has-sticky\) \{ scroll-padding-bottom: calc\(var\(--s-8\) \+ var\(--s-3\) \+ env\(safe-area-inset-bottom\)\); \}/);
  assert.match(css, /@media \(min-width: 1280px\) \{\s*html:has\(body\.has-sticky\) \{ scroll-padding-bottom: 0; \}\s*\.sticky-cta \{ display: none; \}/);
  // A box that clips also cuts a ring drawn outside the element that fills it, so the ring goes inside.
  assert.match(css, /\.site-nav \{[^}]*overflow-x: auto;/);
  assert.match(css, /\.code-card \{[^}]*overflow: hidden;/);
  assert.match(css, /\n\.site-nav a:focus-visible \{ outline-offset: -2px; \}/);
  assert.match(css, /\n\.code-card pre:focus-visible \{ outline-offset: -2px; \}/);
});

test('every code block that scrolls sideways can be scrolled with the keyboard', async () => {
  for (const name of (await readdir(join(ROOT, 'site'))).filter((f) => f.endsWith('.html'))) {
    for (const [tag] of (await page(name)).matchAll(/<pre\b[^>]*>/g)) assert.match(tag, /tabindex="0" aria-label="[^"]+"/, `${name}: ${tag}`);
  }
});

test('the showcase: placeholder in a token, pressed state in forced colours, and a role behind the list name', async () => {
  const css = await read('site', 'css', 'site.css');
  assert.match(css, /\n::placeholder \{ color: var\(--muted\); opacity: 1; \}/);
  // Forced colours drop backgrounds and shadows, which is all that marks these three as pressed.
  const forced = /@media \(forced-colors: active\) \{[\s\S]*?\n\}/.exec(css)[0];
  for (const name of ['.chip', '.seg button', '.demo-card']) assert.ok(forced.includes(`${name}[aria-pressed='true']`), name);
  assert.match(forced, /\[aria-pressed='true'\] \{ border: 2px solid Highlight; \}/);
  assert.match(await page('index.html'), /<div class="demo-list" id="demo-list" role="group" aria-label="Matching recipes">/);
});
