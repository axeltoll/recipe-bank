// scripts/pack.mjs against a temporary data folder.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exportPack, packLink, serializePack, PACK_FORMAT, PACK_VERSION } from '../lib/pack.mjs';
import { makeRecipe, tempBank, recipeText, runScript, ROOT } from './helpers/bank.mjs';

const alpha = makeRecipe('alpha', 1);
const beta = makeRecipe('beta', 2);
let dir;
let env;
const pack = (...args) => runScript('pack.mjs', args, env);
const exec = promisify(execFile);
const listFiles = async () => (await readdir(join(dir, 'recipes'))).sort();

before(async () => {
  dir = await tempBank([alpha, beta]);
  env = { RECIPE_BANK_DIR: dir };
});
after(() => rm(dir, { recursive: true, force: true }));

test('export writes a pack file, prints one, or prints a link', async () => {
  const out = join(dir, 'out.json');
  let r = await pack('export', 'alpha', '--title', 'Just alpha', '--out', out);
  assert.equal(r.code, 0, r.stderr);
  const saved = JSON.parse(await readFile(out, 'utf8'));
  assert.equal(saved.format, 'recipe-bank-pack');
  assert.equal(saved.title, 'Just alpha');
  assert.deepEqual(saved.recipes, [alpha]);

  r = await pack('export', 'alpha', 'beta');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).recipes.map((x) => x.id), ['alpha', 'beta']);

  r = await pack('export', '--all');
  assert.deepEqual(JSON.parse(r.stdout).recipes.map((x) => x.id), ['alpha', 'beta']);

  r = await pack('export', 'alpha', '--link', '--base', 'http://localhost:9999/');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout.trim(), /^http:\/\/localhost:9999\/#pack=[A-Za-z0-9_-]+$/);

  r = await pack('export', 'alpha', 'nope');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Not in the bank \(or invalid\): nope/);

  r = await pack('export');
  assert.equal(r.code, 2);
});

test('import is a dry run by default and --write only creates new files', async () => {
  const file = join(dir, 'incoming.json');
  await writeFile(file, serializePack(exportPack([makeRecipe('gamma', 3), makeRecipe('alpha', 4), makeRecipe('delta', 1)], { title: 'Incoming' })));
  const before = await listFiles();

  let r = await pack('import', file);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Pack "Incoming"/);
  assert.match(r.stdout, /\+ new +gamma/);
  assert.match(r.stdout, /\+ renamed +alpha → alpha-2/);
  assert.match(r.stdout, /= duplicate +delta \(same video as alpha\)/);
  assert.match(r.stdout, /Dry run: 2 recipe file\(s\) would be created/);
  assert.deepEqual(await listFiles(), before);

  r = await pack('import', file, '--write');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /2 recipe file\(s\) created/);
  assert.deepEqual(await listFiles(), ['alpha-2.json', 'alpha.json', 'beta.json', 'gamma.json']);
  assert.equal(await readFile(join(dir, 'recipes', 'alpha.json'), 'utf8'), recipeText(alpha));

  // Importing the same pack again plans no new file: --write fails, the dry run still succeeds.
  r = await pack('import', file, '--write');
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /Nothing to import: no recipe in this pack can be imported \(0 invalid, 3 duplicate\)\./);
  assert.equal((await listFiles()).length, 4);
  r = await pack('import', file);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Nothing to import/);
});

test('import --write exits 1 when another writer takes a planned file first', async () => {
  const file = join(dir, 'race-pack.json');
  await writeFile(file, serializePack(exportPack([makeRecipe('raced', 41)], { title: 'Race' })));
  const preload = join(import.meta.dirname, 'helpers', 'race-create.mjs');
  const r = await runScript('pack.mjs', ['import', file, '--write'], {
    RECIPE_BANK_DIR: dir,
    RACE_CREATE: '1',
    NODE_OPTIONS: `--import ${preload}`,
  });
  const target = join(dir, 'recipes', 'raced.json');
  try {
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /recipes\/raced\.json already exists; left untouched/);
    assert.match(r.stderr, /1 of 1 planned recipe file\(s\) were not created/);
    assert.doesNotMatch(r.stdout, /recipe file\(s\) created/, 'no "0 created, now validate and commit" line');
    assert.match(await readFile(target, 'utf8'), /by someone else/, 'the other writer\'s file is left as it was');
  } finally {
    await rm(target, { force: true });
  }
});

test('import --write does not leave a truncated recipe when the write stops halfway', async () => {
  const file = join(dir, 'atomic-pack.json');
  const recipe = makeRecipe('atomic', 40);
  await writeFile(file, serializePack(exportPack([recipe], { title: 'Atomic' })));
  const preload = join(import.meta.dirname, 'helpers', 'partial-write.mjs');
  const stopped = await runScript('pack.mjs', ['import', file, '--write'], {
    RECIPE_BANK_DIR: dir,
    PARTIAL_JSON: '1',
    NODE_OPTIONS: `--import ${preload}`,
  });
  const target = join(dir, 'recipes', 'atomic.json');
  let body = null;
  try {
    body = await readFile(target, 'utf8');
  } catch {
    body = null;
  }
  if (body != null) assert.equal(body, recipeText(recipe), stopped.stderr);
  const again = await pack('import', file, '--write');
  // A file that did land makes the second run a duplicate with nothing to write (exit 1).
  assert.equal(again.code, body == null ? 0 : 1, again.stderr);
  assert.equal(await readFile(target, 'utf8'), recipeText(recipe));
  await rm(target);
});

