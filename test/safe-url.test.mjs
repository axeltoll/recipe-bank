// Links from recipe files, packs, queue entries and oEmbed end up in href and src attributes.
// The contract refuses anything that is not a plain http(s) link, and every renderer goes through
// one safeUrl() helper (lib/format.mjs for the dashboard, site/js/showcase-core.js for the website).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { safeUrl } from '../lib/format.mjs';
import { safeUrl as siteSafeUrl, renderDetail } from '../site/js/showcase-core.js';
import { validateRecipe, isWebLink } from '../lib/recipe.mjs';
import { readPack, planImport, applyImport, PACK_FORMAT, PACK_VERSION } from '../lib/pack.mjs';
import { makeRecipe, ROOT } from './helpers/bank.mjs';
import { rawUrlAttributes } from './helpers/url-scan.mjs';

// Every way of smuggling a script or a document through a link that we know of.
const HOSTILE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'JAVASCRIPT:alert(1)',
  '  javascript:alert(1)',
  '\tjavascript:alert(1)',
  '\njavascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  '\u0000javascript:alert(1)',
  'javascript&#58;alert(1)',
  '&#106;avascript:alert(1)',
  'javascript&colon;alert(1)',
  '%6Aavascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'vbscript:msgbox(1)',
  'VBScript:msgbox(1)',
  'file:///etc/passwd',
  'ftp://example.com/x',
  'blob:https://example.com/0',
  '//evil.example/x',
  '/relative/path',
  '#/r/x',
  'not a link',
  '',
  '   ',
];

test('safeUrl keeps http(s) links in the form the browser uses', () => {
  for (const fn of [safeUrl, siteSafeUrl]) {
    assert.equal(fn('https://www.youtube.com/@creator'), 'https://www.youtube.com/@creator');
    assert.equal(fn('http://example.com/a?b=1#c'), 'http://example.com/a?b=1#c');
    assert.equal(fn('  https://example.com/x  '), 'https://example.com/x', 'surrounding spaces are dropped');
    assert.equal(fn('HTTPS://Example.COM/Path'), 'https://example.com/Path', 'scheme and host are lowercased');
    assert.equal(fn('https://example.com/a"b<c>'), 'https://example.com/a%22b%3Cc%3E', 'quotes cannot end an attribute');
  }
});

test('safeUrl drops every other scheme, mixed case, padding and entity tricks', () => {
  for (const fn of [safeUrl, siteSafeUrl]) {
    for (const value of HOSTILE) assert.equal(fn(value), null, JSON.stringify(value));
    for (const value of [null, undefined, 42, {}, ['https://example.com'], { toString: () => 'https://x.example' }]) {
      assert.equal(fn(value), null, `non-string ${JSON.stringify(value)}`);
    }
  }
});

test('the dashboard helper and the site helper are the same function', async () => {
  const body = (src) => src.match(/export function safeUrl\(value\) \{[\s\S]*?\n\}/)?.[0];
  const lib = body(await readFile(join(ROOT, 'lib', 'format.mjs'), 'utf8'));
  const site = body(await readFile(join(ROOT, 'site', 'js', 'showcase-core.js'), 'utf8'));
  assert.ok(lib, 'lib/format.mjs exports safeUrl');
  assert.equal(site, lib, 'site/js/showcase-core.js has the same safeUrl');
});

test('isWebLink: the contract accepts only plain lowercase http(s) links', () => {
  assert.equal(isWebLink('https://www.youtube.com/@creator'), true);
  assert.equal(isWebLink('http://example.com/'), true);
  for (const value of [...HOSTILE, 'HTTPS://example.com/', ' https://example.com/', 'https://exa mple.com/', 'https://', null, 7]) {
    assert.equal(isWebLink(value), false, JSON.stringify(value));
  }
});

