// Recipe packs as an untrusted boundary: a pack recipe that passes validateRecipe but not the
// JSON Schema that `npm run validate` and `npm test` apply, bidi marks that made the previewed title differ
// from the saved one, one recipe larger than the editor can save, queue entries the CLI import left behind,
// and the server's chosen positions scanned as a list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PACK_FORMAT, PACK_VERSION, exportPack, packFromRead, planImport, readPack, serializePack } from '../lib/pack.mjs';
import * as packLib from '../lib/pack.mjs';
import { validateRecipe } from '../lib/recipe.mjs';
import { validateSchema } from '../lib/json-schema.mjs';
import { createApp } from '../server.mjs';
import { makeRecipe, tempBank, runScript, ROOT, longLinkPackText, LONG_LINK_RECIPES } from './helpers/bank.mjs';

const SCHEMA = JSON.parse(readFileSync(join(ROOT, 'schema', 'recipe.schema.json'), 'utf8'));
const wrap = (recipes, extra = {}) => ({ format: PACK_FORMAT, version: PACK_VERSION, title: 'T', recipes, ...extra });

async function withServer(dir, fn) {
  const app = createApp({ dataDir: dir, oembed: null, resolve: async (v) => v });
  await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    return await fn((body) => fetch(`${base}/api/packs/import`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
  } finally {
    app.closeAllConnections?.();
    await new Promise((ok) => app.close(ok));
  }
}

// Two recipes the contract accepts and the JSON Schema refuses (test/schema.test.mjs lists such cases).
function schemaRefused() {
  const servesNumber = makeRecipe('schema-serves', 1, { serves: 4 });
  const handleNoAt = makeRecipe('schema-handle', 2);
  handleNoAt.creator.handle = 'creator';
  for (const r of [servesNumber, handleNoAt]) {
    assert.deepEqual(validateRecipe(r), [], `${r.id} passes the contract`);
    assert.notDeepEqual(validateSchema(SCHEMA, r), [], `${r.id} fails the schema`);
  }
  return [servesNumber, handleNoAt];
}

test('API: a pack recipe the JSON Schema refuses is not imported, so the bank still passes npm run validate', async () => {
  const dir = await tempBank();
  try {
    await withServer(dir, async (post) => {
      const good = makeRecipe('schema-good', 3);
      const res = await post({ pack: exportPack([...schemaRefused(), good]) });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.deepEqual(body.created, ['schema-good']);
      assert.deepEqual(body.counts, { new: 1, conflict: 0, duplicate: 0, invalid: 2 });
      assert.deepEqual(body.skipped.map((s) => s.id), ['schema-serves', 'schema-handle']);
      for (const s of body.skipped) assert.match(s.reason, /schema/, 'the reason names the schema problem');
      assert.deepEqual((await readdir(join(dir, 'recipes'))).sort(), ['schema-good.json']);
      const saved = JSON.parse(await readFile(join(dir, 'recipes', 'schema-good.json'), 'utf8'));
      assert.deepEqual(validateSchema(SCHEMA, saved), []);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('CLI: the dry run lists a schema-refused recipe as invalid, and --write creates nothing for it', async () => {
  const dir = await tempBank();
  try {
    const env = { RECIPE_BANK_DIR: dir };
    const file = join(dir, 'schema-pack.json');
    await writeFile(file, serializePack(exportPack(schemaRefused())));
    const dry = await runScript('pack.mjs', ['import', file], env);
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /invalid\s+schema-serves: .*schema: serves/);
    assert.match(dry.stdout, /invalid\s+schema-handle: .*schema: creator\.handle/);
    assert.match(dry.stdout, /Nothing to import/);
    const write = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(write.code, 1);
    assert.deepEqual(await readdir(join(dir, 'recipes')), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readPack without a check keeps the contract alone, so the browser preview still reads such a pack', () => {
  const read = readPack(wrap(schemaRefused()));
  assert.ok(read.ok);
  assert.ok(read.entries.every((e) => e.recipe && e.problems.length === 0));
  const checked = readPack(wrap(schemaRefused()), { check: () => ['schema: made up'] });
  assert.ok(checked.entries.every((e) => e.recipe === null && e.problems[0] === 'schema: made up'));
});

test('the previewed title is the saved title when it holds bidi marks (LRM, RLM, ALM)', () => {
  const raw = makeRecipe('alpha', 1, { title: 'Safe\u200f title\u200e \u061cend' });
  const [item] = planImport(wrap([raw], { title: 'P\u200fack' })).items;
  assert.equal(item.status, 'new');
  assert.equal(item.recipe.title, item.title, 'file title is the previewed title');
  assert.equal(item.title, 'Safe title end');
  assert.doesNotMatch(readPack(wrap([raw], { title: 'P\u200fack' })).title, /[\u061c\u200e\u200f]/);
});

// ---------- one recipe is capped at the editor's save limit ----------

const CAP = 500_000;

test('one imported recipe is capped at the editor\'s save limit, the constant the server uses for a recipe write', () => {
  assert.equal(packLib.MAX_RECIPE_BYTES, CAP);
  assert.match(readFileSync(join(ROOT, 'server.mjs'), 'utf8'), /const RECIPE_BODY_LIMIT = MAX_RECIPE_BYTES;/);
  // Same id length and video id length, so only the summary changes the size.
  const sized = (id, n, chars) => makeRecipe(id, n, { summary: 'x'.repeat(chars) });
  const probe = readPack(wrap([sized('cap-a', 1, 1)])).entries[0].recipe;
  const overhead = Buffer.byteLength(JSON.stringify(probe)) - 1;
  const read = readPack(wrap([sized('cap-b', 2, CAP - overhead), sized('cap-c', 3, CAP - overhead + 1)]));
  const [at, over] = read.entries;
  assert.equal(Buffer.byteLength(JSON.stringify(at.recipe)), CAP, 'exactly at the cap');
  assert.deepEqual(at.problems, []);
  assert.equal(over.recipe, null, 'one byte over the cap');
  assert.match(over.problems[0], /too large/);
  assert.deepEqual(planImport(read).items.map((i) => i.status), ['new', 'invalid']);
  // Bytes, not characters: 200,000 three-byte characters are 600,000 bytes.
  const wide = readPack(wrap([makeRecipe('cap-wide', 4, { summary: '盐'.repeat(200_000) })])).entries[0];
  assert.equal(wide.recipe, null);
  assert.match(wide.problems[0], /too large/);
});

test('a recipe that only fits under the cap with its own id is refused when a conflict would give it a longer one', () => {
  const sized = (chars) => makeRecipe('cap-same', 7, { summary: 'x'.repeat(chars) });
  const overhead = Buffer.byteLength(JSON.stringify(readPack(wrap([sized(1)])).entries[0].recipe)) - 1;
  const taken = [makeRecipe('cap-same', 8)];
  const [over] = planImport(wrap([sized(CAP - overhead)]), taken).items; // "-2" makes it two bytes too long
  assert.equal(over.status, 'invalid');
  assert.equal(over.recipe, null);
  assert.match(over.problems[0], /too large/);
  const [fits] = planImport(wrap([sized(CAP - overhead - 2)]), taken).items;
  assert.equal(fits.status, 'conflict');
  assert.equal(Buffer.byteLength(JSON.stringify(fits.recipe)), CAP);
  const [free] = planImport(wrap([sized(CAP - overhead)])).items;
  assert.equal(free.status, 'new', 'its own id is free, so its size does not change');
});

test('API: an oversized pack recipe is skipped with a plain reason, and the others are imported', async () => {
  const dir = await tempBank();
  try {
    await withServer(dir, async (post) => {
      const big = makeRecipe('cap-big', 5, { summary: '盐'.repeat(200_000) });
      const res = await post({ pack: exportPack([big, makeRecipe('cap-small', 6)]) });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.deepEqual(body.created, ['cap-small']);
      assert.equal(body.counts.invalid, 1);
      assert.match(body.skipped[0].reason, /^not a valid recipe: the recipe is too large/);
      assert.deepEqual(await readdir(join(dir, 'recipes')), ['cap-small.json']);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the long-link fixture keeps each recipe under the cap, and the canonical pack over the pack limit', () => {
  const read = readPack(longLinkPackText());
  assert.equal(read.entries.length, LONG_LINK_RECIPES);
  for (const e of read.entries) {
    assert.deepEqual(e.problems, []);
    assert.ok(Buffer.byteLength(JSON.stringify(e.recipe)) < packLib.MAX_RECIPE_BYTES, e.id);
  }
  assert.ok(JSON.stringify(packFromRead(read)).length > packLib.MAX_PACK_CHARS);
});

// ---------- the CLI import clears the queue as the server's import does ----------

const queueRow = (id, n) => ({ id, video: makeRecipe('x', n).video, addedAt: '2026-11-01T00:00:00.000Z', status: 'queued' });
const queueIds = async (file) => JSON.parse(await readFile(file, 'utf8')).map((q) => q.id);

test('CLI: import --write removes the queue entries of the imported videos and of in-bank duplicates; the dry run changes nothing', async () => {
  const dir = await tempBank([makeRecipe('alpha', 1)]);
  try {
    const env = { RECIPE_BANK_DIR: dir };
    const queueFile = join(dir, 'data', 'queue.json');
    const queueText = JSON.stringify([queueRow('q-new', 40), queueRow('q-dup', 1), queueRow('q-keep', 41)], null, 2) + '\n';
    await writeFile(queueFile, queueText);
    const file = join(dir, 'queue-pack.json');
    await writeFile(file, serializePack(exportPack([makeRecipe('imported', 40), makeRecipe('alpha-copy', 1)])));

    const dry = await runScript('pack.mjs', ['import', file], env);
    assert.equal(dry.code, 0, dry.stderr);
    assert.equal(await readFile(queueFile, 'utf8'), queueText, 'the dry run leaves the queue alone');
    assert.deepEqual(await readdir(join(dir, 'data')), ['queue.json']);

    const write = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(write.code, 0, write.stderr);
    assert.match(write.stdout, /removed 2 entries .*\(q-new, q-dup\)/);
    assert.deepEqual(await queueIds(queueFile), ['q-keep']);
    assert.deepEqual(await readdir(join(dir, 'data')), ['queue.json'], 'no lock file is left behind');

    // A rerun finds only duplicates and nothing to remove: the queue file is not rewritten.
    const after = await readFile(queueFile, 'utf8');
    const again = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(again.code, 1, 'nothing new to create');
    assert.equal(await readFile(queueFile, 'utf8'), after);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('CLI: a queue another helper holds is left alone, and a rerun finishes the cleanup', async () => {
  const dir = await tempBank();
  try {
    const env = { RECIPE_BANK_DIR: dir };
    const queueFile = join(dir, 'data', 'queue.json');
    await writeFile(queueFile, JSON.stringify([queueRow('q-locked', 50)], null, 2) + '\n');
    const lock = `${queueFile}.agent.tmp`; // scripts/queue.mjs updateQueueFile's lock
    await writeFile(lock, '');
    const file = join(dir, 'locked-pack.json');
    await writeFile(file, serializePack(exportPack([makeRecipe('locked-import', 50)])));

    const first = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(first.code, 1, 'the queue could not be updated');
    assert.match(first.stdout, /✓ recipes\/locked-import\.json/);
    assert.match(first.stderr, /queue\.json could not be updated[\s\S]*EEXIST/);
    assert.deepEqual(await queueIds(queueFile), ['q-locked']);

    await rm(lock);
    const retry = await runScript('pack.mjs', ['import', file, '--write'], env);
    assert.equal(retry.code, 1, 'nothing new to create');
    assert.match(retry.stdout, /removed 1 entry .*\(q-locked\)/);
    assert.deepEqual(await queueIds(queueFile), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- the server's chosen positions ----------

test('the server looks chosen positions up in a Set, not in a list scanned once per recipe', () => {
  assert.doesNotMatch(readFileSync(join(ROOT, 'server.mjs'), 'utf8'), /include\.includes\(/);
});
