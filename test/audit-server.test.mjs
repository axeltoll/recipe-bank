// server.mjs and scripts/pack.mjs at their edges: each test pins one case that once went wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { createHandler, writeRefusal, hostRefusal, allowedHosts } from '../server.mjs';
import { parseVideoUrl } from '../lib/video.mjs';
import { exportPack, serializePack } from '../lib/pack.mjs';
import { captureMain } from '../scripts/capture.mjs';
import { readPackFile } from '../scripts/pack-file.mjs';
import { buildStatic } from '../scripts/build-static.mjs';
import { makeRecipe, tempBank, runScript, ROOT, recipeText } from './helpers/bank.mjs';

async function call(handle, method, path, body) {
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  Object.assign(req, { method, url: path, headers: { 'content-type': 'application/json' } });
  const res = {
    setHeader() {},
    writeHead(status) { this.status = status; },
    end(raw) { this.body = JSON.parse(raw); },
  };
  await handle(req, res);
  return res;
}

const SHORT = 'https://fb.watch/AbC123/';
const RESOLVED = parseVideoUrl('https://www.facebook.com/reel/12345/');

test('a short link queued while it could not be resolved is a 409 when it resolves on a later try', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  let resolves = false;
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => (resolves && v ? RESOLVED : v) });
  assert.equal((await call(handle, 'POST', '/api/queue', { url: SHORT })).status, 201, 'provider unreachable: short link kept');
  resolves = true;
  const again = await call(handle, 'POST', '/api/queue', { url: SHORT });
  assert.equal(again.status, 409, 'the same link pasted again is the same queue entry');
  assert.equal(JSON.parse(await readFile(join(dir, 'data', 'queue.json'), 'utf8')).length, 1);
});

test('a short link that is a recipe in the bank is a 409 even when it now resolves', async (t) => {
  const recipe = makeRecipe('short-link', 1, { video: parseVideoUrl(SHORT) });
  const dir = await tempBank([recipe]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => (v ? RESOLVED : v) });
  const res = await call(handle, 'POST', '/api/queue', { url: SHORT });
  assert.equal(res.status, 409);
  assert.equal(res.body.recipeId, 'short-link');
});

test('RECIPE_BANK_HOSTS takes an IPv6 address written as HOST takes it', () => {
  const json = { 'content-type': 'application/json' };
  for (const listed of ['fd7a:115c:a1e0::1', 'FD7A:115C:A1E0::1', '[fd7a:115c:a1e0::1]', 'fd7a:115c:a1e0:0:0:0:0:1']) {
    const hosts = allowedHosts({ RECIPE_BANK_HOSTS: listed });
    for (const host of ['[fd7a:115c:a1e0::1]:4780', '[fd7a:115c:a1e0::1]']) {
      assert.equal(hostRefusal({ host }, { hosts, peer: 'fd7a:115c:a1e0::2' }), null, `${listed} → ${host}`);
      assert.equal(writeRefusal({ ...json, host, origin: `http://${host}` }, { hosts, peer: 'fd7a:115c:a1e0::2' }), null, `${listed} → ${host}`);
    }
    assert.equal(hostRefusal({ host: '[fd7a:115c:a1e0::9]:4780' }, { hosts })?.status, 403, 'another address stays refused');
  }
  assert.deepEqual(allowedHosts({ HOST: 'fd7a:115c:a1e0:0:0:0:0:1' }), ['[fd7a:115c:a1e0::1]'], 'HOST in the long form too');
});

test('a wildcard HOST adds no name, however it is written', () => {
  for (const HOST of ['0.0.0.0', '0', '::', '[::]', '::0', '0:0:0:0:0:0:0:0', '[0:0:0:0:0:0:0:0]']) {
    assert.deepEqual(allowedHosts({ HOST }), [], HOST);
  }
  assert.deepEqual(allowedHosts({ HOST: '::', RECIPE_BANK_HOSTS: 'box.local' }), ['box.local'], 'listed names stay');
});

test('packs import --write: a recipe whose id is too long for a file name is reported, the others are still created', async (t) => {
  const long = 'a'.repeat(300);
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'pack.json');
  await writeFile(file, serializePack(exportPack([makeRecipe(long, 1), makeRecipe('beta', 2)], { title: 'Two' })));
  const { code, stdout, stderr } = await runScript('pack.mjs', ['import', file, '--write'], { RECIPE_BANK_DIR: dir });
  assert.equal(code, 1, 'fewer files than planned');
  assert.deepEqual(await readdir(join(dir, 'recipes')), ['beta.json']);
  assert.match(stdout, /✓ recipes\/beta\.json/);
  assert.match(stderr, /too long for a file name/);
  assert.doesNotMatch(stderr, /\n\s+at /, 'no stack trace');
});