test('validateRecipe refuses a creator or video link with another scheme', () => {
  assert.deepEqual(validateRecipe(makeRecipe('alpha', 1), 'alpha'), []);
  const { creator: _, ...noCreatorUrl } = makeRecipe('alpha', 1);
  assert.deepEqual(validateRecipe({ ...noCreatorUrl, creator: { name: 'C' } }, 'alpha'), [], 'creator.url is optional');
  assert.deepEqual(validateRecipe({ ...noCreatorUrl, creator: { name: 'C', url: null } }, 'alpha'), [], 'null is allowed');
  for (const url of HOSTILE) {
    const r = makeRecipe('alpha', 1);
    r.creator.url = url;
    assert.ok(validateRecipe(r, 'alpha').includes('creator.url must be an http:// or https:// link'), JSON.stringify(url));
  }
  for (const url of ['javascript://www.youtube.com/watch?v=testvideo01', ' https://www.youtube.com/shorts/testvideo01',
    'HTTPS://www.youtube.com/shorts/testvideo01', 'data:text/html,https://www.youtube.com/shorts/testvideo01']) {
    const r = makeRecipe('alpha', 1);
    r.video.url = url;
    assert.ok(validateRecipe(r, 'alpha').some((p) => p.startsWith('video.url must be')), JSON.stringify(url));
  }
});

test('every recipe file keeps plain http(s) links', async () => {
  const dir = join(ROOT, 'recipes');
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.json'))) {
    const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
    assert.ok(isWebLink(r.video.url), `${f} video.url`);
    if (r.creator.url != null) assert.ok(isWebLink(r.creator.url), `${f} creator.url`);
  }
});

test('a pack carrying a hostile link is reported invalid and never written', () => {
  const good = makeRecipe('alpha', 1);
  const evil = makeRecipe('beta', 2);
  evil.creator.url = 'javascript:fetch("/api/queue",{method:"POST"})';
  const sneaky = makeRecipe('gamma', 3);
  sneaky.creator.url = ' JavaScript:alert(1)';
  const pack = { format: PACK_FORMAT, version: PACK_VERSION, title: 'T', exported: '2026-11-11T10:00:00.000Z', recipes: [good, evil, sneaky] };
  const read = readPack(JSON.stringify(pack));
  assert.equal(read.ok, true);
  assert.match(read.entries[1].problems.join('\n'), /creator\.url must be an http/);
  assert.match(read.entries[2].problems.join('\n'), /creator\.url must be an http/);
  const plan = planImport(read, []);
  assert.deepEqual(plan.items.map((i) => i.status), ['new', 'invalid', 'invalid']);
  const { files } = applyImport(plan);
  assert.deepEqual(files.map((f) => JSON.parse(f.contents).id), ['alpha']);
});

test('the website renders a hostile link as plain text', () => {
  const r = {
    id: 'x', title: 'X', status: 'analyzed',
    video: { platform: 'tiktok', id: null, url: 'javascript:alert(1)' },
    creator: { name: 'A creator', handle: null, url: 'JaVaScRiPt:alert(1)' },
    summary: 's', serves: null, tags: [],
    components: [{ name: 'Part', ingredients: [], steps: [{ text: 'Stir.', t: 5 }] }],
    nutrition: null, gaps: [],
  };
  const html = renderDetail(r);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /href=/, 'no link at all');
  assert.match(html, /by A creator<\/p>/);
  assert.match(html, /<span class="ts">0:05<\/span>/);
});

