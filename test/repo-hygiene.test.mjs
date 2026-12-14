// Repository-level promises: one command for every check, pinned CI actions, and public files written in
// project words (the repository is public; readers cannot know internal process names).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from './helpers/bank.mjs';

test('npm run check runs the tests (with the schema cross-check), the validator and the build, in order', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.check, 'npm test && npm run validate && npm run build');
  assert.match(pkg.scripts.test, /test\/\*\.test\.mjs/, 'the schema test is one of them');
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.deepEqual(pkg.devDependencies ?? {}, {});
});

// The tests start the real server and scripts: with RECIPE_BANK_DIR exported they would work on that person's bank.
test('npm test clears every setting the server and the scripts read, in each test process', async (t) => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'recipe-clean-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const read = new Set();
  for (const file of ['server.mjs', ...(await readdir(join(ROOT, 'scripts'), { recursive: true })).filter((f) => f.endsWith('.mjs')).map((f) => join('scripts', f))]) {
    const src = await readFile(join(ROOT, file), 'utf8');
    for (const [, name] of src.matchAll(/\benv\.((?:RECIPE_BANK|SITE|SMOKE)_[A-Z_]+|PORT|HOST|CHROME_PATH)\b/g)) read.add(name);
  }
  assert.ok(read.has('RECIPE_BANK_DIR') && read.has('PORT'), 'the settings are found');

  // The command of npm test itself, on a test file that reports which settings it can see.
  const probe = join(dir, 'probe.test.mjs');
  await writeFile(probe, `import { test } from 'node:test';
import assert from 'node:assert/strict';
test('settings', () => assert.deepEqual(${JSON.stringify([...read])}.filter((name) => name in process.env), []));
`);
  assert.match(pkg.scripts.test, /^node .*--test "test\/\*\.test\.mjs"$/);
  const args = pkg.scripts.test.replace('"test/*.test.mjs"', '').trim().split(/\s+/).slice(1);
  const env = { ...process.env, ...Object.fromEntries([...read].map((name) => [name, 'from-the-shell'])) };
  delete env.NODE_TEST_CONTEXT; // set by the runner of this test; with it the inner run would report nothing
  const { stdout } = await promisify(execFile)(process.execPath, [...args, probe], { cwd: ROOT, env }).catch((e) => e);
  assert.match(stdout, /pass 1\b/, stdout);
});

// localeCompare follows the locale. npm test clears the LC_ variables and sets LANG (test/helpers/clean-env.mjs) in
// each test file's process, and so for every script and server a test starts. The test file's own Intl keeps the
// locale its process started with: the runner does not run --import itself, so that is the shell's. Only what is
// guaranteed is checked: the variables, and one order in the processes the tests start, whatever the shell has.
// (A test that runs a shell tool that sorts sets LC_ALL=C on that command itself: agent-docs.test.mjs.)
const LOCALE_PROBE = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const WORDS = '["z", "ä", "a", "B", "é", "e"]';
const ORDER = 'JSON.stringify({ locale: new Intl.Collator().resolvedOptions().locale, sorted: ' + WORDS + '.sort((x, y) => x.localeCompare(y)) })';
test('locale', () => {
  const env = ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LC_COLLATE', 'LC_CTYPE', 'LANGUAGE'].map((name) => process.env[name]);
  assert.deepEqual(env, [undefined, undefined, 'en_US.UTF-8', undefined, undefined, undefined]);
  const started = JSON.parse(execFileSync(process.execPath, ['-p', ORDER], { encoding: 'utf8' }));
  const own = { locale: new Intl.Collator().resolvedOptions().locale, sorted: JSON.parse(WORDS).sort((x, y) => x.localeCompare(y)) };
  writeFileSync(OUT_FILE, JSON.stringify({ started, own }));
});
`;

test('npm test gives the processes the tests start one locale, whatever the shell has', async (t) => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'recipe-clean-locale-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const args = pkg.scripts.test.replace('"test/*.test.mjs"', '').trim().split(/\s+/).slice(1);
  /** The npm test command on one probe file, from a shell with the locale variables in `shell`. */
  const run = async (name, shell) => {
    const probe = join(dir, `${name}.test.mjs`);
    const out = join(dir, `${name}.json`);
    await writeFile(probe, LOCALE_PROBE.replace('OUT_FILE', JSON.stringify(out)));
    const env = { ...process.env, ...shell };
    delete env.NODE_TEST_CONTEXT; // set by the runner of this test; with it the inner run would report nothing
    const { stdout } = await promisify(execFile)(process.execPath, [...args, probe], { cwd: ROOT, env }).catch((e) => e);
    assert.match(stdout, /pass 1\b/, `${name}: ${stdout}`);
    return JSON.parse(await readFile(out, 'utf8'));
  };
  const sv = 'sv_SE.UTF-8';
  const swedish = await run('swedish', { LC_ALL: sv, LC_MESSAGES: sv, LANG: sv, LC_COLLATE: sv, LC_CTYPE: sv, LANGUAGE: 'sv' });
  const posix = await run('posix', { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8', LC_COLLATE: 'C', LANGUAGE: 'en' });
  assert.deepEqual(posix.started, swedish.started,
    `a script a test starts sorts the same from either shell (the test files themselves: ${JSON.stringify([swedish.own, posix.own])})`);
});

test('CI pins every action to a full commit SHA, keeps no token in .git/config and tests the Node floor', async () => {
  const ci = await readFile(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const uses = [...ci.matchAll(/uses:\s*(\S+)(.*)$/gm)];
  assert.ok(uses.length >= 2);
  for (const [, action, rest] of uses) {
    assert.match(action, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${action} is pinned to a commit`);
    assert.match(rest, /#\s*v\d+/, `${action} names its tag in a comment`);
  }
  assert.match(ci, /persist-credentials:\s*false/);
  assert.match(ci, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(ci, /pull_request_target/);
  assert.match(ci, /node:\s*\[22\b/, 'Node 22 (the engines floor) is in the matrix');
});