test('packs import reads a pack file saved with a UTF-8 byte order mark, as the dashboard does', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'pack.json');
  const text = serializePack(exportPack([makeRecipe('alpha', 1)], { title: 'One' }));
  await writeFile(file, `\uFEFF${text}`);
  // The dashboard reads the file with Blob.text(), whose UTF-8 decoding drops the mark.
  assert.equal(await new Blob([await readFile(file)]).text(), text);
  assert.equal(await readPackFile(file), text);
  const { code, stdout } = await runScript('pack.mjs', ['import', file], { RECIPE_BANK_DIR: dir });
  assert.equal(code, 0);
  assert.match(stdout, /\+ new {8}alpha/);
});

// A null left in data/queue.json by a hand edit broke every queue route with a bare "Server error";
// a queue that is not a list already got a message that names the file.
test('a queue file holding an entry that is not an object gives the clear queue error, not a server error', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const broken = '[null]\n';
  await writeFile(join(dir, 'data', 'queue.json'), broken);
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => v });
  for (const [method, path, body] of [
    ['GET', '/api/queue'],
    ['POST', '/api/queue', { url: 'https://youtu.be/testvideo05' }],
    ['DELETE', '/api/queue/some-entry'],
  ]) {
    const res = await call(handle, method, path, body);
    assert.equal(res.status, 409, `${method} ${path}`);
    assert.match(res.body.error, /queue\.json must be a JSON list/, `${method} ${path}`);
  }
  assert.equal(await readFile(join(dir, 'data', 'queue.json'), 'utf8'), broken, 'the file is left for the person to fix');
});

// The build copied public/ and lib/ whole, so an editor's swap file (which holds the user name, the
// machine name and the file's full path), a backup or a .env next to the dashboard files went out with `npm run deploy`.
test('the static build leaves out dotfiles, editor backups and temp files found in the dashboard folder', async (t) => {
  const bank = await tempBank([makeRecipe('stray-files', 1)]);
  const work = await mkdtemp(join(tmpdir(), 'recipe-bank-stray-'));
  t.after(() => Promise.all([rm(bank, { recursive: true, force: true }), rm(work, { recursive: true, force: true })]));
  const pub = join(work, 'public');
  await mkdir(join(pub, 'features'), { recursive: true });
  await writeFile(join(pub, 'index.html'), '<!doctype html>\n<html lang="en"><body></body></html>\n');
  await writeFile(join(pub, 'app.js'), '');
  await writeFile(join(pub, 'features', 'today.mjs'), '');
  const stray = ['.index.html.swp', '.DS_Store', '.env', 'app.js~', 'app.js.4242.tmp', 'features/.notes', 'features/today.mjs~'];
  for (const name of stray) await writeFile(join(pub, name), 'private');
  const out = join(work, 'dist');
  await buildStatic({ outDir: out, dataDir: bank, publicDir: pub });
  const files = (await readdir(out, { recursive: true })).map((f) => f.split(sep).join('/'));
  for (const kept of ['index.html', 'app.js', 'features/today.mjs', 'lib/video.mjs', 'api/recipes.json']) assert.ok(files.includes(kept), kept);
  for (const name of stray) assert.ok(!files.includes(name), `${name} must not be published`);
  assert.deepEqual(files.filter((f) => /(^|\/)\.|~$|\.tmp$/.test(f)), [], 'nothing hidden, backed up or temporary');
});

// POST /api/recipes checked for <id>.json with a readdir, then wrote with a rename, which replaces a
// file that another writer (an analysis agent) created in between. The preload creates the file just before the
// server links its finished temp file into place, as in that race; a write that renames never meets it.
async function postWithPreload(dir, recipe, env) {
  const code = `
    const { Readable } = await import('node:stream');
    const { createHandler } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'server.mjs')).href)});
    const handle = createHandler({ dataDir: ${JSON.stringify(dir)}, oembed: null, hosts: [], resolve: async (v) => v });
    const req = Readable.from([${JSON.stringify(JSON.stringify(recipe))}]);
    Object.assign(req, { method: 'POST', url: '/api/recipes', headers: { 'content-type': 'application/json' } });
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(raw) { this.body = JSON.parse(raw); } };
    await handle(req, res);
    console.log(JSON.stringify({ status: res.status, body: res.body }));`;
  const preload = join(import.meta.dirname, 'helpers', 'race-create.mjs');
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', preload, '--input-type=module', '-e', code], {
    env: { ...process.env, ...env },
  });
  return JSON.parse(stdout);
}

