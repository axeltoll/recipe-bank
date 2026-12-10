// A bank folder that is not there yet, is empty or cannot be written: the scripts and the API say what is wrong and
// where, without a stack trace.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { exportPack, serializePack } from '../lib/pack.mjs';
import { makeRecipe, runScript, tempBank } from './helpers/bank.mjs';

const noWrite = { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a folder this process cannot write to' };
const STACK = /\n\s+at |node:internal|Node\.js v/;

async function bank(t, recipes = []) {
  const dir = await tempBank(recipes);
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** Takes the write permission of `folder` away; resolves to the function that gives it back. */
async function lockFolder(folder) {
  await chmod(folder, 0o555);
  return () => chmod(folder, 0o755);
}

test('validate and migrate say in which folder recipes/ is missing', async (t) => {
  const dir = join(await bank(t), 'not-there-yet');
  for (const script of ['validate.mjs', 'migrate.mjs']) {
    const r = await runScript(script, [], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 1);
    assert.ok(r.stderr.startsWith(`✗ recipes: recipes/ is missing in ${dir}\n`), r.stderr);
  }
});

test('packs export --all of an empty bank says the bank is empty, not to pick a recipe', async (t) => {
  const dir = await bank(t);
  const r = await runScript('pack.mjs', ['export', '--all'], { RECIPE_BANK_DIR: dir });
  assert.equal(r.code, 1);
  assert.equal(r.stderr, `There is no valid recipe to export in ${join(dir, 'recipes')}.\n`);
});

test('packs export --out to a folder that does not exist is one line', async (t) => {
  const dir = await bank(t, [makeRecipe('alpha', 1)]);
  const out = join(dir, 'nowhere', 'my.recipe-pack.json');
  const r = await runScript('pack.mjs', ['export', 'alpha', '--out', out], { RECIPE_BANK_DIR: dir });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.startsWith(`Cannot write ${out}: ENOENT`), r.stderr);
  assert.doesNotMatch(r.stderr, STACK);
});

test('packs import --write into a folder it may not write stops at the first file and says so', noWrite, async (t) => {
  const dir = await bank(t);
  const file = join(dir, 'pack.json');
  await writeFile(file, serializePack(exportPack([makeRecipe('alpha', 1), makeRecipe('beta', 2)], { title: 'Two' })));
  const unlock = await lockFolder(join(dir, 'recipes'));
  let r;
  try {
    r = await runScript('pack.mjs', ['import', file, '--write'], { RECIPE_BANK_DIR: dir });
  } finally {
    await unlock();
  }
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^✗ recipes\/alpha\.json could not be written \(EACCES: /);
  assert.match(r.stderr, /✗ 2 of 2 planned recipe file\(s\) were not created\.\n$/);
  assert.doesNotMatch(r.stderr, STACK);
});

test('migrate --write in a folder it may not write reports the file, and never ticks it', noWrite, async (t) => {
  const dir = await bank(t, [makeRecipe('alpha', 1)]);
  const before = await readFile(join(dir, 'recipes', 'alpha.json'), 'utf8');
  const unlock = await lockFolder(join(dir, 'recipes'));
  let r;
  try {
    r = await runScript('migrate.mjs', ['--stamp', '--write'], { RECIPE_BANK_DIR: dir });
  } finally {
    await unlock();
  }
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^✗ alpha\.json: could not be written \(EACCES: /);
  assert.doesNotMatch(r.stderr, STACK);
  assert.doesNotMatch(r.stdout, /✓/);
  assert.match(r.stdout, /0 file\(s\) updated/);
  assert.equal(await readFile(join(dir, 'recipes', 'alpha.json'), 'utf8'), before);
  assert.deepEqual(await readdir(join(dir, 'recipes')), ['alpha.json']);
});
