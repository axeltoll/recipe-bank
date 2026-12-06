// scripts/serve-site.mjs (npm run site): a symlink inside the site folder must not serve a file from outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSiteServer } from '../scripts/serve-site.mjs';

test('the preview server does not follow a symlink out of the site folder', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-site-root-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'site');
  const outside = join(dir, 'outside');
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(root, 'index.html'), 'home page');
  await writeFile(join(root, '404.html'), 'not found page');
  await writeFile(join(outside, 'secret.txt'), 'secret');
  await writeFile(join(outside, 'index.html'), 'secret index');
  await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'));
  await symlink(outside, join(root, 'folder'));
  await symlink(join(root, 'index.html'), join(root, 'alias.html'));

  const server = createSiteServer(root);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.text() };
  };
  assert.deepEqual(await get('/'), { status: 200, body: 'home page' });
  assert.deepEqual(await get('/alias.html'), { status: 200, body: 'home page' }, 'a link that stays inside still works');
  assert.deepEqual(await get('/leak.txt'), { status: 404, body: 'not found page' });
  assert.deepEqual(await get('/folder/secret.txt'), { status: 404, body: 'not found page' });
  assert.deepEqual(await get('/folder/'), { status: 404, body: 'not found page' });
});
