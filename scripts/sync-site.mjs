// Keeps the static pages of the public site (site/) in step with its two data files (`npm run site:sync`):
//
//   site/data/features.json  ->  the feature and roadmap groups on the home page and the status notes in the
//                                docs, so every page is complete without JavaScript
//   site/data/site.json      ->  canonical, og:url, og:image and its alt text in every page, robots.txt, sitemap.xml,
//                                and the live demo link (demoUrl) on the home page and in getting started
//
// The pages are hand-written HTML. This script only rewrites the lines between marker comments:
//
//   <!-- gen:features:shipped -->  ...  <!-- /gen:features:shipped -->     (also :next and :planned)
//   <!-- gen:status:<feature id> -->  ...  <!-- /gen:status:<feature id> -->
//   <!-- gen:meta -->  ...  <!-- /gen:meta -->
//   <!-- gen:demo:button -->  ...  <!-- /gen:demo:button -->    (also :note)
//
// It is not a build step: the site is served as it is in the repository. test/site.test.mjs fails when a
// page, robots.txt or sitemap.xml differs from what this script would write.

import './node-version.mjs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { STATUSES, esc, renderGroup, renderStatusNote, validateFeatures } from '../site/js/features-core.js';
import { isMain } from './is-main.mjs';
import { isStray } from './replace-dir.mjs';

export const SITE = resolve(import.meta.dirname, '..', 'site');
/** Stands in for the address while site.json has no baseUrl. `.invalid` can never be a real host. */
export const PLACEHOLDER_BASE = 'https://base-url.invalid';
/** Pages that search engines should not list. */
export const NOINDEX = ['404.html'];

// The newline after the opening marker is captured, so a CRLF page is matched and keeps its line endings.
const BLOCK = /^([ \t]*)<!-- gen:([a-z0-9:-]+) -->(\r?\n)([\s\S]*?)^[ \t]*<!-- \/gen:\2 -->/gm;

/**
 * The base URL from site.json without trailing slashes, or '' when it is not set. Throws on a bad value: it must
 * parse as an https address with a host (a path is allowed), without query, fragment or credentials.
 */