test('import reads pack links and refuses broken input', async () => {
  const link = packLink(exportPack([makeRecipe('zeta', 8)]), 'http://127.0.0.1:4780/');
  let r = await pack('import', link);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\+ new +zeta/);

  const bad = join(dir, 'bad.json');
  await writeFile(bad, '{"format":"zip"}');
  r = await pack('import', bad);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not a recipe pack/);

  r = await pack('import', join(dir, 'missing.json'));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Cannot read/);

  r = await pack('frobnicate');
  assert.equal(r.code, 2);
});

test('import --write creates recipes/ in a fresh data folder', async () => {
  const fresh = await tempBank([]);
  try {
    await rm(join(fresh, 'recipes'), { recursive: true, force: true });
    const file = join(fresh, 'incoming.json');
    await writeFile(file, serializePack(exportPack([makeRecipe('gamma', 3)], { title: 'Fresh' })));
    const r = await runScript('pack.mjs', ['import', file, '--write'], { RECIPE_BANK_DIR: fresh });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(await readdir(join(fresh, 'recipes')), ['gamma.json']);
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
});

test('import --write stores the canonical video link (#14)', async () => {
  const file = join(dir, 'short-link-pack.json');
  const recipe = makeRecipe('shortlink', 42);
  const pack = { format: 'recipe-bank-pack', version: 1, title: 'Short link',
    recipes: [{ ...recipe, video: { ...recipe.video, url: `https://youtu.be/${recipe.video.id}` } }] };
  await writeFile(file, JSON.stringify(pack));
  const target = join(dir, 'recipes', 'shortlink.json');
  try {
    const r = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(await readFile(target, 'utf8'), recipeText(recipe), 'saved with the youtube.com form');
  } finally {
    await rm(target, { force: true });
  }
});

test('import --write exits 1 without losing plan rows a slow pipe has not read yet', { skip: process.platform === 'win32' && 'needs sh' }, async () => {
  // 200 invalid recipes print about 115,000 characters of rows, more than a pipe holds (64 KiB on Linux).
  // Each problem list echoes a long basis, so every row is long.
  const ing = { item: 'Eggs', key: 'egg', amount: null, basis: 'b'.repeat(300) };
  const ids = Array.from({ length: 200 }, (_, i) => `invalid-${String(i).padStart(3, '0')}-${'x'.repeat(60)}`);
  const recipes = ids.map((id, i) => makeRecipe(id, i + 100, {
    components: [{ name: 'Main', ingredients: [ing, ing], steps: [{ text: 'Whisk.' }] }],
  }));
  const file = join(dir, 'slow-pipe-pack.json');
  await writeFile(file, JSON.stringify({ format: PACK_FORMAT, version: PACK_VERSION, title: 'Slow pipe', recipes }));
  const before = await listFiles();

  // A real pipe to a slow reader that starts reading after a second. process.exit() exits at once and drops what
  // the pipe could not take; exitCode lets the script wait for the reader. The script's exit code goes to stderr.
  // (Node's own child pipes are socket pairs with larger buffers, and the parent drops unread output on exit.)
  const script = '{ "$0" "$@"; echo "exit=$?" >&2; } | { sleep 1; cat; }';
  const { stdout, stderr } = await exec('sh', ['-c', script, process.execPath, join(ROOT, 'scripts', 'pack.mjs'), 'import', file, '--write'], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    maxBuffer: 10 * 1024 * 1024,
  });
  await rm(file);

  assert.match(stderr, /Nothing to import: no recipe in this pack can be imported \(200 invalid, 0 duplicate\)\./);
  assert.doesNotMatch(stderr, /new to the bank/, 'invalid recipes are not called duplicates');
  assert.match(stderr, /exit=1\b/);
  const rows = stdout.split('\n').filter((l) => l.startsWith('  ✗ invalid '));
  assert.equal(rows.length, 200, `got ${rows.length} of 200 rows (${stdout.length} characters)`);
  for (const [i, id] of ids.entries()) assert.ok(rows[i].includes(id), `row ${i} names ${id}`);
  assert.deepEqual(await listFiles(), before);
});

test('import never prints control characters from a pack it refuses', async () => {
  // Wrapper keys end up in the message; ESC sequences in them could clear the screen or rewrite what it says.
  const bad = join(dir, 'escape.json');
  const key = `\u001b[2J\u001b]0;title\u0007\u202e${'k'.repeat(5000)}`;
  await writeFile(bad, JSON.stringify({ format: PACK_FORMAT, version: PACK_VERSION, title: 't', recipes: [alpha], [key]: { constructor: 1 } }));
  const r = await pack('import', bad);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /forbidden key "constructor"/);
  assert.doesNotMatch(r.stdout + r.stderr.trimEnd(), /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  assert.ok(r.stderr.length < 400, 'and the message stays short');
});
