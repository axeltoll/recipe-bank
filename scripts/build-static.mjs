// Builds a static copy of the dashboard in dist/ for Cloudflare Pages (`npm run build`, deploy with `npm run deploy`).
// The two read APIs become plain JSON files; the page is marked data-static="1", so app.js reads those files, hides
// "Remove", turns "Add video" into a copy-a-request message (there is no server to queue to), makes the recipe editor
// offer "Download JSON" instead of saving, and turns pack import off. Nothing in dist/ tries to write.
// public/features/ is copied with the rest of public/, so the feature modules work the same in the static copy.
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { loadQueue, loadRecipes, dataPaths } from '../server.mjs';
import { videoKey } from '../lib/video.mjs';
import { isMain } from './is-main.mjs';
import { isStray, replaceDir } from './replace-dir.mjs';

const ROOT = resolve(import.meta.dirname, '..');

/**
 * Whether a file or folder found in public/ or lib/ belongs in the copy, by its name: not a stray file (isStray in
 * replace-dir.mjs, the one rule for every upload: dotfiles such as .DS_Store, .env or an editor's .index.html.swp,
 * which records the user, the machine and the file's full path, but not .well-known; backups and temporary copies;
 * Thumbs.db, desktop.ini).
 */
export const publishable = (path) => !isStray(basename(path));

// cp() takes the folder as it is on the disk. A stray file is left out (publishable), and a symbolic link is
// refused: cp would copy it as a link to an absolute path on this machine, and the upload would follow it.
const projectFilesOf = (root) => async (src) => {
  if (src === root) return true;
  if (!publishable(src)) return false;
  if ((await lstat(src)).isSymbolicLink()) {
    throw new Error(`${join(basename(root), relative(root, src))} is a symbolic link; the static copy takes regular files and folders only.`);
  }
  return true;
};

/**
 * Build the static site into `outDir`. Throws (without touching `outDir`) when a recipe file is invalid or any
 * later step fails: the copy is built next to `outDir` and replaces it only once complete. `publicDir` is the
 * dashboard folder to copy (public/; tests pass another).
 * Returns { recipes, queue } counts.
 *
 * The data is this repository's, never RECIPE_BANK_DIR's: `npm run deploy` publishes dist/, and a shell
 * that set the variable for a private bank must not publish that bank and its queue notes by accident.
 * Another folder is used only when it is passed here as `dataDir` (or as `recipesDir` / `queueFile`).
 */
// The tag's attributes: a quoted value may hold a ">", so the tag ends at the first ">" outside quotes. The name
// ends at a space or ">", so a custom element such as <html-foo> is not the <html> tag.
const HTML_TAG = /<html(?=[\s>])((?:[^>"']|"[^"]*"|'[^']*')*)>/i;

/**
 * `html` with data-static="1" added to its <html> tag, whatever the tag's case, quotes or other attributes.
 * Without the marker the copy's editor, Add video and pack import would try to write, so a page with no <html>
 * tag throws instead of passing unmarked.
 */
export function markStatic(html) {
  if (!HTML_TAG.test(html)) throw new Error('public/index.html has no <html> tag to mark as static.');
  return html.replace(HTML_TAG, (_, attrs) => `<html${attrs} data-static="1">`);
}

export async function buildStatic({ outDir = join(ROOT, 'dist'), dataDir = ROOT, recipesDir, queueFile, publicDir = join(ROOT, 'public') } = {}) {
  const data = dataPaths(dataDir);
  recipesDir ??= data.recipesDir;
  queueFile ??= data.queueFile;
  const { recipes, invalid } = await loadRecipes(recipesDir);
  if (invalid.length) {
    throw Object.assign(new Error(`Invalid recipe files, fix them first (npm run validate): ${invalid.map((i) => i.file).join(', ')}`), { invalid });
  }
  const done = new Set(recipes.map((r) => videoKey(r.video)));
  const queue = (await loadQueue(queueFile)).map((q) => (done.has(videoKey(q.video)) ? { ...q, status: 'done' } : q));

  // Built into a temporary folder and swapped in only when complete: a failed build leaves the previous dist/ as it was.
  await replaceDir(outDir, async (dir) => {
    await cp(publicDir, dir, { recursive: true, filter: projectFilesOf(publicDir) });
    await cp(join(ROOT, 'lib'), join(dir, 'lib'), { recursive: true, filter: projectFilesOf(join(ROOT, 'lib')) });
    await mkdir(join(dir, 'api'), { recursive: true });
    await writeFile(join(dir, 'api', 'recipes.json'), JSON.stringify({ recipes, invalid: [] }));
    await writeFile(join(dir, 'api', 'queue.json'), JSON.stringify({ queue }));

    const index = join(dir, 'index.html');
    await writeFile(index, markStatic(await readFile(index, 'utf8')));
    await writeFile(join(dir, '_headers'), [
      '/lib/*',
      '  Content-Type: text/javascript; charset=utf-8',
      '/features/*.mjs',
      '  Content-Type: text/javascript; charset=utf-8',
      '/api/*',
      '  Cache-Control: no-cache',
      '',
    ].join('\n'));
  });
  return { recipes: recipes.length, queue: queue.length };
}

if (isMain(import.meta.url)) {
  try {
    const n = await buildStatic();
    console.log(`dist/: ${n.recipes} recipes, ${n.queue} queued`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