test('the raw-URL scan catches every quoting and expression form', () => {
  for (const bad of ['href="${esc(a.url)}"', 'href="${r.video.url}"', "href='${r.creator.url}'", 'src=${x.url}',
    'href="${esc(a.url || b.url)}"', 'SRC = "${thumbUrl}"']) {
    assert.equal(rawUrlAttributes(`<a ${bad}>`).length, 1, bad);
  }
  assert.deepEqual(rawUrlAttributes('const link = safeUrl(r.url); `<a href="${esc(link)}">` `<a href="${esc(rawUrl)}">`'), ['esc(rawUrl)']);
  assert.deepEqual(rawUrlAttributes('const videoUrl = safeUrl(x.url); `<a href="${esc(videoUrl)}">`'), []);
  // Issue #26: an expression without the letters "url", and a name with one unsafe assignment among safe ones.
  assert.deepEqual(rawUrlAttributes('<a href="${esc(r.video)}">'), ['esc(r.video)']);
  assert.deepEqual(rawUrlAttributes('<img src="${thumb}">'), ['thumb']);
  assert.deepEqual(rawUrlAttributes('<a href="${esc(a.link || safeUrl(b))}">'), ['esc(a.link || safeUrl(b))']);
  assert.deepEqual(rawUrlAttributes(
    'let link = safeUrl(r.url); if (x) link = r.creator.url; `<a href="${esc(link)}">`'), ['esc(link)']);
  assert.deepEqual(rawUrlAttributes('let link = safeUrl(r.url); if (link == null) link = safeUrl(b); `<a href="${esc(link)}">`'), []);
  assert.deepEqual(rawUrlAttributes('const href = safeUrl(v.url); `<a href="#/">` `<a class="b" href="${esc(href)}">`'), [], 'attribute text is no assignment');
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v); `<iframe src="${esc(src)}">`'), []);
  assert.deepEqual(rawUrlAttributes('const src = v && embedUrl(v); `<iframe src="${esc(src)}">`'), []);
  assert.deepEqual(rawUrlAttributes('const src = v && v.url; `<iframe src="${esc(src)}">`'), ['esc(src)']);
  assert.deepEqual(rawUrlAttributes('const { link } = r; `<a href="${esc(link)}">`'), ['esc(link)'], 'destructured: never assigned from safeUrl');
  // Issue #58: the browser trims the value before it reads the scheme, and a builder may give an empty value.
  assert.deepEqual(rawUrlAttributes('<a href=" ${r.url}">'), ['r.url']);
  assert.deepEqual(rawUrlAttributes("<a href='\n  ${esc(r.url)}'>"), ['esc(r.url)']);
  assert.deepEqual(rawUrlAttributes('<a href="${esc(safeUrl(a))}${b}">'), ['b']);
  assert.deepEqual(rawUrlAttributes('<a href="${esc(safeUrl(a))} ${esc(b)}">'), ['esc(b)']);
  assert.deepEqual(rawUrlAttributes('<a href=${safeUrl(a)}${b}>'), ['b']);
  assert.deepEqual(rawUrlAttributes('<a href="${safeUrl(a)}${safeUrl(b)}">'), []);
  for (const good of ['href="${esc(safeUrl(r.creator.url))}"', "src='${esc(watchUrl(r.video, t))}'", 'href="#/r/${esc(r.id)}"',
    'href="${recipeHash(a)}/${b}"', 'href="#/r/${a}${b}"']) {
    assert.deepEqual(rawUrlAttributes(`<a ${good}>`), [], good);
  }
});

