// A recipe file that cannot be read is left out of the list. The home page names it with its first reason, and its own
// address says the same instead of "isn't in the bank" (public/ui/home.js, public/ui/recipe.js, lib/catalog.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe, tempBank, ROOT } from './helpers/bank.mjs';
import { brokenFilesLine, brokenReason } from '../lib/catalog.mjs';
import { loadRecipes } from '../server.mjs';

installUiResolver();
const { document, get } = installBrowser(['view', 'toast', 'stats', 'skip', 'topbar', 'open-add']);
document.documentElement.classList = { toggle() {} };
document.dispatchEvent = () => true;
get('view').querySelectorAll = () => [];
const { state } = await import('../public/ui/core.js');
const { renderHome, refresh, renderBroken } = await import('../public/ui/home.js');
const { renderRecipe } = await import('../public/ui/recipe.js');

const broken = (file, ...errors) => ({ file, errors });
const five = ['a', 'b', 'c', 'd', 'e'].map((n) => broken(`${n}.json`, 'title is required', 'summary is required'));

test('the line names one broken file with its first reason', () => {
  assert.equal(brokenFilesLine([]), '');
  assert.equal(brokenFilesLine(undefined), '');
  assert.equal(brokenFilesLine([broken('pesto-chicken-subs.json', 'title is required', 'summary is required')]),
    '1 recipe file could not be read: pesto-chicken-subs.json (title is missing).');
});

test('up to three files are named, then how many more and where the full list is', () => {
  assert.equal(brokenFilesLine(five.slice(0, 3)),
    '3 recipe files could not be read: a.json (title is missing), b.json (title is missing), c.json (title is missing).');
  assert.equal(brokenFilesLine(five),
    '5 recipe files could not be read: a.json (title is missing), b.json (title is missing), c.json (title is missing) and 2 more. Run npm run validate for the full list.');
});

test('a reason stays one short line, whatever is in the file', () => {
  assert.equal(brokenReason(broken('a.json', 'Unexpected token \'x\', "{\n  "id": x\n}" is not valid JSON')), 'Unexpected token \'x\', "{ "id": x }" is not valid JSON');
  assert.equal(brokenReason(broken('a.json', 'steps are odd.')), 'steps are odd');
  const long = brokenReason(broken('a.json', `status ${'x'.repeat(500)}`));
  assert.ok(long.length <= 160 && long.endsWith('…'), long);
  for (const none of [broken('a.json'), { file: 'a.json' }, broken('a.json', '  ')]) assert.equal(brokenReason(none), 'the reason is not known');
});

test('home: the line is above the recipes, plain text, and gone once the file reads well', async (t) => {
  const dir = await tempBank([makeRecipe('alpha', 1), makeRecipe('beta', 2)]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'recipes', 'beta.json');
  const good = await readFile(file, 'utf8');
  const reload = async () => Object.assign(state, await loadRecipes(join(dir, 'recipes')));

  await reload();
  renderHome();
  assert.equal(get('broken-files').hidden, true);
  assert.equal(get('broken-files').textContent, '');

  await writeFile(file, JSON.stringify({ ...JSON.parse(good), title: '' }));
  await reload();
  renderHome();
  assert.equal(get('broken-files').hidden, false);
  assert.equal(get('broken-files').textContent, '1 recipe file could not be read: beta.json (title is missing).');
  const html = get('view').innerHTML;
  const tag = html.match(/<p[^>]*id="broken-files"[^>]*>/)[0];
  assert.doesNotMatch(tag, /role=|aria-live/, 'no alert');
  assert.ok(html.indexOf(tag) < html.indexOf('id="grid"') && html.indexOf(tag) > html.indexOf('id="mount-home-top"'));

  await writeFile(file, good);
  await reload();
  renderBroken();
  assert.equal(get('broken-files').hidden, true, 'reload() alone takes the line away');
  state.invalid = five;
  refresh();
  assert.match(get('broken-files').textContent, /^5 recipe files .* and 2 more\. Run npm run validate for the full list\.$/);
  state.invalid = [];
  refresh();
  assert.equal(get('broken-files').textContent, '');
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  assert.match(app, /async function reload\(\) \{[^}]*await load\(\);[^}]*renderBroken\(\);/);
});

test('a file name or a reason with markup in it is shown as text', () => {
  state.recipes = [makeRecipe('alpha', 1)];
  state.invalid = [broken('<img src=x onerror=alert(1)>.json', '<b>odd</b>')];
  renderHome();
  assert.equal(get('broken-files').textContent, '1 recipe file could not be read: <img src=x onerror=alert(1)>.json (<b>odd</b>).');
  assert.doesNotMatch(get('view').innerHTML + get('broken-files').innerHTML, /<img src=x|<b>odd/);
  renderRecipe('<img src=x onerror=alert(1)>');
  assert.match(get('view').innerHTML, /&lt;b&gt;odd/);
  assert.doesNotMatch(get('view').innerHTML, /<img src=x|<b>odd/);
  state.invalid = [];
});

test("a broken recipe's own address says its file could not be read, and why", () => {
  state.recipes = [];
  state.invalid = [broken('pesto-chicken-subs.json', 'title is required', 'summary is required')];
  assert.deepEqual(renderRecipe('pesto-chicken-subs'), { name: 'missing', layout: 'message' });
  const html = get('view').innerHTML;
  assert.match(html, /<h1>This recipe&#39;s file could not be read<\/h1>/);
  assert.match(html, /<p>pesto-chicken-subs\.json: title is missing\.<\/p>/);
  assert.doesNotMatch(html, /summary|in the bank/);
  renderRecipe('something-else');
  assert.match(get('view').innerHTML, /That recipe isn&#39;t in the bank/);
  state.invalid = [];
});

test('a long file name wraps on a phone', async () => {
  const css = await readFile(join(ROOT, 'public', 'styles.css'), 'utf8');
  assert.match(css, /\.broken-files \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.state p \{[^}]*overflow-wrap: anywhere;/);
});

test('the edit address of a broken file says so too, and the lines under the header rest while the filter sheet is open', async () => {
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  assert.match(await read('app.js'), /unreadable\(id\) \{[\s\S]{0,200}brokenReason\(/);
  const editor = await read('features/editor-feature.js');
  assert.match(editor, /const why = rb\.unreadable\?\.\(param\);\s*return missing\(root, why \? "This recipe's file could not be read" : "That recipe isn't in the bank", why\);/);
  assert.match(editor, /\$\{why \? `<p>\$\{rb\.esc\(why\)\}<\/p>` : ''\}/, 'escaped: a file name comes from outside');
  assert.match(await read('ui/home.js'), /for \(const el of \[\$\('#skip'\), \$\('#topbar'\), \$\('#saved-copy'\), \$\('#update-note'\),/);
});
