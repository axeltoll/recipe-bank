// Replaces a build folder only once the new copy is complete (`npm run build` → dist/, `npm run site:stage` →
// dist-site/). `fill(dir)` writes the new copy into a temporary folder next to `target` (same parent, so the renames
// stay on one file system); then the old folder is renamed aside, the new one renamed into place and the old one
// removed. If `fill` or the swap fails, the temporary folder is removed and `target` is left as it was.
import { mkdir, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

// Dotfiles and dot-folders except .well-known (which a host serves), so also ._ AppleDouble files and editor locks
// (.#name); editor backups (name~, #name#); backup, merge, swap and temporary copies; the folder files Windows writes.
const STRAY = /^\.(?!well-known$)|~$|^#.*#$|\.(?:bak|orig|rej|swp|tmp)$|^(?:thumbs\.db|desktop\.ini)$/i;

/**
 * True for one file or folder name that is on the disk but not part of the project, so no upload ever holds it:
 * the one rule for npm run build (public/, lib/), npm run site:stage and the page list of npm run site:sync.
 * Git ignores most of these; a copy of the folder does not. Host files such as _headers and _redirects are kept.
 */
export function isStray(name) {
  return STRAY.test(name);
}

/** Fills a new folder with `fill(dir)` and swaps it in for `target`. Returns what `fill` returned. */
export async function replaceDir(target, fill) {
  const temp = `${target}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  const aside = `${temp}-old`;
  // A plain mkdir, not mkdtemp: the folder gets the usual permissions (mkdtemp makes it private to the owner).
  await mkdir(temp, { recursive: true });
  let result;
  try {
    result = await fill(temp);
    // rename cannot replace a folder that has files in it, so the old one is moved aside first.
    const hadTarget = await rename(target, aside).then(() => true, (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    try {
      await rename(temp, target);
    } catch (error) {
      if (hadTarget) await rename(aside, target);
      throw error;
    }
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
  await rm(aside, { recursive: true, force: true });
  return result;
}