test('the raw-URL scan needs the builder to make the whole value', () => {
  // A fallback after the builder reaches the attribute unchecked when the builder returns null.
  assert.deepEqual(rawUrlAttributes('<iframe src="${esc(embedUrl(v) || r.video.url)}">'), ['esc(embedUrl(v) || r.video.url)']);
  assert.deepEqual(rawUrlAttributes('<a href="${safeUrl(a) ?? a}">'), ['safeUrl(a) ?? a']);
  assert.deepEqual(rawUrlAttributes('<a href="${esc(recipeHash(r.id)) + r.url}">'), ['esc(recipeHash(r.id)) + r.url']);
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v) || v.url; `<iframe src="${esc(src)}">`'), ['esc(src)']);
  assert.deepEqual(rawUrlAttributes('const src = v && embedUrl(v) || v.url; `<iframe src="${esc(src)}">`'), ['esc(src)']);
  // Issue #58: a fallback on the next line, a logical or other compound assignment.
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v)\n  || v.url;\n`<iframe src="${esc(src)}">`'), ['esc(src)']);
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v) ||\n  v.url\n`<iframe src="${esc(src)}">`'), ['esc(src)']);
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v) // the player\n  ?? v.url\n`<iframe src="${esc(src)}">`'), ['esc(src)']);
  // A whole-line comment between the call and the fallback does not end the statement.
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v)\n// fallback\n|| v.url\n`<iframe src="${esc(src)}">`'), ['esc(src)']);
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v)\n  /* fallback */\n  ?? v.url;\n`<iframe src="${esc(src)}">`'), ['esc(src)']);
  for (const op of ['||=', '??=', '&&=', '+=']) {
    assert.deepEqual(rawUrlAttributes(`let link = safeUrl(a); link ${op} r.url; \`<a href="\${esc(link)}">\``), ['esc(link)'], op);
  }
  assert.deepEqual(rawUrlAttributes('let link = safeUrl(a); link += safeUrl(b); `<a href="${esc(link)}">`'), ['esc(link)'], '+= appends');
  assert.deepEqual(rawUrlAttributes('let link = safeUrl(a); link ??= safeUrl(b); `<a href="${esc(link)}">`'), []);
  // `||=` and `??=` keep a value already there, so they make a local safe only after a plain `=` from a builder.
  assert.deepEqual(rawUrlAttributes('let { link } = r; link ??= safeUrl(b); `<a href="${esc(link)}">`'), ['esc(link)'], 'destructured');
  assert.deepEqual(rawUrlAttributes('function f(link) { link ||= safeUrl(b); return `<a href="${esc(link)}">`; }'), ['esc(link)'], 'parameter');
  assert.deepEqual(rawUrlAttributes('let link = r.url; link ??= safeUrl(b); `<a href="${esc(link)}">`'), ['esc(link)'], 'plain = not built');
  assert.deepEqual(rawUrlAttributes('let link; link = safeUrl(a); link ||= safeUrl(b); `<a href="${esc(link)}">`'), [], 'plain reassignment');
  // A destructuring or parameter default applies only when the value is undefined, so a hostile value passes it:
  // it is no plain `=`. A later plain `=` from a builder still makes the local safe.
  const A = '`<a href="${esc(link)}">`';
  for (const code of [
    `const { link = safeUrl(x) } = r; ${A}`,
    `let { a: link = safeUrl(x) } = r; ${A}`,
    `const { a: { link = safeUrl(x) } } = r; ${A}`,
    `const [link = safeUrl(x)] = list; ${A}`,
    `for (const { link = safeUrl(x) } of list) ${A}`,
    `function f(link = safeUrl(x)) { return ${A}; }`,
    `function f(/* a ( */ link = safeUrl(x)) { // it's a link (or not\n  return ${A}; }`,
    `function f(a, { link = safeUrl(x) } = {}) { return ${A}; }`,
    `const f = (link = safeUrl(x)) => ${A};`,
    `const f = async (a, link = safeUrl(x)) => { return ${A}; };`,
    `const o = { m(link = safeUrl(x)) { return ${A}; } };`,
    `list.map(({ link = safeUrl(x) }) => ${A});`,
    `\`\${list.map(({ link = safeUrl(x) }) => ${A})}\``,
    // `catch (…)` takes only a binding, so its brackets are a parameter list too.
    `try { f(); } catch ({ link = safeUrl(x) }) { ${A}; }`,
    `try { f(); } catch ([link = safeUrl(x)]) { ${A}; }`,
  ]) assert.deepEqual(rawUrlAttributes(code), ['esc(link)'], code);
  for (const code of [
    `function f(link = safeUrl(x)) { link = safeUrl(link); return ${A}; }`,
    `let { link = safeUrl(x), other } = r; link = safeUrl(link); ${A}`,
    `let link; if (a) { link = safeUrl(x); } ${A}`,
    `let link; if (link = safeUrl(x)) { use(link); } ${A}`,
    `let link; f(a, link = safeUrl(x)); ${A}`,
    `let link; const list = [link = safeUrl(x)]; ${A}`,
    `let link; try { f(); } catch (e) { link = safeUrl(x); } ${A}`,
  ]) assert.deepEqual(rawUrlAttributes(code), [], code);
  // A default that is not built still fails, even with a later plain built `=` (the order is not read).
  assert.deepEqual(rawUrlAttributes(`function f(link = r.url) { link = safeUrl(link); return ${A}; }`), ['esc(link)']);
  // A statement that ends at a line break without a semicolon, or whose value starts on the next line.
  assert.deepEqual(rawUrlAttributes('const src = embedUrl(v)\nconst y = v.url\n`<iframe src="${esc(src)}">`'), []);
  assert.deepEqual(rawUrlAttributes('const src =\n  embedUrl(v, {\n    start: t,\n  });\n`<iframe src="${esc(src)}">`'), []);
  assert.deepEqual(rawUrlAttributes("const src = embedUrl(v) // it's the player\n// || v.url\n`<iframe src=\"${esc(src)}\">`"), []);
  // Still fine: one builder call, with nested calls and brackets inside it.
  assert.deepEqual(rawUrlAttributes('<a href="${esc(watchUrl(r.video, Math.max(0, s[i].t)))}">'), []);
  assert.deepEqual(rawUrlAttributes('<iframe src="${esc(v && embedUrl(v, { start: (t) }))}">'), []);
});

