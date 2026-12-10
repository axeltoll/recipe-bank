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
