// Audit of recipe packs as an untrusted boundary (14 Dec): a pack recipe that passes validateRecipe but not the
// JSON Schema that `npm run validate` and `npm test` apply, and bidi marks that made the previewed title differ
// from the saved one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PACK_FORMAT, PACK_VERSION, exportPack, planImport, readPack, serializePack } from '../lib/pack.mjs';
import { validateRecipe } from '../lib/recipe.mjs';
import { validateSchema } from '../lib/json-schema.mjs';
import { createApp } from '../server.mjs';
import { makeRecipe, tempBank, runScript, ROOT } from './helpers/bank.mjs';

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
  const raw = makeRecipe('alpha', 1, { title: 'Safe‏ title‎ ؜end' });
  const [item] = planImport(wrap([raw], { title: 'P‏ack' })).items;
  assert.equal(item.status, 'new');
  assert.equal(item.recipe.title, item.title, 'file title is the previewed title');
  assert.equal(item.title, 'Safe title end');
  assert.doesNotMatch(readPack(wrap([raw], { title: 'P‏ack' })).title, /[؜‎‏]/);
});
