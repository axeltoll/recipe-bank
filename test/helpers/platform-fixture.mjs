import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);

// Exercise the real server and CLI with disposable data, never the user's queue.
export async function platformFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-platforms-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // scripts/validate.mjs also reads schema/recipe.schema.json, so the copy needs it too.
  for (const path of ['server.mjs', 'lib', 'scripts', 'schema']) {
    await cp(new URL(path, root), join(dir, path), { recursive: true });
  }
  await mkdir(join(dir, 'recipes'));
  await mkdir(join(dir, 'data'));
  const writeJSON = (path, value) => writeFile(join(dir, path), JSON.stringify(value));
  const writeQueue = (queue) => writeJSON('data/queue.json', queue);
  await writeQueue([]);
  const recipe = JSON.parse(await readFile(new URL('recipes/banana-milk.json', root), 'utf8'));
  // handleRequest is the server's default app: it uses RECIPE_BANK_DIR, when that is set, over the folder it sits in.
  const before = process.env.RECIPE_BANK_DIR;
  t.after(() => {
    if (before === undefined) delete process.env.RECIPE_BANK_DIR;
    else process.env.RECIPE_BANK_DIR = before;
  });
  process.env.RECIPE_BANK_DIR = dir;
  const { handleRequest } = await import(pathToFileURL(join(dir, 'server.mjs')).href);
  return { dir, recipe, handleRequest, writeJSON, writeQueue,
    readQueue: async () => JSON.parse(await readFile(join(dir, 'data/queue.json'), 'utf8')) };
}
