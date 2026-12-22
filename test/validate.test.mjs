// scripts/validate.mjs: contract + JSON Schema, text and --json output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { filterRecipes } from '../lib/filter.mjs';
import { makeRecipe, tempBank, runScript } from './helpers/bank.mjs';

test('the repository validates, in --json mode too', async () => {
  const r = await runScript('validate.mjs', ['--json']);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.ok, true);
  assert.ok(report.recipes > 0);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.warnings.filter((w) => /is filler/.test(JSON.stringify(w))), [], 'no card has an amount that is only "some"');
});

test('schema problems are reported once the contract passes; --json lists everything', async () => {
  const alpha = makeRecipe('alpha', 1);
  const beta = makeRecipe('beta', 2, { creator: { name: 'B', handle: 'nohandle' } });
  const gamma = makeRecipe('gamma', 3, { status: 'draft', creator: { name: 'C', handle: 'nohandle' } });
  const dir = await tempBank([alpha, beta, gamma]);
  await writeFile(join(dir, 'data', 'queue.json'), JSON.stringify([{ id: 'q1', video: alpha.video, status: 'queued' }]));
  const env = { RECIPE_BANK_DIR: dir };
  try {
    let r = await runScript('validate.mjs', ['--json'], env);
    assert.equal(r.code, 1);
    const report = JSON.parse(r.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.recipes, 3);
    assert.equal(report.queue, 1);
    const by = (file) => report.problems.filter((p) => p.where === file).map((p) => p.message);
    assert.deepEqual(by('alpha.json'), []);
    assert.equal(by('beta.json').length, 1);
    assert.match(by('beta.json')[0], /^schema: creator\.handle: must match/);
    assert.ok(by('gamma.json').some((m) => m.startsWith('status must be one of')));
    assert.ok(!by('gamma.json').some((m) => m.startsWith('schema:')), 'no duplicate schema report for a contract failure');
    assert.deepEqual(report.warnings.map((w) => w.where), ['data/queue.json[0]']);
    assert.match(report.warnings[0].message, /already analyzed as alpha\.json/);

    r = await runScript('validate.mjs', [], env);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /✗ beta\.json: schema: creator\.handle/);
    assert.match(r.stderr, /problem\(s\)\./);

    r = await runScript('validate.mjs', ['--yaml'], env);
    assert.equal(r.code, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// scripts/queue.mjs refuses a queue with a missing or repeated id and says to run npm run validate, so the
// validator must name those entries too.
test('queue entries need an id, and no two may share one', async () => {
  const dir = await tempBank([]);
  const entry = (id, n) => ({ id, video: makeRecipe('x', n).video, status: 'queued' });
  await writeFile(join(dir, 'data', 'queue.json'), JSON.stringify([entry('q1', 1), entry('q1', 2), entry('', 3), entry('q2', 4)]));
  try {
    const r = await runScript('validate.mjs', ['--json'], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 1, r.stdout + r.stderr);
    const report = JSON.parse(r.stdout);
    assert.deepEqual(report.problems, [
      { where: 'data/queue.json[1]', message: 'id "q1" is also used by data/queue.json[0]' },
      { where: 'data/queue.json[2]', message: 'id is required' },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a field the validator cannot print fails that file only; the rest and the --json report still come out', async () => {
  const good = makeRecipe('good-one', 1);
  const dir = await tempBank([good]);
  // `{"toString": 1}` throws as soon as it is put in a message or a regular expression.
  await writeFile(join(dir, 'recipes', 'bad-one.json'), JSON.stringify({ ...makeRecipe('bad-one', 2), id: { toString: 1 }, video: { platform: { toString: 1 }, id: { toString: 1 } } }));
  await writeFile(join(dir, 'data', 'queue.json'), JSON.stringify([{ id: 'q1', video: good.video, status: 'queued' }]));
  try {
    const r = await runScript('validate.mjs', ['--json'], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 1, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(report.recipes, 2);
    const by = (file) => report.problems.filter((p) => p.where === file).map((p) => p.message);
    assert.ok(by('bad-one.json').some((m) => m.startsWith('id ')), JSON.stringify(report.problems));
    assert.deepEqual(by('good-one.json'), []);
    assert.match(report.warnings[0]?.message ?? '', /already analyzed as good-one\.json/, 'the queue scan still ran');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// The contract allows "chicken " and "quick ", but the filter trims what the reader picked, so the chip of such a key
// or tag finds no recipe. A warning, not a problem: the file stays valid.
test('an ingredient key or tag with whitespace at either end is a warning that names it', async () => {
  const padded = makeRecipe('padded', 1, { tags: ['quick ', 'air fryer', 'batch\t'] });
  padded.components[0].ingredients[0].key = ' egg';
  assert.equal(filterRecipes([padded], { keys: [' egg'] }).length, 0, 'the reason for the warning');
  assert.equal(filterRecipes([padded], { tags: ['quick '] }).length, 0, 'the reason for the warning');
  const dir = await tempBank([padded, makeRecipe('clean', 2)]);
  try {
    const r = await runScript('validate.mjs', ['--json'], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).warnings, [
      { where: 'padded.json', message: 'ingredient key " egg" starts or ends with whitespace, so the ingredient filter never finds it' },
      { where: 'padded.json', message: 'tag "quick " starts or ends with whitespace, so the tag filter never finds it' },
      { where: 'padded.json', message: 'tag "batch\\t" starts or ends with whitespace, so the tag filter never finds it' },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// CLAUDE.md, rule 1: vague filler like "some" counts as unstated. Only the bare word is flagged: "a little bit",
// "a good amount" and "to taste" are creators' own words and stay. A warning, not a problem: the file stays valid.
test('an amount that is only "some", with a stated basis, is a warning that names the ingredient', async () => {
  const filler = makeRecipe('filler', 1);
  filler.components[0].ingredients.push(
    { item: 'Butter', key: 'butter', amount: 'some', basis: 'spoken' },
    { item: 'Parsley', key: 'parsley', amount: ' Some ', basis: 'on-screen' },
    { item: 'Olive oil', key: 'olive oil', amount: 'some olive oil', basis: 'spoken' },
    { item: 'Black pepper', key: 'black pepper', amount: 'to taste', basis: 'spoken' },
  );
  filler.components.push({
    name: 'To serve',
    ingredients: [
      { item: 'Butter', key: 'butter', amount: 'a little bit', basis: 'spoken' },
      { item: 'Salt', key: 'salt', amount: 'a good amount', basis: 'description' },
      { item: 'Lemon', key: 'lemon', amount: 'SOME', basis: 'description' },
    ],
    steps: [{ text: 'Serve.' }],
  });
  const dir = await tempBank([filler, makeRecipe('clean', 2)]);
  try {
    const r = await runScript('validate.mjs', ['--json'], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).warnings, [
      { where: 'filler.json', message: 'Main / Butter: amount "some" is filler; use amount null and basis "unstated"' },
      { where: 'filler.json', message: 'Main / Parsley: amount " Some " is filler; use amount null and basis "unstated"' },
      { where: 'filler.json', message: 'To serve / Lemon: amount "SOME" is filler; use amount null and basis "unstated"' },
    ]);
    const text = await runScript('validate.mjs', [], { RECIPE_BANK_DIR: dir });
    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stderr, /! filler\.json: Main \/ Butter: amount "some" is filler/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the filler warning walks a malformed file without throwing; the contract still reports it', async () => {
  const dir = await tempBank([makeRecipe('good-one', 1)]);
  const bad = { ...makeRecipe('bad-one', 2), components: [null, { name: { toString: 1 }, ingredients: [null, { item: 7, amount: 'some', basis: 'spoken' }] }] };
  await writeFile(join(dir, 'recipes', 'bad-one.json'), JSON.stringify(bad));
  try {
    const r = await runScript('validate.mjs', ['--json'], { RECIPE_BANK_DIR: dir });
    assert.equal(r.code, 1, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.ok(report.problems.some((p) => p.where === 'bad-one.json'), JSON.stringify(report.problems));
    assert.deepEqual(report.warnings.filter((w) => /filler/.test(w.message)), [
      { where: 'bad-one.json', message: '{"toString":1} / 7: amount "some" is filler; use amount null and basis "unstated"' },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
