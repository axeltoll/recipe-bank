// The site scripts (npm run site, site:data, site:sync) only do their work when run as the entry script.
// The guard must hold for a relative path, an absolute one and a symlink, and stay quiet on import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMain } from '../scripts/is-main.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SCRIPTS = ['build-site-data.mjs', 'serve-site.mjs', 'sync-site.mjs'];

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-is-main-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('isMain matches the entry script by absolute path, relative path and symlink', async (t) => {
  const dir = await scratch(t);
  const file = join(dir, 'script.mjs');
  await writeFile(file, '');
  const link = join(dir, 'link.mjs');
  await symlink(file, link);
  const url = pathToFileURL(file).href;
  assert.equal(isMain(url, file), true);
  assert.equal(isMain(url, relative(process.cwd(), file)), true);
  assert.equal(isMain(url, link), true, 'a symlink to the script is still the script');
  assert.equal(isMain(url, join(dir, 'other.mjs')), false);
  assert.equal(isMain(url, undefined), false, 'no entry script (a REPL or node -e)');
});

test('a script started through a symlink runs its main block', async (t) => {
  const dir = await scratch(t);
  const file = join(dir, 'script.mjs');
  await writeFile(file, `import { isMain } from ${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'is-main.mjs')).href)};
console.log(isMain(import.meta.url) ? 'main' : 'imported');
`);
  await symlink(file, join(dir, 'link.mjs'));
  const run = (entry) => new Promise((ok, fail) => {
    const child = spawn(process.execPath, [entry], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('error', fail);
    child.on('close', () => ok(out.trim())); // 'close': the pipe may still hold the line when the process exits
  });
  assert.equal(await run('script.mjs'), 'main');
  assert.equal(await run('link.mjs'), 'main');
});

test('every site script guards its main block with isMain', async () => {
  for (const name of SCRIPTS) {
    const src = await readFile(join(ROOT, 'scripts', name), 'utf8');
    assert.match(src, /^if \(isMain\(import\.meta\.url\)\) \{$/m, `${name} uses isMain`);
    assert.doesNotMatch(src, /process\.argv\[1\] === import\.meta\.filename/, `${name} has no path-string guard`);
  }
});

/** Starts a server script and resolves with the first line it prints, or with what it printed when it exits. */
function firstLine(t, file, env) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  // A slow start is not a failure, so only a server that never prints a line runs into the long limit.
  return new Promise((ok) => {
    let out = '';
    const timer = setTimeout(() => ok(out), 60_000);
    child.stdout.on('data', (c) => { out += c; if (out.includes('\n')) { clearTimeout(timer); ok(out); } });
    child.on('close', () => { clearTimeout(timer); ok(out); }); // an early exit still delivers what it printed
  });
}

test('npm run site, started through a symlink, listens', async (t) => {
  const link = join(await scratch(t), 'serve-site.mjs');
  await symlink(join(ROOT, 'scripts', 'serve-site.mjs'), link);
  assert.match(await firstLine(t, link, { SITE_PORT: '0' }), /Recipe Bank site/);
});

// The other tests import the server; only this one runs it as `npm start` does.
test('npm start listens on this machine only and says where', async (t) => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.start, 'node server.mjs');
  const env = { PORT: '0', HOST: undefined, RECIPE_BANK_DIR: await scratch(t) };
  assert.match(await firstLine(t, join(ROOT, 'server.mjs'), env), /^Recipe Bank → http:\/\/127\.0\.0\.1:[1-9]\d*\n$/);
});

test('the dashboard server, started through a symlinked folder, listens', async (t) => {
  const dir = await scratch(t);
  await symlink(ROOT, join(dir, 'bank'));
  const env = { PORT: '0', HOST: undefined, RECIPE_BANK_DIR: dir };
  assert.match(await firstLine(t, join(dir, 'bank', 'server.mjs'), env), /^Recipe Bank → /);
});

// The CLI scripts must also run their main block when started through a symlink, not do nothing and exit 0.
// build-static would write dist/, so its fs `mkdir` (its first write: the temporary folder it builds in) and `rm`
// are swapped for ones that throw: a started build then exits 1 with that message, and nothing is written.
const STOP_BUILD = `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
fs.mkdir = fs.rm = async () => { throw new Error('build started'); };
syncBuiltinESMExports();`)}`;

test('the CLI scripts run their main block when started through a symlink', async (t) => {
  const dir = await scratch(t);
  const run = async (name, args = [], nodeArgs = []) => {
    const link = join(dir, name);
    await symlink(join(ROOT, 'scripts', name), link);
    return new Promise((ok, fail) => {
      const child = spawn(process.execPath, [...nodeArgs, link, ...args], { cwd: dir, env: { ...process.env, RECIPE_BANK_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { out += c; });
      child.on('error', fail);
      // 'close', not 'exit': the pipes may still hold the last output when the process exits.
      child.on('close', (code) => ok({ code, out }));
    });
  };
  const queue = await run('queue.mjs', ['no-such-command']);
  assert.equal(queue.code, 1, queue.out);
  assert.match(queue.out, /Usage: node scripts\/queue\.mjs/);
  const capture = await run('capture.mjs');
  assert.equal(capture.code, 1, capture.out);
  assert.match(capture.out, /Usage: node scripts\/capture\.mjs/);
  const doctor = await run('doctor.mjs', ['--json']);
  assert.ok(JSON.parse(doctor.out).node, doctor.out);
  const build = await run('build-static.mjs', [], ['--import', STOP_BUILD]);
  assert.equal(build.code, 1, build.out);
  assert.match(build.out, /build started/);
});
