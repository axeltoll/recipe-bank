// What npm run site:stage puts into the upload, and what npm run site:sync counts as a page, when the working
// copy of site/ holds files nobody meant to publish: system and editor leftovers (.DS_Store, a vim swap file, an
// emacs lock or backup, a merge leftover) and symbolic links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listFiles, ships, stageSite } from '../scripts/stage-site.mjs';
import { listPages, renderRobots, renderSitemap } from '../scripts/sync-site.mjs';

const SITE = { baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' };

// A site in step with its data files, as npm run site:sync leaves it.
async function fakeSite() {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-stage-audit-'));
  const put = async (rel, text) => { await mkdir(join(dir, rel, '..'), { recursive: true }); await writeFile(join(dir, rel), text); };
  await put('index.html', '<!doctype html>');
  await put('assets/og.png', 'png');
  await put('js/main.js', '');
  await put('data/site.json', JSON.stringify(SITE));
  await put('data/features.json', JSON.stringify({ features: [] }));
  await put('robots.txt', renderRobots(SITE));
  await put('sitemap.xml', renderSitemap(SITE, ['index.html']));
  return { dir, put };
}

test('the stage leaves out dotfiles and editor backups, and keeps .well-known and the host files', () => {
  for (const rel of [
    '.DS_Store', 'js/.DS_Store', '.git/config', '._index.html', '.#index.html', 'js/.main.js.swp',
    'index.html~', '#index.html#', 'css/site.css.orig', 'index.html.bak', 'index.html.rej', 'data/features.json.tmp',
    '.well-known/.hidden',
  ]) {
    assert.equal(ships(rel), false, `${rel} is not published`);
  }
  for (const rel of ['index.html', 'assets/og.png', 'js/main.js', '_headers', '_redirects', '.well-known/security.txt']) {
    assert.equal(ships(rel), true, `${rel} is published`);
  }
});

test('a staged upload holds no system or editor leftovers', async (t) => {
  const { dir: from, put } = await fakeSite();
  const to = `${from}-out`;
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(to, { recursive: true, force: true })]));
  await put('.DS_Store', 'finder');
  await put('js/.main.js.swp', 'vim');
  await put('index.html~', 'emacs backup');
  const staged = await stageSite({ from, to });
  assert.deepEqual(staged, ['assets/og.png', 'data/features.json', 'data/site.json', 'index.html', 'js/main.js', 'robots.txt', 'sitemap.xml']);
  assert.deepEqual(await listFiles(to), staged);
});

test('the stage refuses a symbolic link it would otherwise leave out without a word', async (t) => {
  const { dir: from } = await fakeSite();
  const to = `${from}-out`;
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(to, { recursive: true, force: true })]));
  try {
    await symlink('main.js', join(from, 'js', 'hero.js'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('symbolic links need extra rights here');
    throw error;
  }
  await assert.rejects(stageSite({ from, to }), /symbolic link.*js\/hero\.js/);
  // An editor's lock link is a leftover, not part of the site: it does not stop the stage.
  await rm(join(from, 'js', 'hero.js'));
  await symlink('missing-lock-target', join(from, '.#index.html'));
  assert.ok((await stageSite({ from, to })).includes('index.html'));
});

test('a dotfile that ends in .html is not a page: not in the sitemap, not read by the sync', async (t) => {
  const { dir, put } = await fakeSite();
  t.after(() => rm(dir, { recursive: true, force: true }));
  await put('changelog.html', '<!doctype html>');
  await put('._changelog.html', 'AppleDouble');
  try {
    await symlink('missing-lock-target', join(dir, '.#index.html'));
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
  }
  assert.deepEqual(await listPages(dir), ['changelog.html', 'index.html']);
  assert.doesNotMatch(renderSitemap(SITE, await listPages(dir)), /\/\./);
});
