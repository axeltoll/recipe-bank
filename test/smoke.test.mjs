// The browser smoke test (scripts/smoke.mjs) needs Chrome, so these tests check its parts that do not:
// which data folder it uses for the count, the live server and the static build, and which fixtures it needs (#34).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checks, smokeBank, recipeFiles, fixtures, featureRoutes, homeRendered, homeReady } from '../scripts/smoke.mjs';
import { SELECTORS } from '../scripts/browser/selectors.mjs';
import { assertClean, withBrowser } from '../scripts/browser/support.mjs';
import { ROOT, makeRecipe, runScript, tempBank } from './helpers/bank.mjs';

test('the smoke test checks RECIPE_BANK_DIR when it is set, else this repository', () => {
  assert.equal(smokeBank({ RECIPE_BANK_DIR: '/data/bank' }).recipesDir, resolve('/data/bank', 'recipes'));
  assert.equal(smokeBank({}).root, ROOT);
});

test('--only grid needs no timestamped YouTube recipe; the step checks still do', () => {
  const untimed = makeRecipe('untimed', 1);
  untimed.components[0].steps = [{ text: 'Whisk the eggs.' }];
  const noVideo = { ...makeRecipe('no-video', 2) };
  delete noVideo.video;
  const recipes = [untimed, noVideo];
  const only = (name) => (check) => check === name;
  assert.deepEqual(fixtures(recipes, only('grid')), { step: undefined, page: untimed });
  assert.deepEqual(fixtures(recipes, only('features')), { step: undefined, page: untimed });
  for (const check of ['recipe', 'timestamp', 'keyboard']) {
    assert.throws(() => fixtures(recipes, only(check)), /YouTube recipe with a positive timestamp/, check);
  }
  const timed = makeRecipe('timed', 3);
  assert.deepEqual(fixtures([untimed, timed], only('recipe')), { step: timed, page: timed });
});

test('--only features on a bank with no recipes fails at once with a clear message', () => {
  const only = (name) => (check) => check === name;
  assert.throws(() => fixtures([], only('features')), /the bank has no recipe/);
  assert.deepEqual(fixtures([], only('grid')), { step: undefined, page: undefined }, 'the grid check runs on an empty bank');
});

// goto() returns at once when only the hash changes: a selector the page before also matches would pass unseen.
test('every feature route waits for something the route before it does not show', () => {
  const routes = featureRoutes('a-recipe');
  assert.ok(routes.some(([hash]) => hash === '#/edit/a-recipe'), 'the edit route is checked');
  for (const [i, [hash, selector]] of routes.entries()) {
    if (i && routes[i - 1][0] !== hash) assert.notEqual(selector, routes[i - 1][1], `${routes[i - 1][0]} then ${hash}`);
  }
  assert.match(SELECTORS.editorFor('a-recipe'), /href="#\/r\/a-recipe"/, 'the link back to the recipe, which #/new does not have');
});

test('the README lists every smoke check --only accepts', async () => {
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes(`--only ${checks.join('|')}\``), `README.md: --only ${checks.join('|')}`);
});

test('without Chrome the browser checks say SKIP, and SMOKE_REQUIRED=1 makes that a failure', async () => {
  for (const script of ['smoke.mjs', 'device-check.mjs']) {
    const skipped = await runScript(script, [], { CHROME_PATH: '/no/such/chrome', SMOKE_REQUIRED: '' });
    assert.equal(skipped.code, 0, script);
    assert.match(skipped.stdout, /^SKIP: No Chrome or Chromium found/, script);
    assert.doesNotMatch(skipped.stdout, /PASS/, script);
    const required = await runScript(script, [], { CHROME_PATH: '/no/such/chrome', SMOKE_REQUIRED: '1' });
    assert.equal(required.code, 1, script);
    assert.match(required.stderr, /^FAIL: No Chrome or Chromium found/, script);
  }
});

test('a console error or an uncaught exception fails the check; other console messages do not', () => {
  assert.doesNotThrow(() => assertClean({ console: [{ type: 'log', text: 'hi' }, { type: 'warning', text: 'old' }], exceptions: [] }));
  assert.throws(() => assertClean({ console: [{ type: 'error', text: 'refused' }], exceptions: [] }), /refused/);
  assert.throws(() => assertClean({ console: [], exceptions: ['TypeError: x'] }), /TypeError: x/);
});

test('the smoke test checks its fixtures before it starts the browser', async () => {
  const src = await readFile(join(ROOT, 'scripts', 'smoke.mjs'), 'utf8');
  const main = src.slice(src.indexOf('if (isMain('));
  assert.ok(main.indexOf('fixtures(recipes, enabled)') > 0, 'main checks the fixtures');
  assert.ok(main.indexOf('fixtures(recipes, enabled)') < main.indexOf('withBrowser('), 'before the browser starts');
});

test('the file count, the live server and the static build all read the one data folder', async () => {
  const bank = await tempBank([makeRecipe('only-in-temp-bank', 4), makeRecipe('also-in-temp-bank', 5)]);
  const ids = (body) => body.recipes.map((r) => r.id).sort();
  const distBefore = existsSync(join(ROOT, 'dist', 'api', 'recipes.json'));
  // A stand-in for Chrome: withBrowser only needs localOnly and close.
  const launcher = async () => ({ page: { localOnly: async () => {} }, close: async () => {} });
  try {
    assert.equal((await recipeFiles(join(bank, 'recipes'))).length, 2);
    await withBrowser(async (_page, [live], startStatic) => {
      assert.deepEqual(ids(await (await fetch(`${live}/api/recipes`)).json()), ['also-in-temp-bank', 'only-in-temp-bank']);
      const origin = await startStatic();
      assert.deepEqual(ids(await (await fetch(`${origin}/api/recipes.json`)).json()), ['also-in-temp-bank', 'only-in-temp-bank']);
      assert.match(await (await fetch(`${origin}/`)).text(), /data-static="1"/);
    }, { dataDir: bank, launcher });
    assert.equal(existsSync(join(ROOT, 'dist', 'api', 'recipes.json')), distBefore, 'the check does not build into dist/');
  } finally {
    await rm(bank, { recursive: true, force: true });
  }
  assert.deepEqual(await recipeFiles(join(bank, 'recipes')), [], 'a missing recipes folder counts as none');
});

