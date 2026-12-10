// Every relative link and #anchor in the repository's Markdown files leads somewhere, and so does every link the
// website makes to a file in the repository on GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
// Folders with no docs of this repository: dependencies, build output, local capture and agent folders.
const SKIP = new Set(['node_modules', 'dist', 'dist-site', 'evidence']);

async function markdownFiles(dir = ROOT) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && !SKIP.has(e.name)) out.push(...await markdownFiles(join(dir, e.name)));
    } else if (e.isFile() && e.name.endsWith('.md')) out.push(join(dir, e.name));
  }
  return out;
}

const withoutFences = (md) => md.replace(/^ *(```|~~~)[\s\S]*?^ *\1 *$/gm, '');

/** The anchors GitHub gives the headings of a Markdown text. */
function anchors(md) {
  const seen = new Map();
  return new Set([...withoutFences(md).matchAll(/^#{1,6} +(.+?) *#*$/gm)].map(([, heading]) => {
    const slug = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replaceAll(' ', '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    return n ? `${slug}-${n}` : slug;
  }));
}

/** The relative links of a Markdown text: inline links and images, and link definitions. */
const links = (md) => [...withoutFences(md).replace(/`[^`\n]*`/g, '')
  .matchAll(/\]\(<?([^)\s>]+)>?[^)]*\)|^\[[^\]]+\]: *(?:<([^>\n]+)>|(\S+))/gm)]
  .map((m) => m[1] ?? m[2] ?? m[3]).filter((href) => !/^[a-z][a-z0-9+.-]*:/i.test(href));

/** Why `href`, seen in `file`, leads nowhere, or null. */
async function problem(file, href) {
  const [path, anchor] = href.split('#');
  const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
  const where = `${relative(ROOT, file)}: ${href}`;
  if (relative(ROOT, target).startsWith('..')) return `${where} leaves the repository`;
  try { await access(target); } catch { return `${where} does not exist`; }
  if (anchor && target.endsWith('.md') && !anchors(await readFile(target, 'utf8')).has(anchor)) return `${where} has no such heading`;
  return null;
}

test('the helpers read links and headings as GitHub does', () => {
  assert.deepEqual([...anchors('# A `b.mjs` & c\n```\n# not a heading\n```\n## Same\n## Same\n')], ['a-bmjs--c', 'same', 'same-1']);
  assert.deepEqual(links('[a](x.md#y) ![i](<p.png>) `[no](z.md)` [w](https://e.example)\n[ref]: r.md\n'), ['x.md#y', 'p.png', 'r.md']);
  assert.deepEqual(links('[a]: <r.md#b>\n[b]: <two words.md> "Title"\n'), ['r.md#b', 'two words.md']);
  // A file checked out with Windows line ends reads the same.
  assert.deepEqual([...anchors('# A\r\n```js\r\n# not a heading\r\n```\r\n## B ##\r\n')], ['a', 'b']);
  assert.deepEqual(links('~~~\r\n[no](z.md)\r\n~~~\r\n[a](x.md)\r\n[b]: r.md\r\n[c]: <s.md>\r\n'), ['x.md', 'r.md', 's.md']);
});

test('every relative link and anchor in the Markdown files resolves', async () => {
  const files = await markdownFiles();
  assert.ok(files.some((f) => f.endsWith('README.md')));
  const problems = [];
  let count = 0;
  for (const file of files) {
    for (const href of links(await readFile(file, 'utf8'))) {
      count += 1;
      problems.push(await problem(file, href));
    }
  }
  assert.ok(count > 0, 'links were found');
  assert.deepEqual(problems.filter(Boolean), []);
});

test('every link from the website to a file in the repository resolves', async () => {
  const site = join(ROOT, 'site');
  const problems = [];
  let count = 0;
  for (const name of (await readdir(site)).filter((f) => f.endsWith('.html'))) {
    const html = await readFile(join(site, name), 'utf8');
    for (const [, path] of html.matchAll(/href="https:\/\/github\.com\/axeltoll\/recipe-bank\/(?:blob|tree)\/main\/([^"?]+)"/g)) {
      count += 1;
      const found = await problem(join(ROOT, 'README.md'), path);
      if (found) problems.push(`${name}: ${path}`);
    }
  }
  assert.ok(count > 0, 'links were found');
  assert.deepEqual(problems, []);
});
