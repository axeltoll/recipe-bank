// The static build is what `npm run deploy` publishes, so it must not pick up a private bank from
// RECIPE_BANK_DIR. It builds this repository's data unless another folder is passed explicitly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeRecipe, tempBank, ROOT } from './helpers/bank.mjs';
import { buildStatic } from '../scripts/build-static.mjs';
import { replaceDir } from '../scripts/replace-dir.mjs';

const exec = promisify(execFile);

async function privateBank(t) {
  const dir = await tempBank([makeRecipe('private-recipe', 1)]);
  await writeFile(join(dir, 'data', 'queue.json'), JSON.stringify([{
    id: 'q1', video: { platform: 'youtube', id: 'testvideo02', url: 'https://youtu.be/testvideo02' },
    note: 'private note', addedAt: '2026-11-01T00:00:00.000Z', status: 'queued',
  }]));
  const out = await mkdtemp(join(tmpdir(), 'recipe-bank-dist-'));
  t.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(out, { recursive: true, force: true })]));
  return { dir, out };
}

// Imported in a child process so RECIPE_BANK_DIR is set before any module reads it.
async function build(env, options) {
  const code = `const { buildStatic } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'build-static.mjs')).href)});
    console.log(JSON.stringify(await buildStatic(${JSON.stringify(options)})));`;
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, ...env } });
  return JSON.parse(stdout);
}

const builtIds = async (out) => JSON.parse(await readFile(join(out, 'api', 'recipes.json'), 'utf8')).recipes.map((r) => r.id).sort();
const repoIds = async () => (await readdir(join(ROOT, 'recipes'))).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

test('buildStatic ignores RECIPE_BANK_DIR and builds this repository', async (t) => {
  const { dir, out } = await privateBank(t);
  await build({ RECIPE_BANK_DIR: dir }, { outDir: out });
  const ids = await builtIds(out);
  assert.ok(!ids.includes('private-recipe'), 'the private bank is not published');
  assert.deepEqual(ids, await repoIds());
  assert.doesNotMatch(await readFile(join(out, 'api', 'queue.json'), 'utf8'), /private note/);
});

test('buildStatic builds another folder only when it is passed explicitly', async (t) => {
  const { dir, out } = await privateBank(t);
  const counts = await build({ RECIPE_BANK_DIR: '' }, { outDir: out, dataDir: dir });
  assert.deepEqual(counts, { recipes: 1, queue: 1 });
  assert.deepEqual(await builtIds(out), ['private-recipe']);
});

// iPhones ignore the manifest's SVG icons: the home screen takes the picture this link names. It must have no
// transparency, or iOS fills that with black.
test('the iPhone home-screen icon is a 180x180 picture, linked by the page and part of the static build', async (t) => {
  const { dir, out } = await privateBank(t);
  await buildStatic({ outDir: out, dataDir: dir });
  const icon = await readFile(join(ROOT, 'public', 'apple-touch-icon.png'));
  assert.equal(icon.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [180, 180]);
  assert.equal(icon[25], 2, 'colour type RGB: no alpha channel');
  assert.equal(icon.includes('tRNS'), false, 'no transparent colour either');
  assert.match(await readFile(join(out, 'index.html'), 'utf8'), /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  assert.deepEqual(await readFile(join(out, 'apple-touch-icon.png')), icon);
});

// `npm run deploy` publishes dist/, so a build that fails part way must leave the previous dist/ as it was, and a
// build that succeeds must leave nothing but the new dist/ behind (no temporary or set-aside folder).
async function previousBuild(t) {
  const bank = await tempBank([makeRecipe('atomic-recipe', 1)]);
  const parent = await mkdtemp(join(tmpdir(), 'recipe-bank-atomic-'));
  const out = join(parent, 'dist');
  await mkdir(out);
  await writeFile(join(out, 'previous.txt'), 'previous build');
  t.after(() => Promise.all([rm(bank, { recursive: true, force: true }), rm(parent, { recursive: true, force: true })]));
  return { parent, out, options: { outDir: out, recipesDir: join(bank, 'recipes'), queueFile: join(bank, 'data', 'queue.json') } };
}

test('a build that fails after the data is read leaves the previous dist/ untouched and no temporary folder', async (t) => {
  const { parent, out, options } = await previousBuild(t);
  // A public/ whose index.html has no <html> tag: the build only finds out once it marks the copy as static.
  const publicDir = join(parent, 'public');
  await mkdir(publicDir);
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><body>no html tag</body>');
  await writeFile(join(publicDir, 'app.js'), '');
  await assert.rejects(buildStatic({ ...options, publicDir }), /no <html> tag/);
  assert.deepEqual(await readdir(out), ['previous.txt']);
  assert.equal(await readFile(join(out, 'previous.txt'), 'utf8'), 'previous build');
  assert.deepEqual((await readdir(parent)).sort(), ['dist', 'public'], 'no temporary folder is left next to dist/');
});

test('a new copy that cannot be moved into place puts the previous folder back', async (t) => {
  const { parent, out } = await previousBuild(t);
  // The previous folder is aside by then: without its way back there would be no dist/ left to deploy.
  await assert.rejects(replaceDir(out, (dir) => rm(dir, { recursive: true })), { code: 'ENOENT', syscall: 'rename' });
  assert.deepEqual(await readdir(parent), ['dist'], 'it has its own name again');
  assert.equal(await readFile(join(out, 'previous.txt'), 'utf8'), 'previous build');
});

test('a build that succeeds replaces the previous dist/ and leaves no temporary or set-aside folder', async (t) => {
  const { parent, out, options } = await previousBuild(t);
  assert.deepEqual(await buildStatic(options), { recipes: 1, queue: 0 });
  const files = await readdir(out);
  assert.ok(!files.includes('previous.txt'), 'the previous build is gone');
  assert.ok(files.includes('app.js') && files.includes('_headers'), files.join(', '));
  assert.match(await readFile(join(out, 'index.html'), 'utf8'), /data-static="1"/);
  assert.deepEqual(await readFile(join(out, 'lib', 'video.mjs'), 'utf8'), await readFile(join(ROOT, 'lib', 'video.mjs'), 'utf8'));
  assert.deepEqual(await readdir(parent), ['dist']);
  // A first build, with no previous dist/, works the same way.
  await rm(out, { recursive: true });
  await buildStatic(options);
  assert.ok((await readdir(out)).includes('index.html'));
  assert.deepEqual(await readdir(parent), ['dist']);
});