test('the static build of a private bank stays in a folder only this user can read', async () => {
  const bank = await tempBank([makeRecipe('private-recipe', 6)]);
  const tmp = await mkdtemp(join(tmpdir(), 'recipe-smoke-tmp-'));
  // os.tmpdir() reads these on every call (TMPDIR on POSIX, TEMP then TMP on Windows), so startStatic builds under tmp.
  const VARS = ['TMPDIR', 'TEMP', 'TMP'];
  const saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]));
  const launcher = async () => ({ page: { localOnly: async () => {} }, close: async () => {} });
  try {
    for (const name of VARS) process.env[name] = tmp;
    await withBrowser(async (_page, _origins, startStatic) => {
      const origin = await startStatic();
      const [dir, ...more] = await readdir(tmp);
      assert.ok(dir, 'the build went into the temporary folder');
      assert.deepEqual(more, [], 'one temporary folder');
      // Windows has no POSIX modes to check.
      if (process.platform !== 'win32') assert.equal((await stat(join(tmp, dir))).mode & 0o777, 0o700, 'the folder stays 0700 after the build');
      const body = await (await fetch(`${origin}/api/recipes.json`)).json();
      assert.deepEqual(body.recipes.map((r) => r.id), ['private-recipe']);
    }, { dataDir: bank, launcher });
    assert.deepEqual(await readdir(tmp), [], 'cleanup removes the temporary folder');
  } finally {
    for (const name of VARS) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    await rm(tmp, { recursive: true, force: true });
    await rm(bank, { recursive: true, force: true });
  }
});

test('process.exit() during a check still removes the private static build', async () => {
  const bank = await tempBank([makeRecipe('private-recipe', 6)]);
  const tmp = await mkdtemp(join(tmpdir(), 'recipe-smoke-tmp-'));
  try {
    const script = join(bank, 'runner.mjs');
    // The child prints what the temporary folder holds just before it exits, so the test knows a build was there.
    // writeSync: process.stdout.write() to a pipe is asynchronous, so process.exit() could drop the line.
    await writeFile(script, `import { readdirSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { withBrowser } from ${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'browser', 'support.mjs')).href)};
const launcher = async () => ({ page: { localOnly: async () => {} }, close: async () => {} });
await withBrowser(async (_page, _origins, startStatic) => {
  await startStatic();
  writeSync(1, '\\ntmp-before-exit ' + JSON.stringify(readdirSync(tmpdir())) + '\\n');
  process.exit(3);
}, { dataDir: process.env.BANK, launcher });
`);
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, BANK: bank, TMPDIR: tmp, TEMP: tmp, TMP: tmp }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    // 'close' waits for the pipes to end as well, so stderr is complete.
    const code = await new Promise((ok) => child.on('close', (c, sig) => ok(c ?? sig)));
    assert.equal(code, 3, stderr);
    const before = stdout.match(/^tmp-before-exit (.*)$/m);
    assert.ok(before, `the child reported the temporary folder\n${stdout}\n${stderr}`);
    assert.equal(JSON.parse(before[1]).length, 1, 'one temporary build existed before the exit');
    assert.deepEqual(await readdir(tmp), [], 'the exit guard removes the temporary build');
  } finally {
    await rm(tmp, { recursive: true, force: true });
    await rm(bank, { recursive: true, force: true });
  }
});

test('withBrowser removes its process guards when it returns', async () => {
  const events = ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'];
  const before = events.map((e) => process.listenerCount(e));
  const launcher = async () => ({ page: { localOnly: async () => {} }, close: async () => {} });
  const bank = await tempBank();
  try {
    await withBrowser(async () => {
      assert.deepEqual(events.map((e) => process.listenerCount(e)), before.map((n) => n + 1), 'installed while it runs');
    }, { dataDir: bank, launcher });
  } finally {
    await rm(bank, { recursive: true, force: true });
  }
  assert.deepEqual(events.map((e) => process.listenerCount(e)), before);
});

test('the home check waits for the cards or, for a bank with no recipes, the empty state', () => {
  // A stand-in document that matches only the given selectors.
  const doc = (...present) => ({ querySelector: (selector) => (present.includes(selector) ? {} : null) });
  const selectors = { cards: SELECTORS.cards, emptyState: SELECTORS.emptyState };
  assert.equal(homeRendered(doc(SELECTORS.cards), selectors), true, 'cards');
  assert.equal(homeRendered(doc(SELECTORS.emptyState), selectors), true, 'a zero-recipe bank: the empty state, no card');
  assert.equal(homeRendered(doc(), selectors), false, 'the grid has not rendered yet');
  // page.waitFor reads a string as a CSS selector, so the check must be a function.
  assert.equal(typeof homeReady, 'function', 'waitFor would read a string as a selector');
  // The page runs its source text, `(${homeReady})()`: it carries its own selectors and needs nothing but `document`.
  const inPage = (document) => new Function('document', `return (${homeReady})()`)(document);
  assert.equal(inPage(doc(SELECTORS.emptyState)), true);
  assert.equal(inPage(doc(SELECTORS.cards)), true);
  assert.equal(inPage(doc()), false);
});
