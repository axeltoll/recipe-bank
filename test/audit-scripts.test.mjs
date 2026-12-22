// The command-line scripts (build, site stage, capture): each test pins one case that once went wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { buildStatic } from '../scripts/build-static.mjs';
import { captureMain, enclosingRepository } from '../scripts/capture.mjs';
import { listFiles, stageSite } from '../scripts/stage-site.mjs';
import { renderRobots, renderSitemap } from '../scripts/sync-site.mjs';
import { makeRecipe, tempBank } from './helpers/bank.mjs';

// The capture refuses a folder inside any Git repository. A stray repository above the temporary folder (a .git in
// /tmp itself, or a home folder that is one) must not refuse every capture these tests make: Git's own
// GIT_CEILING_DIRECTORIES stops the walk before the temporary folder.
const CEILING = { GIT_CEILING_DIRECTORIES: realpathSync(tmpdir()) };

const put = async (dir, rel, text) => {
  await mkdir(join(dir, rel, '..'), { recursive: true });
  await writeFile(join(dir, rel), text);
};

// Files that sit on a disk but are not part of the project: Finder and Explorer folder files, a secrets file,
// an editor backup and a temporary file. Git ignores most of them, but the build and the stage copy the folder.
const STRAY = ['.DS_Store', 'features/.DS_Store', '.env', 'app.js~', 'ui/view.js.123.tmp', 'Thumbs.db'];

async function dashboardBuild(t) {
  const bank = await tempBank([makeRecipe('stray-recipe', 1)]);
  const parent = await mkdtemp(join(tmpdir(), 'recipe-bank-stray-'));
  t.after(() => Promise.all([rm(bank, { recursive: true, force: true }), rm(parent, { recursive: true, force: true })]));
  const publicDir = join(parent, 'public');
  await put(publicDir, 'index.html', '<!doctype html><html lang="en"><body></body></html>');
  await put(publicDir, 'app.js', '');
  await put(publicDir, 'features/index.js', '');
  return { parent, publicDir, out: join(parent, 'dist'), options: { recipesDir: join(bank, 'recipes'), queueFile: join(bank, 'data', 'queue.json') } };
}

async function walk(dir, prefix = '') {
  const files = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix + e.name;
    if (e.isDirectory()) files.push(...(await walk(join(dir, e.name), `${rel}/`)));
    else files.push(rel);
  }
  return files.sort();
}

test('the static build leaves out hidden, temporary and backup files that sit in public/', async (t) => {
  const { publicDir, out, options } = await dashboardBuild(t);
  for (const rel of STRAY) await put(publicDir, rel, 'not part of the project');
  await buildStatic({ ...options, publicDir, outDir: out });
  const files = await walk(out);
  for (const rel of STRAY) assert.ok(!files.includes(rel), `${rel} is not published`);
  for (const rel of ['index.html', 'app.js', 'features/index.js', 'lib/video.mjs', 'api/recipes.json', '_headers']) {
    assert.ok(files.includes(rel), `${rel} is in the copy`);
  }
});

test('the static build refuses a symbolic link in public/ and keeps the previous dist/', async (t) => {
  const { parent, publicDir, out, options } = await dashboardBuild(t);
  await put(out, 'previous.txt', 'previous build');
  await put(parent, 'private/notes.txt', 'private');
  try {
    await symlink(join(parent, 'private'), join(publicDir, 'linked'), 'dir');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('this account may not create symbolic links');
    throw error;
  }
  // fs.cp would copy the link as a link to an absolute path on this machine, and an upload follows it.
  await assert.rejects(buildStatic({ ...options, publicDir, outDir: out }), /linked.*symbolic link/);
  assert.deepEqual(await readdir(out), ['previous.txt']);
  assert.deepEqual((await readdir(parent)).sort(), ['dist', 'private', 'public'], 'no temporary folder is left');
});

test('the site stage leaves out hidden, temporary and backup files that sit in site/', async (t) => {
  const site = { baseUrl: 'https://recipes.example', ogImage: 'assets/og.png' };
  const from = await mkdtemp(join(tmpdir(), 'recipe-bank-stray-site-'));
  const to = `${from}-out`;
  t.after(() => Promise.all([rm(from, { recursive: true, force: true }), rm(to, { recursive: true, force: true })]));
  await put(from, 'index.html', '<!doctype html>');
  await put(from, 'assets/og.png', 'png');
  await put(from, 'data/site.json', JSON.stringify(site));
  await put(from, 'data/features.json', JSON.stringify({ features: [] }));
  await put(from, 'robots.txt', renderRobots(site));
  await put(from, 'sitemap.xml', renderSitemap(site, ['index.html']));
  for (const rel of ['.DS_Store', 'assets/.DS_Store', '.env', 'index.html~', 'js/main.js.tmp', 'assets/Thumbs.db']) {
    await put(from, rel, 'not part of the site');
  }
  const staged = await stageSite({ from, to });
  assert.deepEqual(staged, ['assets/og.png', 'data/features.json', 'data/site.json', 'index.html', 'robots.txt', 'sitemap.xml']);
  assert.deepEqual(await listFiles(to), staged);
  assert.equal(await readFile(join(to, 'index.html'), 'utf8'), '<!doctype html>');
});

