// npm run site:stage copies site/ into dist-site/ for upload, without the files the pages do not need, and
// refuses while the publishing settings are not filled in (site/README.md, "What a deploy needs").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LEFT_OUT, STAGE, checkSettings, listFiles, ships, stageSite } from '../scripts/stage-site.mjs';
import { renderRobots, renderSitemap } from '../scripts/sync-site.mjs';

const ROOT = resolve(import.meta.dirname, '..');

// A site in step with its data files, as npm run site:sync leaves it (robots.txt and sitemap.xml are only
// rendered while baseUrl is valid; the stage refuses the others before it compares).
async function fakeSite(site) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-stage-'));
  const put = async (rel, text) => { await mkdir(join(dir, rel, '..'), { recursive: true }); await writeFile(join(dir, rel), text); };
  await put('index.html', '<!doctype html>');
  await put('README.md', '# notes');
  await put('brand.json', '{}');
  await put('assets/og.png', 'png');
  await put('js/main.js', '');
  await put('data/site.json', JSON.stringify(site));
  await put('data/features.json', JSON.stringify({ features: [] }));
  await put('robots.txt', renderRobots(site));
  await put('sitemap.xml', renderSitemap(site, ['index.html']));
  return dir;
}

test('the stage leaves out README.md and brand.json and keeps everything else, folders included', async (t) => {
  const from = await fakeSite({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' });
  const to = join(from, '..', `${from.split(/[\\/]/).pop()}-out`);
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(to, { recursive: true, force: true })]));
  await mkdir(to);
  await writeFile(join(to, 'stale.html'), 'old');
  const staged = await stageSite({ from, to });
  assert.deepEqual(staged, ['assets/og.png', 'data/features.json', 'data/site.json', 'index.html', 'js/main.js', 'robots.txt', 'sitemap.xml']);
  assert.deepEqual(await listFiles(to), staged, 'a stale file from an earlier stage is gone');
  assert.deepEqual(LEFT_OUT, ['README.md', 'brand.json']);
  assert.equal(ships('README.md'), false);
  assert.equal(ships('data/features.json'), true);
});

test('the stage refuses an empty baseUrl, an SVG ogImage and a missing PNG', async (t) => {
  assert.throws(() => checkSettings({ baseUrl: '', ogImage: 'assets/og.png' }), /no baseUrl/);
  assert.throws(() => checkSettings({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.svg' }), /PNG/);
  assert.equal(checkSettings({ baseUrl: 'https://recipes.example/', ogImage: 'assets/og.png' }), 'https://recipes.example');
  const from = await fakeSite({ baseUrl: '', ogImage: 'assets/og.png' });
  t.after(() => rm(from, { recursive: true, force: true }));
  await assert.rejects(stageSite({ from, to: join(from, 'never') }), /no baseUrl/);
  await writeFile(join(from, 'data/site.json'), JSON.stringify({ baseUrl: 'https://recipes.example', ogImage: 'assets/missing.png' }));
  await assert.rejects(stageSite({ from, to: join(from, 'never') }), /assets\/missing\.png is missing/);
});

test('the stage refuses a site that npm run site:sync would change, and leaves the stage alone', async (t) => {
  const site = { baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' };
  const from = await fakeSite(site);
  const to = join(from, 'out');
  t.after(() => rm(from, { recursive: true, force: true }));
  await mkdir(to);
  await writeFile(join(to, 'kept.html'), 'earlier stage');
  // site.json edited without a sync: robots.txt and sitemap.xml still name the old address.
  await writeFile(join(from, 'data/site.json'), JSON.stringify({ ...site, baseUrl: 'https://new.example' }));
  await assert.rejects(stageSite({ from, to }), /robots\.txt, sitemap\.xml.*run npm run site:sync/);
  assert.deepEqual(await listFiles(to), ['kept.html'], 'nothing was staged');
  // A page whose generated block is stale.
  await writeFile(join(from, 'data/site.json'), JSON.stringify(site));
  await writeFile(join(from, 'index.html'), '<head>\n<!-- gen:meta -->\nold\n<!-- /gen:meta -->\n</head>\n');
  await assert.rejects(stageSite({ from, to }), /not in step.*index\.html.*run npm run site:sync/);
  // Bad feature data is refused too.
  await writeFile(join(from, 'data/features.json'), JSON.stringify({ features: [{ id: 'x' }] }));
  await assert.rejects(stageSite({ from, to }), /features\.json is not valid/);
});

// A copy that fails part way (here a file the stage cannot read) must leave the previous dist-site/ as it was, and a
// stage that succeeds must leave nothing next to it (no temporary or set-aside folder).
test('a stage that fails while copying leaves the previous stage untouched and no temporary folder', { skip: process.getuid?.() === 0 && 'root reads any file' }, async (t) => {
  const from = await fakeSite({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' });
  const parent = await mkdtemp(join(tmpdir(), 'recipe-bank-stage-out-'));
  const to = join(parent, 'dist-site');
  t.after(() => Promise.all([chmod(join(from, 'assets/locked.bin'), 0o644).catch(() => {}).then(() => rm(from, { recursive: true, force: true })), rm(parent, { recursive: true, force: true })]));
  await mkdir(to);
  await writeFile(join(to, 'kept.html'), 'earlier stage');
  await writeFile(join(from, 'assets/locked.bin'), 'unreadable');
  await chmod(join(from, 'assets/locked.bin'), 0);
  await assert.rejects(stageSite({ from, to }), { code: 'EACCES' });
  assert.deepEqual(await listFiles(to), ['kept.html'], 'the earlier stage is still there');
  assert.equal(await readFile(join(to, 'kept.html'), 'utf8'), 'earlier stage');
  assert.deepEqual(await readdir(parent), ['dist-site'], 'no temporary folder is left next to the stage');
});

test('a stage that succeeds replaces the previous one and leaves no temporary or set-aside folder', async (t) => {
  const from = await fakeSite({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' });
  const parent = await mkdtemp(join(tmpdir(), 'recipe-bank-stage-out-'));
  const to = join(parent, 'dist-site');
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(parent, { recursive: true, force: true })]));
  await mkdir(to);
  await writeFile(join(to, 'kept.html'), 'earlier stage');
  const staged = await stageSite({ from, to });
  assert.deepEqual(await listFiles(to), staged);
  assert.deepEqual(await readdir(parent), ['dist-site']);
  await rm(to, { recursive: true });
  assert.deepEqual(await stageSite({ from, to }), staged, 'a first stage, with no earlier one, works too');
  assert.deepEqual(await readdir(parent), ['dist-site']);
});

test('dist-site/ is the stage and is git-ignored', async () => {
  assert.equal(STAGE, join(ROOT, 'dist-site'));
  const ignore = await readFile(join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^dist-site\/$/m);
  // The unfinished copy a build or stage stopped by force leaves behind (scripts/replace-dir.mjs) holds the queue too.
  assert.match(ignore, /^dist\.tmp-\*\/$/m);
  assert.match(ignore, /^dist-site\.tmp-\*\/$/m);
});