// Checks run on the project's own runner; the GitHub workflow must not start (and post a failed check) by itself.
test('the GitHub workflow starts only by hand', async () => {
  const ci = await readFile(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const on = ci.match(/^on:\n((?:[ \t]+.*\n|\s*\n)*)/m);
  assert.ok(on, 'the workflow has an on: block');
  assert.deepEqual([...on[1].matchAll(/^[ \t]{2}(\w+):/gm)].map((m) => m[1]), ['workflow_dispatch']);
});

test('CI smoke finds the runner browser on PATH instead of pinning one binary', async () => {
  const ci = await readFile(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /SMOKE_REQUIRED:\s*'1'/);
  // findChrome treats CHROME_PATH as authoritative even when that file is missing.
  assert.doesNotMatch(ci, /^\s*CHROME_PATH:/m, 'a fixed CHROME_PATH fails on a runner that has only chromium');
});

// The paths git tracks, or null outside a git checkout.
const tracked = (async () => {
  try {
    return (await promisify(execFile)('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })).stdout.split('\0').filter(Boolean);
  } catch {
    return null; // not a git checkout
  }
})();
// Working folders that never belong in the repository (any top-level folder starting with _) are a failure, not a skip.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'dist-site', '.smoke', 'evidence']);

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* files(join(dir, entry.name));
    } else yield join(dir, entry.name);
  }
}

test('public docs and code use project words, not internal process words', async () => {
  const found = [];
  // Tracked files only: a note kept untracked in a checkout is not public, and may go while this test reads.
  const paths = await tracked ?? (await Array.fromAsync(files(ROOT))).map((file) => relative(ROOT, file).replaceAll('\\', '/'));
  assert.ok(paths.includes('README.md'));
  for (const rel of paths) {
    if (!/\.(md|mjs|js|html|json|yml|css)$/.test(rel) || /^LANE-/.test(rel)) continue;
    if (rel === 'test/repo-hygiene.test.mjs') continue;
    const text = await readFile(join(ROOT, rel), 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; }); // deleted, not yet committed
    for (const m of text.matchAll(/\bPAM\b|\b(?:the|this|a|each|every|other|dashboard|household|week-plan)[ -]lanes?\b|\brbank-[a-z]+|\bround-1\b/gi)) {
      found.push(`${rel}: ${m[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

/** Top-level folders starting with _ among the given tracked paths. */
const workingFolders = (paths) => [...new Set(paths.filter((p) => p.includes('/')).map((p) => p.split('/')[0]))]
  .filter((name) => name.startsWith('_')).sort();

test('no working folder is committed (tracked top-level folders starting with _)', async (t) => {
  // Tracked paths only: an untracked or ignored scratch folder such as _fix may sit in a checkout.
  const paths = await tracked;
  if (!paths) {
    t.skip('not a git checkout');
    return;
  }
  assert.deepEqual(workingFolders(paths), []);
  assert.deepEqual(workingFolders(['_fix/notes.md', '_fix/a/b.txt', 'lib/_x/y.mjs', '_file.md', 'README.md']), ['_fix']);
});
