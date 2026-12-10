// The website's pages against the code they describe, and the stylesheet rules a keyboard or high contrast user
// depends on. Found by reading every page next to the module that does the work; nothing here runs a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadRecipes } from '../server.mjs';
import { ingredientKeys } from '../lib/recipe.mjs';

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