// The data folder (RECIPE_BANK_DIR) may be a Git repository of its own that its owner pushes; it has no evidence/
// ignore line. Creators' captions, audio and frames must not land there, any more than in this repository.
test('capture refuses a capture folder inside the RECIPE_BANK_DIR data folder, before any tool runs', async (t) => {
  const bank = await tempBank();
  t.after(() => Promise.all([rm(bank, { recursive: true, force: true }), rm(`${bank}-captures`, { recursive: true, force: true })]));
  const url = 'https://youtu.be/mhNQ8y5ud0A';
  const attempt = async (env) => {
    const errors = [];
    const code = await captureMain(['--dry-run', url], { env: { ...CEILING, ...env }, lookup: () => null, run: assert.fail, log() {}, error: (m) => errors.push(m) });
    return { code, errors: errors.join('\n') };
  };
  for (const inside of [join(bank, 'captures'), join(bank, 'recipes', 'x'), bank]) {
    const { code, errors } = await attempt({ RECIPE_BANK_DIR: bank, RECIPE_BANK_CAPTURE_DIR: inside });
    assert.equal(code, 1, inside);
    assert.match(errors, /Refusing a capture directory inside the repository or the data folder/, inside);
  }
  assert.deepEqual((await readdir(bank)).sort(), ['data', 'recipes'], 'nothing is created in the data folder');
  // A folder beside the data folder is fine, and so is any folder when RECIPE_BANK_DIR is not set.
  assert.equal((await attempt({ RECIPE_BANK_DIR: bank, RECIPE_BANK_CAPTURE_DIR: `${bank}-captures` })).code, 0);
  assert.equal((await attempt({ RECIPE_BANK_CAPTURE_DIR: join(bank, 'captures') })).code, 0);
});