export function baseUrl(site) {
  const raw = String(site?.baseUrl ?? '').trim();
  if (!raw) return '';
  let url = null;
  // `@` and a backslash are refused before parsing: URL() reads `https://@host` as no credentials and a backslash as `/`.
  if (/^https:\/\/[^\s"'<>/]+(\/[^\s"'<>]*)?$/.test(raw) && !/[?#@\\]/.test(raw)) {
    try { url = new URL(raw); } catch { /* reported below */ }
  }
  if (!url || url.protocol !== 'https:' || !url.hostname || url.search || url.hash || url.username || url.password) {
    throw new Error(`site.json baseUrl must be an https address with a host and no query, fragment or credentials, got "${raw}"`);
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** ogImage from site.json: a relative path to a file inside site/ (no scheme, no leading slash, no ..). */
export function ogImagePath(site) {
  const raw = String(site?.ogImage ?? '').trim();
  const parts = raw.split('/');
  if (!/^[\w.\/-]+$/.test(raw) || raw.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`site.json ogImage must be a relative path inside site/, got "${raw}"`);
  }
  return raw;
}

/**
 * demoUrl from site.json: the https origin of the read-only copy of the dashboard (the static export), or ''
 * when there is none. Only a bare origin is accepted (no path, query, credentials or port), so the link the
 * pages carry is exactly the origin the tests allow. Throws on a bad value.
 */
export function demoUrl(site) {
  const raw = String(site?.demoUrl ?? '').trim();
  if (!raw) return '';
  let url = null;
  try { url = new URL(raw); } catch { /* reported below */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || raw.replace(/\/$/, '') !== url.origin) {
    throw new Error(`site.json demoUrl must be a bare https origin such as https://demo.example, got "${raw}"`);
  }
  return url.origin;
}

/** The names of the live demo blocks: gen:demo:button and gen:demo:note. */
export const DEMO_BLOCKS = ['button', 'note'];

/**
 * The live demo blocks: a secondary button for the hero, and one sentence for getting started. Empty without a
 * demoUrl. null for a name that is not in DEMO_BLOCKS, checked first, so an unknown block is never emptied.
 */
export function demoLines(site, kind) {
  if (!DEMO_BLOCKS.includes(kind)) return null;
  const url = demoUrl(site);
  if (!url) return [];
  if (kind === 'button') return [`<a class="btn btn-ghost" data-cta="demo" href="${esc(url)}">Live demo</a>`];
  return [`<p>To look around before you install, the <a href="${esc(url)}">live demo</a> is a read-only copy of the dashboard with the project's own recipe collection, rebuilt from the <code>main</code> branch.</p>`];
}

/**
 * The public address of a page, without ".html": static hosts such as Cloudflare Pages serve page.html at
 * /page and redirect the .html address there, so the canonical address is the one that does not redirect.
 * index.html is the folder itself. Links between the pages keep ".html", which works on any static server.
 */
export const pageUrl = (base, page) => `${base}/${page === 'index.html' ? '' : page.replace(/\.html$/, '')}`;

/**
 * The .html files in site/, sorted by name. The site is flat: every page sits in the root of the folder. A stray file
 * (isStray in replace-dir.mjs) is never a page: an editor's lock (.#page.html) or a macOS ._page.html is not
 * published (npm run site:stage).
 */
export async function listPages(dir = SITE) {
  return (await readdir(dir)).filter((f) => f.endsWith('.html') && !isStray(f)).sort();
}

/** Pages for the sitemap: the home page first, then the rest by name, without the not-found page. */
export const sitemapPages = (pages) =>
  ['index.html', ...pages.filter((p) => p !== 'index.html' && !NOINDEX.includes(p))];

export function metaLines(site, page) {
  const base = baseUrl(site);
  if (!base) {
    return ['<!-- baseUrl in data/site.json is empty. Once it is set, npm run site:sync writes canonical, og:url and og:image here. -->'];
  }
  // Escaped like every other value written into the pages: the checks above are not the only line of defence.
  const url = esc(pageUrl(base, page));
  const alt = String(site?.ogImageAlt ?? '').trim();
  return [
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${esc(`${base}/${ogImagePath(site)}`)}">`,
    // Open Graph reads og:image:alt as a detail of the og:image before it, so it comes directly after.
    ...(alt ? [`<meta property="og:image:alt" content="${esc(alt)}">`] : []),
  ];
}

export function renderRobots(site) {
  const base = baseUrl(site) || PLACEHOLDER_BASE;
  return ['User-agent: *', 'Allow: /', '', `Sitemap: ${base}/sitemap.xml`, ''].join('\n');
}

export function renderSitemap(site, pages) {
  const base = baseUrl(site) || PLACEHOLDER_BASE;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...sitemapPages(pages).map((p) => `  <url><loc>${esc(pageUrl(base, p))}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
}

/** The lines for one marker block, by its name. Throws on a name this script does not know. */
export function blockLines(name, page, { site, features }) {
  if (name === 'meta') return metaLines(site, page);
  if (name.startsWith('demo:')) {
    const lines = demoLines(site, name.slice(5));
    if (lines) return lines;
  }
  const colon = name.indexOf(':');
  if (colon < 0) throw new Error(`${page}: unknown block gen:${name}`);
  const [kind, arg] = [name.slice(0, colon), name.slice(colon + 1)];
  if (kind === 'features' && STATUSES.includes(arg)) return renderGroup(features.features, arg);
  if (kind === 'status') {
    const feature = features.features.find((f) => f.id === arg);
    if (!feature) throw new Error(`${page}: gen:${name} names a feature that is not in features.json`);
    return [renderStatusNote(feature)];
  }
  throw new Error(`${page}: unknown block gen:${name}`);
}

/** Returns the page with every marker block rewritten from the data. Text outside the blocks is untouched. */
export function syncPage(html, page, data) {
  return html.replace(BLOCK, (all, indent, name, nl) => {
    const lines = blockLines(name, page, data);
    return `${indent}<!-- gen:${name} -->${nl}${lines.map((l) => `${indent}${l}${nl}`).join('')}${indent}<!-- /gen:${name} -->`;
  });
}

/** The names of the marker blocks in a page, in order. */
export const blockNames = (html) => [...html.matchAll(BLOCK)].map((m) => m[2]);

export async function loadData(dir = SITE) {
  const json = async (rel) => JSON.parse(await readFile(join(dir, rel), 'utf8'));
  const data = { site: await json('data/site.json'), features: await json('data/features.json') };
  const errs = validateFeatures(data.features);
  if (errs.length) throw new Error(`site/data/features.json is not valid:\n  ${errs.join('\n  ')}`);
  baseUrl(data.site);
  demoUrl(data.site);
  return data;
}

/**
 * What `npm run site:sync` would rewrite in `dir`, without writing: `changes` lists each page, robots.txt or
 * sitemap.xml that differs from what the data files give, as { rel, next }. Also used by npm run site:stage.
 */
export async function syncChanges(dir = SITE) {
  const data = await loadData(dir);
  const pages = await listPages(dir);
  const changes = [];
  const read = (rel) => readFile(join(dir, rel), 'utf8').catch(() => null);
  const compare = async (rel, next, before) => {
    if ((before === undefined ? await read(rel) : before) !== next) changes.push({ rel, next });
  };
  for (const page of pages) {
    const before = await readFile(join(dir, page), 'utf8');
    await compare(page, syncPage(before, page, data), before);
  }
  await compare('robots.txt', renderRobots(data.site));
  await compare('sitemap.xml', renderSitemap(data.site, pages));
  return { data, changes };
}

if (isMain(import.meta.url)) {
  const { data, changes } = await syncChanges();
  for (const { rel, next } of changes) await writeFile(join(SITE, rel), next);
  const changed = changes.map(({ rel }) => rel);
  console.log(changed.length ? `site: rewrote ${changed.join(', ')}` : 'site: already in step with data/');
  if (!baseUrl(data.site)) console.log('site: baseUrl is empty, so no canonical or og:url was written (see site/README.md)');
}
