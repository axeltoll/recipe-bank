// Request handling that must hold for every client: a body whose multi-byte characters straddle two chunks, a
// request target that URL parsing rejects, and the Host check on reads (DNS rebinding). Handler-level calls feed
// exact chunks; socket calls show the real server keeps running.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createHandler, createFileOnce, hostRefusal } from '../server.mjs';
import { exportPack, MAX_PACK_CHARS } from '../lib/pack.mjs';
import { makeRecipe, tempBank } from './helpers/bank.mjs';

const JSON_TYPE = { 'content-type': 'application/json' };

let dir, server, port, handle;

before(async () => {
  dir = await tempBank([makeRecipe('alpha', 1)]);
  const options = { dataDir: dir, oembed: null, resolve: async (video) => video, hosts: [] };
  handle = createHandler(options);
  server = createApp(options);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((ok) => server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

/** Calls the handler directly with the body as exactly these chunks (Buffers), so no socket can merge them. */
function call({ method = 'POST', url, headers = {}, chunks = [], remoteAddress }) {
  return new Promise((ok) => {
    const req = Object.assign(Readable.from(chunks), { method, url, headers, socket: { remoteAddress } });
    const res = {
      writeHead(status) { this.status = status; },
      setHeader() {},
      end(text) { ok({ status: this.status, json: text ? JSON.parse(text) : null }); },
    };
    handle(req, res);
  });
}

/** A raw HTTP/1.1 request line, sent as written (no client normalises the target). */
function raw(target, host = '127.0.0.1') {
  return new Promise((ok, fail) => {
    const sock = connect(port, '127.0.0.1', () => sock.end(`GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    let text = '';
    sock.setEncoding('utf8');
    sock.on('data', (c) => { text += c; });
    sock.on('end', () => ok(text));
    sock.on('error', fail);
  });
}

function get(path, headers = {}) {
  return new Promise((ok, fail) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'GET', path, headers }, (res) => {
      res.resume();
      res.on('end', () => ok(res.statusCode));
    });
    req.on('error', fail);
    req.end();
  });
}

test('a multi-byte character split across two chunks is saved intact', async () => {
  const recipe = makeRecipe('split-half', 2);
  recipe.components[0].ingredients[0] = { item: 'Flour', key: 'flour', amount: '1½ cups', basis: 'spoken' };
  const body = Buffer.from(JSON.stringify(recipe));
  const at = body.indexOf(Buffer.from('½')) + 1; // between the two bytes of ½ (C2 BD)
  assert.ok(at > 0);
  const res = await call({ url: '/api/recipes', headers: JSON_TYPE, chunks: [body.subarray(0, at), body.subarray(at)] });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const saved = JSON.parse(await readFile(join(dir, 'recipes', 'split-half.json'), 'utf8'));
  assert.equal(saved.components[0].ingredients[0].amount, '1½ cups');
});

test('the body limit counts bytes, not characters', async () => {
  // 4,000 three-byte characters: 4,000 UTF-16 units, about 12,000 bytes, over the 10,000-byte queue limit.
  const body = Buffer.from(JSON.stringify({ url: 'https://youtu.be/BBBBBBBBBBB', note: '盐'.repeat(4000) }));
  const res = await call({ url: '/api/queue', headers: JSON_TYPE, chunks: [body] });
  assert.equal(res.status, 413);
});

test('GET // answers 400, and the server keeps serving', async () => {
  const direct = await call({ method: 'GET', url: '//' });
  assert.equal(direct.status, 400);
  assert.equal(direct.json.error, 'Bad request path');

  const answer = await raw('//');
  assert.match(answer, /^HTTP\/1\.1 400 /);
  assert.match(answer, /Bad request path/);
  assert.equal(await get('/api/recipes'), 200, 'still running');
});

test('hostRefusal: loopback or a listed name, and a loopback name only from this machine', () => {
  assert.equal(hostRefusal({ host: '127.0.0.1:4780' }), null);
  assert.equal(hostRefusal({ host: 'localhost:4780' }, { peer: '::1' }), null);
  assert.equal(hostRefusal({}), null, 'tools that send no Host');
  assert.equal(hostRefusal({ host: 'kitchen.lan:4780' }, { hosts: ['kitchen.lan'], peer: '192.168.1.30' }), null);
  assert.equal(hostRefusal({ host: 'evil.example:4780' })?.status, 403);
  assert.equal(hostRefusal({ host: '127.0.0.1.evil.example' })?.status, 403);
  assert.equal(hostRefusal({ host: '127.0.0.1:4780' }, { peer: '192.168.1.30' })?.status, 403);
  assert.equal(hostRefusal({}, { peer: '192.168.1.30' })?.status, 403);
});

test('reads are refused for an unknown Host (DNS rebinding), allowed for loopback', async () => {
  for (const path of ['/api/recipes', '/api/queue']) {
    assert.equal(await get(path, { host: `evil.example:${port}` }), 403, path);
    assert.equal(await get(path, { host: `127.0.0.1:${port}` }), 200, path);
    assert.equal(await get(path, { host: `localhost:${port}` }), 200, path);
  }
  const remote = await call({ method: 'GET', url: '/api/recipes', headers: { host: '127.0.0.1:4780' }, remoteAddress: '192.168.1.30' });
  assert.equal(remote.status, 403, 'another machine cannot read by sending Host: 127.0.0.1');
  // The dashboard page is served as before.
  assert.equal(await get('/', { host: `127.0.0.1:${port}` }), 200);
});

test('a null component, ingredient or step is a 400 with problems, not a server error', async () => {
  const shapes = [
    (r) => { r.components = [null]; },
    (r) => { r.components[0].ingredients = [null]; },
    (r) => { r.components[0].steps = [null]; },
  ];
  for (const [n, shape] of shapes.entries()) {
    const recipe = makeRecipe(`broken-${n}`, 10 + n);
    shape(recipe);
    const body = Buffer.from(JSON.stringify(recipe));
    const created = await call({ url: '/api/recipes', headers: JSON_TYPE, chunks: [body] });
    assert.equal(created.status, 400, `POST, shape ${n}`);
    assert.match(created.json.problems.join('\n'), /not an object/);
    const replaced = await call({ method: 'PUT', url: '/api/recipes/alpha', headers: JSON_TYPE, chunks: [Buffer.from(JSON.stringify({ ...recipe, id: 'alpha' }))] });
    assert.equal(replaced.status, 400, `PUT, shape ${n}`);
  }
  assert.equal(JSON.parse(await readFile(join(dir, 'recipes', 'alpha.json'), 'utf8')).title, 'Recipe alpha', 'unchanged');
});

test('a pack under the character cap imports even when its UTF-8 form is far larger', async () => {
  // Five recipes of 150,000 three-byte characters each: 750,000 characters, well under MAX_PACK_CHARS, but about
  // 2.25 million bytes. Each recipe (about 451,000 bytes) stays under the cap on one recipe (500,000 bytes).
  const ids = Array.from({ length: 5 }, (_, i) => `long-notes-${i + 1}`);
  const pack = exportPack(ids.map((id, i) => makeRecipe(id, 20 + i, { summary: '盐'.repeat(150_000) })));
  const body = Buffer.from(JSON.stringify({ pack }));
  assert.ok(JSON.stringify(pack).length < MAX_PACK_CHARS);
  assert.ok(body.length > MAX_PACK_CHARS + 10_000);
  const res = await call({ url: '/api/packs/import', headers: JSON_TYPE, chunks: [body] });
  assert.equal(res.status, 201, JSON.stringify(res.json)?.slice(0, 200));
  assert.deepEqual(res.json.created, ids);
});

test('createFileOnce: a write that fails part-way leaves no file, and an existing file is never replaced', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'recipe-bank-once-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'pack-recipe.json');
  const text = JSON.stringify(makeRecipe('pack-recipe', 30), null, 2);

  // A full disk: half the text is written, then the write fails.
  const full = async (path, data, options) => {
    await writeFile(path, data.slice(0, data.length / 2), options);
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  };
  await assert.rejects(createFileOnce(file, text, { write: full }), { code: 'ENOSPC' });
  assert.deepEqual(await readdir(folder), [], 'no partial recipe file and no temp file');

  await createFileOnce(file, text);
  assert.equal(await readFile(file, 'utf8'), text);
  await assert.rejects(createFileOnce(file, 'other'), { code: 'EEXIST' });
  assert.equal(await readFile(file, 'utf8'), text, 'unchanged');
  assert.deepEqual(await readdir(folder), ['pack-recipe.json']);
});

test('createFileOnce without hard links: the finished file is moved into place, never written there in part', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-nolink-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const noLink = async () => { throw Object.assign(new Error('not supported'), { code: 'EPERM' }); };
  const file = join(dir, 'alpha.json');
  await createFileOnce(file, '{"id":"alpha"}\n', { linkFile: noLink });
  assert.equal(await readFile(file, 'utf8'), '{"id":"alpha"}\n');
  assert.deepEqual(await readdir(dir), ['alpha.json'], 'no temp file left');
  await assert.rejects(createFileOnce(file, '{"id":"other"}\n', { linkFile: noLink }), { code: 'EEXIST' });
  assert.equal(await readFile(file, 'utf8'), '{"id":"alpha"}\n', 'an existing file is never replaced');
  // A write that fails part-way (disk full) leaves nothing under the final name.
  const full = async (p, text, opts) => { await writeFile(p, text.slice(0, 3), opts); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  await assert.rejects(createFileOnce(join(dir, 'beta.json'), '{"id":"beta"}\n', { write: full, linkFile: noLink }), { code: 'ENOSPC' });
  assert.deepEqual(await readdir(dir), ['alpha.json']);
});

test('createFileOnce: any other refusal to hard-link takes the same safe way round, a real failure does not', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-linkcode-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const refuse = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  // What a file system answers to link() when it has no hard links differs per system.
  const codes = ['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP', 'EISDIR', 'EACCES', 'EINVAL', 'EXDEV', 'EMLINK', 'UNKNOWN'];
  for (const code of codes) {
    const file = join(dir, `${code.toLowerCase()}.json`);
    await createFileOnce(file, '{"id":"ours"}\n', { linkFile: refuse(code) });
    assert.equal(await readFile(file, 'utf8'), '{"id":"ours"}\n', code);
    await assert.rejects(createFileOnce(file, '{"id":"other"}\n', { linkFile: refuse(code) }), { code: 'EEXIST' }, code);
    assert.equal(await readFile(file, 'utf8'), '{"id":"ours"}\n', `${code}: an existing file is never replaced`);
  }
  for (const code of ['EEXIST', 'ENOENT', 'ENOSPC']) {
    await assert.rejects(createFileOnce(join(dir, 'failed.json'), '{}\n', { linkFile: refuse(code) }), { code });
  }
  assert.deepEqual((await readdir(dir)).sort(), codes.map((c) => `${c.toLowerCase()}.json`).sort(), 'no temp file and no empty claim left');
});

test('createFileOnce without hard links: of two writers at once exactly one creates the file, the other gets EEXIST', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-nolink-race-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const noLink = async () => { throw Object.assign(new Error('not supported'), { code: 'EPERM' }); };
  const file = join(dir, 'alpha.json');
  const results = await Promise.allSettled(['{"id":"one"}\n', '{"id":"two"}\n'].map((text) => createFileOnce(file, text, { linkFile: noLink })));
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const won = results.findIndex((r) => r.status === 'fulfilled');
  assert.equal(results[1 - won].reason.code, 'EEXIST');
  assert.equal(await readFile(file, 'utf8'), ['{"id":"one"}\n', '{"id":"two"}\n'][won], 'the winner is never replaced');
  assert.deepEqual(await readdir(dir), ['alpha.json'], 'no temp file left');
  // Another program that creates the file first (an exclusive create, as a command-line import does) also wins.
  const beta = join(dir, 'beta.json');
  const otherWriterFirst = async () => {
    await writeFile(beta, '{"id":"theirs"}\n', { flag: 'wx' });
    throw Object.assign(new Error('not supported'), { code: 'EPERM' });
  };
  await assert.rejects(createFileOnce(beta, '{"id":"ours"}\n', { linkFile: otherWriterFirst }), { code: 'EEXIST' });
  assert.equal(await readFile(beta, 'utf8'), '{"id":"theirs"}\n');
});