// A private bank in the per-user data folder (RECIPE_BANK_DIR=~/.local/share/recipe-bank) holds the default
// capture folder (<data home>/recipe-bank/captures), so the data-folder rule refused every capture. Without
// RECIPE_BANK_CAPTURE_DIR the capture now takes the data folder's sibling <data folder>-captures, and says so.
test('the default capture folder moves beside the data folder when it would lie inside it, and says where', async (t) => {
  if (['darwin', 'win32'].includes(process.platform)) return t.skip('the default capture folder follows XDG_DATA_HOME only on Linux and other Unix systems');
  const home = await mkdtemp(join(tmpdir(), 'recipe-bank-data-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bank = join(home, 'recipe-bank');
  await mkdir(join(bank, 'recipes'), { recursive: true });
  await mkdir(join(bank, 'data'));
  const logs = [];
  const errors = [];
  const code = await captureMain(['--dry-run', 'https://youtu.be/mhNQ8y5ud0A'], {
    env: { ...CEILING, RECIPE_BANK_DIR: bank, XDG_DATA_HOME: home },
    lookup: () => null, run: assert.fail, log: (m) => logs.push(m), error: (m) => errors.push(m),
  });
  assert.equal(code, 0, errors.join('\n'));
  const out = logs.join('\n');
  assert.ok(out.includes(`Capture directory: ${join(`${bank}-captures`, 'youtube-mhNQ8y5ud0A')}`), out);
  assert.ok(out.includes(`${bank}-captures is used`), 'the message names the folder that was chosen');
  assert.deepEqual((await readdir(home)).sort(), ['recipe-bank'], 'a dry run creates nothing');
  assert.deepEqual((await readdir(bank)).sort(), ['data', 'recipes']);
});

// The move is only for a default that lies inside the data folder. A home folder that is a Git repository refuses the
// default for another reason, and captures must not turn up beside a data folder somewhere else (a shared disk, say).
test('the default capture folder refused for a Git repository is not moved beside a data folder elsewhere', async (t) => {
  if (['darwin', 'win32'].includes(process.platform)) return t.skip('the default capture folder follows XDG_DATA_HOME only on Linux and other Unix systems');
  const work = await mkdtemp(join(tmpdir(), 'recipe-bank-git-home-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const home = join(work, 'home');
  const bank = join(work, 'shared', 'bank');
  await mkdir(join(home, '.git'), { recursive: true });
  await mkdir(join(bank, 'recipes'), { recursive: true });
  await mkdir(join(bank, 'data'));
  const logs = [];
  const errors = [];
  const code = await captureMain(['--dry-run', 'https://youtu.be/mhNQ8y5ud0A'], {
    env: { ...CEILING, RECIPE_BANK_DIR: bank, XDG_DATA_HOME: join(home, '.local', 'share') },
    lookup: () => null, run: assert.fail, log: (m) => logs.push(m), error: (m) => errors.push(m),
  });
  assert.equal(code, 1, logs.join('\n'));
  assert.ok(errors.join('\n').includes(`Refusing a capture directory inside the Git repository at ${home}.`), errors.join('\n'));
  assert.doesNotMatch(logs.join('\n'), /bank-captures/);
});

// The rule once covered the data folder itself, not a Git repository around it (or around the capture folder).
// A `git add .` there would commit the captions, audio and frames. A .git folder or a .git file (a linked worktree)
// marks a repository; nothing runs git.
test('capture refuses a capture folder inside any Git repository: around the data folder or around itself', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'recipe-bank-git-around-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  await mkdir(join(work, 'private', '.git'), { recursive: true });
  const bank = join(work, 'private', 'bank');
  await mkdir(join(bank, 'recipes'), { recursive: true });
  await mkdir(join(bank, 'data'));
  await mkdir(join(work, 'linked'));
  await writeFile(join(work, 'linked', '.git'), 'gitdir: /elsewhere/.git/worktrees/linked\n');
  const attempt = async (env) => {
    const errors = [];
    const code = await captureMain(['--dry-run', 'https://youtu.be/mhNQ8y5ud0A'], { env: { ...CEILING, ...env }, lookup: () => null, run: assert.fail, log() {}, error: (m) => errors.push(m) });
    return { code, errors: errors.join('\n') };
  };
  for (const [env, repo] of [
    [{ RECIPE_BANK_DIR: bank, RECIPE_BANK_CAPTURE_DIR: join(work, 'private', 'captures') }, join(work, 'private')],
    [{ RECIPE_BANK_CAPTURE_DIR: join(work, 'private', 'captures') }, join(work, 'private')],
    [{ RECIPE_BANK_CAPTURE_DIR: join(work, 'linked', 'captures') }, join(work, 'linked')],
  ]) {
    const { code, errors } = await attempt(env);
    assert.equal(code, 1, JSON.stringify(env));
    // The refusal names the repository it found, so a stray one higher up is easy to see.
    assert.ok(errors.includes(`Refusing a capture directory inside the Git repository at ${repo}.`), errors);
  }
  // Beside the repository is fine, with the data folder inside it or not.
  assert.equal((await attempt({ RECIPE_BANK_DIR: bank, RECIPE_BANK_CAPTURE_DIR: join(work, 'captures') })).code, 0);
  assert.deepEqual((await readdir(work)).sort(), ['linked', 'private'], 'a dry run creates nothing');
});

// A stray .git in /tmp itself once refused every capture into a temporary folder. The walk
// honours GIT_CEILING_DIRECTORIES as Git does: absolute folders, separated like PATH, that it stops before.
test('enclosingRepository stops before a GIT_CEILING_DIRECTORIES folder, as Git does', () => {
  const at = (p) => resolve(p);
  const exists = (p) => p === join(at('/a'), '.git');
  const find = (ceiling) => enclosingRepository(at('/a/b/c'), { exists, env: ceiling === undefined ? {} : { GIT_CEILING_DIRECTORIES: ceiling } });
  assert.equal(find(), at('/a'), 'without a ceiling the walk reaches /a');
  assert.equal(find(''), at('/a'), 'an empty value sets no ceiling');
  assert.equal(find(at('/a')), null, 'the ceiling folder itself is not looked at');
  assert.equal(find(at('/a/b')), null, 'nor anything above a ceiling');
  assert.equal(find(['', 'a', at('/x'), at('/a/b')].join(delimiter)), null, 'any listed folder counts; empty entries are skipped');
  assert.equal(find(['a/b', 'b'].join(delimiter)), at('/a'), 'relative entries do not count');
  assert.equal(find(at('/a/b/c/d')), at('/a'), 'a ceiling below the start folder changes nothing');
});
