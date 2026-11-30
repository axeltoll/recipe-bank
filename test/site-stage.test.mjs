// npm run site:stage copies site/ into dist-site/ for upload, without the files the pages do not need, and
// refuses while the publishing settings are not filled in (site/README.md, "What a deploy needs").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LEFT_OUT, STAGE, checkSettings, listFiles, ships, stageSite } from '../scripts/stage-site.mjs';

const ROOT = resolve(import.meta.dirname, '..');

async function fakeSite(site) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-stage-'));
  const put = async (rel, text) => { await mkdir(join(dir, rel, '..'), { recursive: true }); await writeFile(join(dir, rel), text); };
  await put('index.html', '<!doctype html>');
  await put('README.md', '# notes');
  await put('brand.json', '{}');
  await put('assets/og.png', 'png');
  await put('js/main.js', '');
  await put('data/site.json', JSON.stringify(site));
  return dir;
}

test('the stage leaves out README.md and brand.json and keeps everything else, folders included', async (t) => {
  const from = await fakeSite({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' });
  const to = join(from, '..', `${from.split(/[\\/]/).pop()}-out`);
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(to, { recursive: true, force: true })]));
  await mkdir(to);
  await writeFile(join(to, 'stale.html'), 'old');
  const staged = await stageSite({ from, to });
  assert.deepEqual(staged, ['assets/og.png', 'data/site.json', 'index.html', 'js/main.js']);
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

test('dist-site/ is the stage and is git-ignored', async () => {
  assert.equal(STAGE, join(ROOT, 'dist-site'));
  assert.match(await readFile(join(ROOT, '.gitignore'), 'utf8'), /^dist-site\/$/m);
});
