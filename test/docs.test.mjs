// The repository's own docs (README, CHANGELOG, CLAUDE.md, CONTRIBUTING, ROADMAP, docs/ARCHITECTURE.md) against the
// code they describe. Each test checks what the code does, then that the docs say it, so a change on either side
// that makes a doc wrong fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { allowedHosts, writeRefusal } from '../server.mjs';
import { PAGES } from '../scripts/browser/selectors.mjs';
import { parseVideoUrl } from '../lib/video.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const read = (rel) => readFile(join(ROOT, rel), 'utf8');
/** Markdown as one line of text: line breaks folded into spaces, so a reflowed paragraph still matches. */
const flat = (md) => md.replace(/\s+/g, ' ');

test('the write gate is described as writeRefusal checks it', async () => {
  const json = { 'content-type': 'application/json' };
  const remote = '192.168.1.30';
  // No Origin and no Sec-Fetch-Site (curl, scripts) is allowed.
  assert.equal(writeRefusal({ ...json, host: '127.0.0.1:4780' }, { peer: '127.0.0.1' }), null);
  // A non-wildcard HOST is allowlisted; a wildcard adds no name.
  assert.deepEqual(allowedHosts({ HOST: 'kitchen.lan' }), ['kitchen.lan']);
  for (const HOST of ['0.0.0.0', '::', '[::]']) assert.deepEqual(allowedHosts({ HOST }), []);
  assert.equal(writeRefusal({ ...json, host: 'kitchen.lan:4780' }, { hosts: allowedHosts({ HOST: 'kitchen.lan' }), peer: remote }), null);
  assert.equal(writeRefusal({ ...json, host: 'kitchen.lan:4780' }, { hosts: allowedHosts({ HOST: '0.0.0.0' }), peer: remote })?.status, 403);
  // A loopback or missing Host from another machine is refused.
  assert.equal(writeRefusal({ ...json, host: 'localhost:4780' }, { peer: remote })?.status, 403);
  assert.equal(writeRefusal({ ...json }, { peer: remote })?.status, 403);
  // DELETE carries no body and is not held to the JSON check; POST is.
  assert.equal(writeRefusal({ host: '127.0.0.1:4780' }, { method: 'DELETE', peer: '127.0.0.1' }), null);
  assert.equal(writeRefusal({ host: '127.0.0.1:4780' }, { method: 'POST', peer: '127.0.0.1' })?.status, 415);
  // Sec-Fetch-Site: only same-origin and none pass; same-site is refused like cross-site.
  const local = { ...json, host: '127.0.0.1:4780' };
  for (const site of ['same-origin', 'none']) assert.equal(writeRefusal({ ...local, 'sec-fetch-site': site }, { peer: '127.0.0.1' }), null);
  for (const site of ['same-site', 'cross-site']) assert.equal(writeRefusal({ ...local, 'sec-fetch-site': site }, { peer: '127.0.0.1' })?.status, 403);

  for (const file of ['CHANGELOG.md', 'CONTRIBUTING.md', 'CLAUDE.md', 'docs/ARCHITECTURE.md']) {
    const text = flat(await read(file));
    assert.match(text, /RECIPE_BANK_HOSTS/, `${file} names RECIPE_BANK_HOSTS`);
    assert.match(text, /non-wildcard `HOST`|the `HOST` (?:it|the server) binds to/, `${file} says HOST is allowlisted`);
    // The wildcard sentence itself: all three wildcard binds named, then "add(s) no name". "non-wildcard `HOST`" alone
    // must not be enough.
    assert.match(text, /`0\.0\.0\.0`, `::`,? (?:and|or) `\[::\]`,? adds? no name/, `${file} says a wildcard HOST (0.0.0.0, ::, [::]) adds no name`);
    assert.match(text, /loopback or missing `Host` (?:from|comes from) another machine/, `${file} names the other-machine check`);
    assert.match(text, /\(curl, scripts\),? (?:is|are) allowed/, `${file} says a request without Origin or Sec-Fetch-Site is allowed`);
    // writeRefusal refuses every Sec-Fetch-Site except same-origin and none, same-site included.
    assert.match(text, /`Sec-Fetch-Site`(?: is anything)? other than `same-origin` or `none`/, `${file} says which Sec-Fetch-Site values pass`);
    assert.doesNotMatch(text, /cross-site\s+`Sec-Fetch-Site`|`Sec-Fetch-Site` says\s+another site/, `${file}: Sec-Fetch-Site is not only refused when cross-site`);
    assert.doesNotMatch(text, /Every POST, PUT and DELETE must be sent as `application\/json`/, `${file}: DELETE is exempt from the JSON check`);
    assert.doesNotMatch(text, /a host name that is not this machine/, `${file}: the Host check is not "this machine"`);
  }
  assert.doesNotMatch(flat(await read('CONTRIBUTING.md')), /only accepts changes sent as `application\/json` from its own origin/);
  assert.doesNotMatch(await read('docs/ARCHITECTURE.md'), /`DELETE \/api\/queue\/<id>`[^\n]*415/, 'DELETE never answers 415');
});

