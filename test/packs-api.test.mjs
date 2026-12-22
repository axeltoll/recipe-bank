// POST /api/packs/import on a random port, against a temporary data folder (RECIPE_BANK_DIR).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { exportPack } from '../lib/pack.mjs';
import { validateRecipe } from '../lib/recipe.mjs';
import { makeRecipe, tempBank, writeRecipe, recipeText, longLinkPackText, LONG_LINK_RECIPES } from './helpers/bank.mjs';

const alpha = makeRecipe('alpha', 1);
let dir;
let server;
let base;

before(async () => {
  dir = await tempBank([alpha]);
  await writeRecipe(dir, '{ not json', 'broken-file.json');
  // The data folder RECIPE_BANK_DIR=dir selects, passed to the factory. Setting process.env before the first
  // import of server.mjs only worked while every test file ran in its own process.
  const { createApp, defaultDataDir } = await import('../server.mjs');
  server = createApp({ dataDir: defaultDataDir({ RECIPE_BANK_DIR: dir }), oembed: null });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((ok) => server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

const post = (body, type = 'application/json') =>
  fetch(`${base}/api/packs/import`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const listFiles = async () => (await readdir(join(dir, 'recipes'))).sort();
const read = (name) => readFile(join(dir, 'recipes', name), 'utf8');

test('the server reads recipes from RECIPE_BANK_DIR', async () => {
  const res = await fetch(`${base}/api/recipes`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.recipes.map((r) => r.id), ['alpha']);
  assert.deepEqual(body.invalid.map((i) => i.file), ['broken-file.json']);
});

const mixedPack = () => {
  const pack = exportPack([
    makeRecipe('gamma', 3), //        0 new
    makeRecipe('alpha', 4), //        1 id taken, other video → alpha-2
    makeRecipe('delta', 1), //        2 same video as alpha → skipped
    makeRecipe('broken-file', 6), //  3 id taken by an unreadable file → broken-file-2
  ], { title: 'Mixed <b>pack</b>' });
  pack.recipes.push({ id: 'nope' }); // 4 invalid
  return pack;
};

test('import creates only new files and never touches existing ones', async () => {
  const res = await post({ pack: mixedPack() });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.deepEqual(body.created, ['gamma', 'alpha-2', 'broken-file-2']);
  assert.deepEqual(body.skipped.map((s) => s.index), [2, 4]);
  assert.match(body.skipped[0].reason, /same video as "alpha"/);
  assert.deepEqual(body.counts, { new: 1, conflict: 2, duplicate: 1, invalid: 1 });

  assert.equal(await read('alpha.json'), recipeText(alpha), 'existing recipe untouched');
  assert.equal(await read('broken-file.json'), '{ not json', 'unreadable file untouched');
  for (const id of body.created) {
    const r = JSON.parse(await read(`${id}.json`));
    assert.deepEqual(validateRecipe(r, id), [], id);
  }
  assert.equal(JSON.parse(await read('alpha-2.json')).video.id, 'testvideo04');

  const all = await (await fetch(`${base}/api/recipes`)).json();
  assert.equal(all.recipes.length, 4);
});

test('importing the same pack again changes nothing', async () => {
  const before = await listFiles();
  const res = await post({ pack: mixedPack() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.created, []);
  assert.deepEqual(body.counts, { new: 0, conflict: 0, duplicate: 4, invalid: 1 });
  assert.deepEqual(await listFiles(), before);
});

test('include picks which pack positions to import', async () => {
  const pack = exportPack([makeRecipe('eps', 7), makeRecipe('zeta', 8)]);
  const res = await post({ pack, include: [1] });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.deepEqual(body.created, ['zeta']);
  assert.deepEqual(body.skipped, [{ index: 0, id: 'eps', reason: 'not selected' }]);
  assert.ok(!(await listFiles()).includes('eps.json'));
});

test('bad requests are refused and write nothing', async () => {
  const before = await listFiles();
  const recipe = JSON.stringify(makeRecipe('omega', 9));
  const cases = [
    [post({ pack: mixedPack() }, 'text/plain'), 415, /application\/json/],
    [post('{ not json'), 400, /Send JSON/],
    [post({}), 400, /Send JSON/],
    [post([]), 400, /Send JSON/],
    [post({ pack: { format: 'zip', version: 1, recipes: [] } }), 400, /not a recipe pack/],
    [post({ pack: exportPack([makeRecipe('omega', 9)]), include: ['0'] }), 400, /"include"/],
    [post({ pack: exportPack([makeRecipe('omega', 9)]), include: 0 }), 400, /"include"/],
    [post(`{"pack":{"format":"recipe-bank-pack","version":1,"__proto__":{"polluted":true},"recipes":[${recipe}]}}`), 400, /forbidden key "__proto__"/],
    [post({ pack: { format: 'recipe-bank-pack', version: 9, recipes: [] } }), 400, /newer Recipe Bank/],
  ];
  for (const [pending, status, re] of cases) {
    const res = await pending;
    assert.equal(res.status, status);
    assert.match((await res.json()).error, re);
  }
  assert.equal(({}).polluted, undefined);
  assert.deepEqual(await listFiles(), before);
});

test('import removes the queue entries of the imported videos (#32)', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { queueMain } = await import('../scripts/queue.mjs');
  const row = (id, n) => ({ id, video: makeRecipe('x', n).video, addedAt: '2026-11-01T00:00:00.000Z', status: 'queued' });
  const queueFile = join(dir, 'data', 'queue.json');
  await writeFile(queueFile, JSON.stringify([row('q-imported', 40), row('q-other', 41)], null, 2) + '\n');
  const res = await post({ pack: exportPack([makeRecipe('queued-import', 40)]) });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).dequeued, ['q-imported']);
  assert.deepEqual(JSON.parse(await readFile(queueFile, 'utf8')).map((q) => q.id), ['q-other']);
  const out = [];
  assert.equal(await queueMain(['next'], { root: dir, log: (m) => out.push(m), error: (m) => out.push(m) }), 0);
  assert.equal(JSON.parse(out[0]).id, 'q-other');
});

test('a retry after a failed queue write removes the queue entry of the recipe the first try created', {
  skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a folder this process cannot write to',
}, async () => {
  const { writeFile, chmod } = await import('node:fs/promises');
  const row = (id, n) => ({ id, video: makeRecipe('x', n).video, addedAt: '2026-11-01T00:00:00.000Z', status: 'queued' });
  const dataDir = join(dir, 'data');
  const queueFile = join(dataDir, 'queue.json');
  await writeFile(queueFile, JSON.stringify([row('q-retry', 42), row('q-keep', 43)], null, 2) + '\n');
  const pack = exportPack([makeRecipe('retry-import', 42)]);

  // The queue folder refuses writes: the recipe file is created, the queue write fails.
  await chmod(dataDir, 0o555);
  let first;
  try {
    first = await post({ pack });
  } finally {
    await chmod(dataDir, 0o755);
  }
  assert.equal(first.status, 500);
  assert.ok((await listFiles()).includes('retry-import.json'));
  assert.deepEqual(JSON.parse(await readFile(queueFile, 'utf8')).map((q) => q.id), ['q-retry', 'q-keep']);

  // A retry that does not select the recipe leaves the queue alone.
  const unselected = await post({ pack, include: [] });
  assert.equal(unselected.status, 200);
  assert.deepEqual((await unselected.json()).dequeued, []);

  const retry = await post({ pack });
  assert.equal(retry.status, 200);
  const body = await retry.json();
  assert.deepEqual(body.created, []);
  assert.match(body.skipped[0].reason, /same video as "retry-import"/);
  assert.deepEqual(body.dequeued, ['q-retry']);
  assert.deepEqual(JSON.parse(await readFile(queueFile, 'utf8')).map((q) => q.id), ['q-keep']);
});

test('a pack sent as its JSON text imports when only its canonical links are over the size limit', async () => {
  const pack = longLinkPackText('long-link-api', 70);
  const ids = Array.from({ length: LONG_LINK_RECIPES }, (_, i) => `long-link-api-${i + 1}`);
  const res = await post({ pack });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.deepEqual(body.created, ids);
  let canonical = 0;
  for (const [i, id] of ids.entries()) {
    const text = await read(`${id}.json`);
    const saved = JSON.parse(text);
    assert.deepEqual(validateRecipe(saved, id), []);
    assert.match(saved.video.url, new RegExp(`^https://example\\.com/${i}/(%E4%B8%AD){50000}$`));
    canonical += saved.video.url.length;
    await rm(join(dir, 'recipes', `${id}.json`));
  }
  assert.ok(canonical > 2_000_000, 'together the canonical links are over the pack limit');
});
