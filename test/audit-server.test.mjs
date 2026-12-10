// Second-opinion audit of server.mjs and scripts/pack.mjs: each test pins one finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHandler } from '../server.mjs';
import { parseVideoUrl } from '../lib/video.mjs';
import { makeRecipe, tempBank } from './helpers/bank.mjs';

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