test('the raw-URL scan reads an expression to its matching brace', () => {
  // A nested template has its own `}`; the expression goes on past it.
  const nested = 'id ? `#/r/${esc(id)}` : next';
  assert.deepEqual(rawUrlAttributes('`<a href="${' + nested + '}">`'), [nested]);
  assert.deepEqual(rawUrlAttributes('<a href="${f({ a: "}" }, \'}\', `}`)}">'), ['f({ a: "}" }, \'}\', `}`)']);
  assert.deepEqual(rawUrlAttributes('<a href="${esc(safeUrl(`${a}`) || b)}">'), ['esc(safeUrl(`${a}`) || b)']);
  // No closing brace: the rest of the source, which is never safe.
  assert.deepEqual(rawUrlAttributes('<a href="${safeUrl(a)'), ['safeUrl(a)']);
});

/**
 * Expressions the scan cannot prove and a person has read. Each one only ever writes an in-page `#/` route:
 * the `href` option of the two feature modules defaults to one, and no caller passes another.
 * Each entry is the whole expression, so changing any part of it makes the scan fail again and it gets read again.
 */
const REVIEWED = {
  'public/features/editor-feature.js': ["editingId ? `#/r/${rb.esc(encodeURIComponent(editingId))}` : '#/'"],
  'public/features/shopping-list.mjs': ['esc(href(r.id))'],
  'public/features/week-plan.mjs': ['esc(href(r))'],
  'public/features/today.mjs': ['esc(href(recipe))'],
};

test('no renderer puts a URL from data into href or src without safeUrl', async () => {
  const files = [
    ...['recipe.js', 'queue.js', 'home.js', 'add.js'].map((f) => join(ROOT, 'public', 'ui', f)),
    ...(await readdir(join(ROOT, 'public', 'features'))).filter((f) => /\.m?js$/.test(f)).map((f) => join(ROOT, 'public', 'features', f)),
    join(ROOT, 'site', 'js', 'showcase-core.js'),
  ];
  for (const file of files) {
    const src = await readFile(file, 'utf8');
    const rel = file.slice(ROOT.length + 1).replace(/\\/g, '/'); // Windows paths use backslashes
    assert.deepEqual(rawUrlAttributes(src).filter((e) => !REVIEWED[rel]?.includes(e)), [], rel);
  }
});

test('a change anywhere in a reviewed expression fails the scan', async () => {
  const rel = 'public/features/editor-feature.js';
  const src = await readFile(join(ROOT, rel), 'utf8');
  const fallback = ": '#/'}\">";
  assert.ok(src.includes(fallback), 'the editor link falls back to #/');
  const changed = src.replace(fallback, ': backTo}">');
  assert.deepEqual(rawUrlAttributes(changed).filter((e) => !REVIEWED[rel].includes(e)),
    ["editingId ? `#/r/${rb.esc(encodeURIComponent(editingId))}` : backTo"]);
});
