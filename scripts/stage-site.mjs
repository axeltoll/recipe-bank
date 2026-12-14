// Stages the public website for upload (`npm run site:stage`): copies site/ into dist-site/ (git-ignored),
// without the files the pages do not need (site/README.md, "What a deploy needs"). Refuses while
// data/site.json has no baseUrl, because the pages would then have no canonical address, no og:image, and a
// robots.txt and sitemap.xml written for a placeholder host, and while npm run site:sync would still change a
// page, robots.txt or sitemap.xml (a stage would publish them stale). Uploads nothing: point the host at dist-site/.

import { cp, readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { baseUrl, ogImagePath, SITE, syncChanges } from './sync-site.mjs';
import { isMain } from './is-main.mjs';
import { isStray, replaceDir } from './replace-dir.mjs';

export const STAGE = resolve(import.meta.dirname, '..', 'dist-site');
/** Paths inside site/ that are not needed by the pages. */
export const LEFT_OUT = ['README.md', 'brand.json'];

/**
 * True for a path (relative to site/, forward slashes) that goes into the upload. Stray files on the disk
 * (.DS_Store, .env, backups, temporary files; isStray in replace-dir.mjs) never do, in any folder.
 */
export const ships = (rel) => !LEFT_OUT.includes(rel) && !rel.split('/').some(isStray);

/** Checks the publishing settings and returns the base URL. Throws when the site is not ready to publish. */
export function checkSettings(site) {
  const base = baseUrl(site);
  if (!base) throw new Error('site/data/site.json has no baseUrl: set it and run npm run site:sync first (site/README.md, "Publishing settings")');
  const og = ogImagePath(site);
  if (!og.endsWith('.png')) throw new Error(`site/data/site.json ogImage must be the PNG export (social platforms do not read SVG), got "${og}"`);
  return base;
}

/** Every file in `dir`, as paths relative to it with forward slashes, sorted. */
export async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return out.sort();
}

/** Replaces `to` with a copy of the files of `from` that ship, only once every copy succeeded. Returns the staged paths. */
export async function stageSite({ from = SITE, to = STAGE } = {}) {
  const site = JSON.parse(await readFile(join(from, 'data/site.json'), 'utf8'));
  checkSettings(site);
  const files = (await listFiles(from)).filter(ships);
  if (!files.includes(ogImagePath(site))) throw new Error(`${ogImagePath(site)} is missing: export it from assets/og.svg first`);
  const { changes } = await syncChanges(from);
  if (changes.length) {
    throw new Error(`site/ is not in step with data/site.json and data/features.json (${changes.map(({ rel }) => rel).join(', ')}): run npm run site:sync first`);
  }
  // Copied into a temporary folder and swapped in only when complete: a failed copy leaves the previous stage as it was.
  await replaceDir(to, async (dir) => {
    for (const rel of files) await cp(join(from, rel), join(dir, rel));
  });
  return files;
}

if (isMain(import.meta.url)) {
  try {
    const files = await stageSite();
    console.log(`site: staged ${files.length} files in ${relative(process.cwd(), STAGE) || '.'}/ (left out: ${LEFT_OUT.join(', ')})`);
    for (const file of files) console.log(`  ${file}`);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