test('README lists household purchase amounts under "What it does" only once the dashboard shows them', async () => {
  const plan = await read('public/features/plan-feature.js');
  // The Plan page hands the shopping list a household option (fixed `true`, or the reader's choice).
  const shown = /household:\s*true|mountShop\([^\n]*\{[^}\n]*\bhousehold\b/.test(plan);
  const readme = await read('README.md');
  const whatItDoes = /## What it does\n([\s\S]*?)\n## /.exec(readme)[1];
  assert.equal(/Amounts for your household|how much to buy/.test(whatItDoes), shown,
    shown ? 'the dashboard shows purchase amounts: README should say so' : '#/plan mounts the creator-words list: README must not promise purchase amounts');
});

test('the changelog does not promise a midnight move of "this week" that the budget has no timer for', async () => {
  const budget = await read('public/features/budget.mjs');
  const timer = /\bset(?:Timeout|Interval)\s*\(/.test(budget);
  const changelog = flat(await read('CHANGELOG.md'));
  if (!timer) assert.doesNotMatch(changelog, /moves on at midnight in an open tab/);
});

test('the roadmap total says what it adds up, and both figures match the items', async () => {
  const roadmap = await read('ROADMAP.md');
  let all = 0;
  let open = 0;
  for (const line of roadmap.split('\n')) {
    const m = /^- \[( |x)\] .*?\(~(\d+) h\)/.exec(line);
    if (!m) continue;
    all += Number(m[2]);
    if (m[1] === ' ') open += Number(m[2]);
  }
  assert.match(roadmap, new RegExp(`About ${all} hours in total, ticked items included; the open items add up to about ${open} hours\\.`));
});

test('CLAUDE.md names the routes the device check measures', async () => {
  const claude = await read('CLAUDE.md');
  const line = claude.split('\n').find((l) => l.includes('npm run device-check'));
  assert.ok(line, 'the device-check command is documented');
  const comment = line.slice(line.indexOf('#') + 1);
  const measured = PAGES.map(([, hash]) => (typeof hash === 'function' ? '#/r/<id>' : hash));
  assert.deepEqual(measured, ['#/', '#/r/<id>', '#/plan', '#/household', '#/packs', '#/new']);
  assert.match(comment, /home page/);
  assert.match(comment, /\ba recipe\b/);
  for (const hash of ['#/plan', '#/household', '#/packs', '#/new']) {
    assert.ok(comment.includes(hash), `the device-check line names ${hash}`);
  }
  const editor = await read('public/features/editor-feature.js');
  assert.match(editor, /addRoute\('edit'/);
  assert.equal(PAGES.some(([, hash]) => typeof hash === 'string' && hash.startsWith('#/edit')), false);
  assert.doesNotMatch(comment, /every feature route/);
});

test('the API table lists 403 on every route and 413 on every route that reads a body', async () => {
  const server = await read('server.mjs');
  // Every /api/ request passes hostRefusal (reads) or writeRefusal (changes) before any route runs.
  const api = server.slice(server.indexOf('async function api('));
  assert.ok(api.indexOf('hostRefusal(') < api.indexOf("path === '/api/recipes'"));
  assert.ok(api.indexOf('writeRefusal(') < api.indexOf("path === '/api/recipes'"));
  // readBody answers 413 over its limit; the queue, recipe and pack routes all read a body.
  assert.match(server, /if \(size > max\) throw Object\.assign\(new Error\('Body too large'\), \{ status: 413 \}\)/);
  assert.match(server, /QUEUE_BODY_LIMIT = 10_000;/);
  // The recipe limit is the editor's save limit, shared with pack import (lib/pack.mjs).
  assert.match(server, /RECIPE_BODY_LIMIT = MAX_RECIPE_BYTES;/);
  assert.match(await read('lib/pack.mjs'), /MAX_RECIPE_BYTES = 500_000;/);
  const architecture = await read('docs/ARCHITECTURE.md');
  const rows = architecture.split('\n').filter((l) => /^\| `(?:GET|POST|PUT|DELETE) \/api\//.test(l));
  assert.equal(rows.length, 7, 'seven API rows');
  for (const row of rows) {
    const errors = row.split('|').at(-2);
    assert.match(errors, /\b403\b/, `${row.split('|')[1].trim()} lists 403`);
    const reads = /^\| `(?:POST|PUT) /.test(row);
    assert.equal(/\b413\b/.test(errors), reads, `${row.split('|')[1].trim()} ${reads ? 'lists' : 'does not list'} 413`);
  }
  assert.match(flat(architecture), /10 kB for the queue, 500 kB for a recipe/);
});

test('the changelog names both safeUrl copies and the test that keeps them the same', async () => {
  const src = await read('test/safe-url.test.mjs');
  assert.match(src, /from '\.\.\/lib\/format\.mjs'/);
  assert.match(src, /from '\.\.\/site\/js\/showcase-core\.js'/);
  const changelog = flat(await read('CHANGELOG.md'));
  assert.doesNotMatch(changelog, /through one `safeUrl\(\)` helper\./);
  assert.match(changelog, /`safeUrl\(\)` helper, kept in two copies that `test\/safe-url\.test\.mjs` holds the same: `lib\/format\.mjs` for the dashboard and `site\/js\/showcase-core\.js` for the website/);
});

test('PLATFORMS.md lists every short-link form parseVideoUrl keeps with id: null, in its stored form', async () => {
  const doc = await read('docs/PLATFORMS.md');
  const table = /\| Short link \| Stored URL \|\n\|[-|]+\|\n((?:\|.*\|\n)+)/.exec(doc);
  assert.ok(table, 'PLATFORMS.md has a short-link table');
  const fill = (form, rv) => form.replace('<code>', 'AbC_1-z').replace('<token>', 'Tok3n').replace('<r|v>', rv);
  const documented = [];
  for (const line of table[1].trim().split('\n')) {
    const [link, stored] = line.replace(/\\\|/g, '\u0000').split('|').slice(1, 3)
      .map((cell) => /`([^`]+)`/.exec(cell)[1].replace(/\u0000/g, '|'));
    for (const rv of link.includes('<r|v>') ? ['r', 'v'] : ['']) {
      const want = fill(stored, rv);
      documented.push(want);
      // As shared: http, a share query, a trailing slash. All three are dropped.
      const got = parseVideoUrl(`http://${fill(link, rv)}/?si=share#t`);
      assert.ok(got, `${link} parses`);
      assert.equal(got.id, null, `${link} keeps id: null`);
      assert.equal(got.url, want, `${link} is stored as ${want}`);
    }
  }
  // Every short-link shape the parser knows is in the table.
  const shapes = [
    'https://fb.watch/AbC_1-z', 'https://pin.it/AbC_1-z', 'https://vm.tiktok.com/AbC_1-z', 'https://vt.tiktok.com/AbC_1-z',
    'https://www.tiktok.com/t/AbC_1-z/', 'https://m.tiktok.com/t/AbC_1-z', 'https://tiktok.com/t/AbC_1-z',
    'https://www.facebook.com/share/r/Tok3n/', 'https://m.facebook.com/share/v/Tok3n', 'https://web.facebook.com/share/r/Tok3n',
  ];
  for (const url of shapes) {
    const got = parseVideoUrl(url);
    assert.equal(got?.id, null, `${url} is a short link`);
    assert.ok(documented.includes(got.url), `${url} (stored as ${got.url}) is documented`);
  }
  // The resolver follows every one of them, not only four hosts.
  assert.doesNotMatch(flat(doc), /resolve these four short-link hosts/);
  // X's /i/web/status/<id> form has an id and its own stored URL.
  assert.equal(parseVideoUrl('https://twitter.com/i/web/status/123456789').url, 'https://x.com/i/web/status/123456789');
  assert.match(flat(doc), /`\/i\/web\/status\/<id>` \(stored as `https:\/\/x\.com\/i\/web\/status\/<id>`/);
  assert.doesNotMatch(flat(await read('CHANGELOG.md')), /Short links are stored as `https:\/\/<host>\/<code>`/);
});

test('CLAUDE.md describes what lib/scale.mjs scales and what it keeps', async () => {
  const { scaleAmount } = await import('../lib/scale.mjs');
  for (const [given, want] of [['2', '4'], ['1½ cups', '3 cups'], ['2–3 cloves', '4–6 cloves'], ['0.5 l', '1 l']]) {
    assert.equal(scaleAmount(given, 2).amount, want, `${given} scales`);
  }
  for (const given of ['a pinch', '2 tbsp per kg', null]) assert.equal(scaleAmount(given, 2).scaled, false, `${given} stays`);
  const row = (await read('CLAUDE.md')).split('\n').find((l) => l.startsWith('| `lib/scale.mjs`'));
  assert.doesNotMatch(row, /plain-number amounts/);
  assert.match(row, /whole numbers, fractions, ranges and decimals scale/);
  assert.match(row, /amounts in words, rates \("per kg"\) and unstated amounts stay as given/);
});

test('docs/design/ROUND2.md: the numbering sentence reads, and the darker palette is listed as not done', async () => {
  const round2 = await read('docs/design/ROUND2.md');
  assert.doesNotMatch(round2, /`DESIGN\.md`, and the stylesheet comments/);
  assert.match(round2, /Findings are numbered so `DESIGN\.md` and the stylesheet comments can point at them\./);
  assert.doesNotMatch(round2, /They are on the follow-up list\./);
  const notDone = /## Not in this round\n([\s\S]*?)(?:\n## |$)/.exec(round2)[1];
  assert.match(notDone, /The darker `--muted`, `--ok` and `--info` values/);
});
