import { before, after } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);

// Exercise the real server and CLI with disposable data, never the user's queue.
// The code is copied once per test file (the tests only read it); each test gets its own data folder. The copy holds
// no recipes/ or data/ of its own, so a server that ignored RECIPE_BANK_DIR would find an empty bank, not this one.
let code = null;
let banks = 0;
before(async () => {
  code = await mkdtemp(join(tmpdir(), 'recipe-bank-platforms-code-'));
  // scripts/validate.mjs also reads schema/recipe.schema.json, so the copy needs it too.
  for (const path of ['server.mjs', 'lib', 'scripts', 'schema']) {
    await cp(new URL(path, root), join(code, path), { recursive: true });
  }
});
after(() => rm(code, { recursive: true, force: true }));

/**
 * A fresh data folder (recipes/, data/queue.json holding []) with RECIPE_BANK_DIR pointing at it until the test ends,
 * and the default app of the copied server.mjs, loaded anew so it reads that folder. `code` is the copied tree.
 */
export async function platformFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-platforms-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'recipes'));
  await mkdir(join(dir, 'data'));
  const writeJSON = (path, value) => writeFile(join(dir, path), JSON.stringify(value));
  const writeQueue = (queue) => writeJSON('data/queue.json', queue);
  await writeQueue([]);
  const recipe = JSON.parse(await readFile(new URL('recipes/banana-milk.json', root), 'utf8'));
  // handleRequest is the server's default app: it uses RECIPE_BANK_DIR, when that is set, over the folder it sits in.
  // server.mjs reads it once, when it loads, so each test loads its own instance.
  const saved = process.env.RECIPE_BANK_DIR;
  t.after(() => {
    if (saved === undefined) delete process.env.RECIPE_BANK_DIR;
    else process.env.RECIPE_BANK_DIR = saved;
  });
  process.env.RECIPE_BANK_DIR = dir;
  const server = pathToFileURL(join(code, 'server.mjs'));
  server.searchParams.set('bank', String(++banks));
  const { handleRequest } = await import(server.href);
  return { dir, code, recipe, handleRequest, writeJSON, writeQueue,
    readQueue: async () => JSON.parse(await readFile(join(dir, 'data/queue.json'), 'utf8')) };
}
