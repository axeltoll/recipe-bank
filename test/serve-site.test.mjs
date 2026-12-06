// scripts/serve-site.mjs (npm run site): a symlink inside the site folder must not serve a file from outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSiteServer, resolveSitePath } from '../scripts/serve-site.mjs';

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

test('the preview server takes a relative site folder or one with a trailing slash', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-site-root-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'site');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), 'home page');
  // relative() gives a normalised path; a './'-prefixed one is not, and is how a person types it. When the
  // temporary folder is on another drive than the working folder (Windows), relative() gives an absolute path
  // and there is no relative form to try.
  const rel = relative(process.cwd(), root);
  for (const given of [`${root}/`, ...(isAbsolute(rel) ? [] : [rel, `./${rel}`])]) {
    const server = createSiteServer(given);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
      assert.deepEqual({ status: res.status, body: await res.text() }, { status: 200, body: 'home page' }, given);
    } finally {
      await new Promise((ok) => server.close(ok));
    }
  }
});

test('resolveSitePath resolves its root, so a relative root or a trailing slash still maps paths inside it', () => {
  for (const root of ['./site', 'site/', './site/', 'site', resolve('site') + '/']) {
    assert.equal(resolveSitePath('/', root), resolve('site', 'index.html'), root);
    assert.equal(resolveSitePath('/docs/a.html', root), resolve('site', 'docs', 'a.html'), root);
    assert.equal(resolveSitePath('/docs/', root), resolve('site', 'docs', 'index.html'), root);
    assert.equal(resolveSitePath('/../secret.txt', root), null, root);
    assert.equal(resolveSitePath('/%2e%2e/secret.txt', root), null, root);
    assert.equal(resolveSitePath('/../site-other/a.html', root), null, 'a sibling folder whose name starts the same');
  }
});