test('POST /api/recipes never replaces a recipe file another writer creates after its check: 409, their file kept', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { status, body } = await postWithPreload(dir, makeRecipe('raced', 1), { RACE_CREATE: '1' });
  assert.equal(status, 409);
  assert.equal(body.recipeId, 'raced');
  assert.equal(body.error, 'A recipe with the id "raced" already exists.');
  assert.equal(await readFile(join(dir, 'recipes', 'raced.json'), 'utf8'), '{"written":"by someone else"}\n');
  assert.deepEqual(await readdir(join(dir, 'recipes')), ['raced.json'], 'no temp file left behind');
});

// A data folder on an exFAT disk or a phone's storage: link() is refused there, with a code that differs per system.
test('POST /api/recipes saves in a data folder whose file system has no hard links, whatever code it gives', async (t) => {
  for (const code of ['EISDIR', 'EACCES']) {
    const dir = await tempBank();
    t.after(() => rm(dir, { recursive: true, force: true }));
    const recipe = makeRecipe('no-links', 1);
    const { status, body } = await postWithPreload(dir, recipe, { LINK_REFUSED: code });
    assert.equal(status, 201, `${code}: ${JSON.stringify(body)}`);
    assert.equal(await readFile(join(dir, 'recipes', 'no-links.json'), 'utf8'), recipeText(recipe), code);
    assert.deepEqual(await readdir(join(dir, 'recipes')), ['no-links.json'], `${code}: no temp file left behind`);
  }
});

test('an Instagram share link is refused with what to do instead, by the server and by the capture script', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => v });
  const url = 'https://www.instagram.com/share/reel/BAxyz_123/';
  const answer = await call(handle, 'POST', '/api/queue', { url });
  assert.equal(answer.status, 400);
  assert.match(answer.body.error, /Instagram share link.*Open it and copy the address of the post/);
  const said = [];
  assert.equal(await captureMain(['--dry-run', url], { lookup: () => null, run: assert.fail, log: () => {}, error: (m) => said.push(m) }), 1);
  assert.deepEqual(said, [answer.body.error]);
});

// A page whose host has an underscore could be queued but not saved: the queue asks the parser, the save also asks the
// JSON Schema, whose host pattern had no underscore.
test('a web page on a host with an underscore can be queued and then saved', async (t) => {
  const dir = await tempBank();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => v });
  const queued = await call(handle, 'POST', '/api/queue', { url: 'https://my_kitchen.example.com/curry', allowWeb: true });
  assert.equal(queued.status, 201);
  const { video } = queued.body.entry;
  const saved = await call(handle, 'POST', '/api/recipes', makeRecipe('underscore-host', 1, { video }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.dequeued, [queued.body.entry.id]);
});

// POST and PUT ran validateRecipe only, so the editor could save a recipe that the JSON Schema refuses
// and `npm run validate` then fails on (a handle without @, serves as a number, nutrition without per and basis).
test('POST and PUT /api/recipes refuse a recipe the JSON Schema refuses, with 400 {error, problems}, and write nothing', async (t) => {
  const saved = makeRecipe('schema-saved', 1);
  const dir = await tempBank([saved]);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handle = createHandler({ dataDir: dir, oembed: null, hosts: [], resolve: async (v) => v });

  const handleless = makeRecipe('schema-new', 2, { creator: { name: 'A creator', handle: 'creator' } });
  const post = await call(handle, 'POST', '/api/recipes', handleless);
  assert.equal(post.status, 400);
  assert.equal(post.body.error, 'The recipe does not match the contract.');
  assert.ok(post.body.problems.some((p) => /^schema: .*creator.*handle/.test(p)), post.body.problems.join('\n'));
  assert.deepEqual(await readdir(join(dir, 'recipes')), ['schema-saved.json'], 'POST wrote nothing');

  const counted = { ...saved, serves: 4, nutrition: { calories: 500 } };
  const put = await call(handle, 'PUT', '/api/recipes/schema-saved', counted);
  assert.equal(put.status, 400);
  assert.equal(put.body.error, 'The recipe does not match the contract.');
  assert.ok(put.body.problems.some((p) => /^schema: .*serves/.test(p)), put.body.problems.join('\n'));
  assert.ok(put.body.problems.some((p) => /^schema: .*nutrition/.test(p)), put.body.problems.join('\n'));
  assert.equal(await readFile(join(dir, 'recipes', 'schema-saved.json'), 'utf8'), recipeText(saved), 'PUT left the file alone');
});
