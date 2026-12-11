// A Node.js older than 20.11 has no import.meta.dirname, so the scripts stopped with a TypeError about a "paths[0]"
// argument. Some current Linux distributions still package Node 18. The hook below takes import.meta.dirname
// away from every file, as such a version does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { ROOT } from './helpers/bank.mjs';

const OLD_NODE = `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.startsWith('file:') || result.source == null) return result;
  return { ...result, source: Buffer.from(result.source).toString().replaceAll('import.meta.dirname', 'undefined') };
} });`)}`;

for (const [script, ...args] of [
  ['server.mjs'], ['scripts/validate.mjs'], ['scripts/migrate.mjs'], ['scripts/queue.mjs', 'next'],
  ['scripts/pack.mjs', 'export', '--all'], ['scripts/build-static.mjs'], ['scripts/serve-site.mjs'],
  ['scripts/capture.mjs', '--dry-run', 'https://youtu.be/mhNQ8y5ud0A'],
  ['scripts/build-site-data.mjs'], ['scripts/sync-site.mjs', '--check'], ['scripts/stage-site.mjs'],
]) {
  test(`${script} on a Node.js that is too old says which version it needs`, async () => {
    const r = await promisify(execFile)(process.execPath, ['--import', OLD_NODE, join(ROOT, script), ...args])
      .then(() => ({ code: 0, stderr: '' }), (e) => e);
    assert.equal(r.code, 1);
    assert.equal(r.stderr, `Recipe Bank needs Node.js 22 or newer, and this is ${process.versions.node}. `
      + 'Install a newer one (https://nodejs.org) and run the command again.\n');
  });
}
