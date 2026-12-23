// Test helpers: small valid recipes, a temporary data folder and a script runner.
// Not a test file itself (npm test only runs test/*.test.mjs).

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exportPack, serializePack } from '../../lib/pack.mjs';

export const ROOT = resolve(import.meta.dirname, '..', '..');
const exec = promisify(execFile);

/**
 * An 11-character YouTube-style id, different for every n: testvideo01 … testvideo99, then
 * testvide100 … testvide999, testvid1000 and so on (the prefix shrinks as the number grows).
 */
export function videoId(n) {
  const digits = String(n).padStart(2, '0');
  if (!/^\d{2,11}$/.test(digits)) throw new RangeError(`videoId needs a whole number from 0 to 11 digits, not ${n}`);
  return 'testvideo'.slice(0, 11 - digits.length) + digits;
}

/** A small recipe that passes validateRecipe, for video number `n`. */
export function makeRecipe(id, n, extra = {}) {
  return {
    id,
    title: `Recipe ${id}`,
    status: 'analyzed',
    video: { platform: 'youtube', id: videoId(n), url: `https://www.youtube.com/shorts/${videoId(n)}` },
    creator: { name: 'A creator', handle: '@creator', url: 'https://www.youtube.com/@creator' },
    uploaded: '2026-10-01',
    analyzed: '2026-11-01',
    summary: 'A test recipe.',
    serves: null,
    tags: ['test'],
    components: [{
      name: 'Main',
      ingredients: [
        { item: 'Eggs', key: 'egg', amount: '2', basis: 'spoken' },
        { item: 'Salt', key: 'salt', amount: null, basis: 'unstated' },
      ],
      steps: [{ text: 'Whisk the eggs with salt.', t: 3 }],
    }],
    ...extra,
  };
}

/** How many recipes longLinkPackText holds; their ids are `<id>-1` … `<id>-5`. */
export const LONG_LINK_RECIPES = 5;

/**
 * Pack JSON text well under MAX_PACK_CHARS (about 251,000 characters) holding five web recipes whose links grow past
 * the limit together once they are canonical: percent-encoding turns each of their 50,000 CJK characters into nine.
 * Each canonical recipe (about 451,000 bytes) stays under the cap on one recipe (MAX_RECIPE_BYTES, 500,000); the five
 * together are about 2,250,000 characters.
 */
export function longLinkPackText(id = 'long-link', n = 1) {
  const recipes = Array.from({ length: LONG_LINK_RECIPES }, (_, i) => makeRecipe(`${id}-${i + 1}`, n + i, {
    video: { platform: 'web', id: null, url: `https://example.com/${i}/${'\u4e2d'.repeat(50_000)}` },
  }));
  return serializePack(exportPack(recipes, { title: 'Long link' }));
}

/** A temporary data folder with recipes/ and data/, holding the given recipes. */
export async function tempBank(recipes = []) {
  const dir = await mkdtemp(join(tmpdir(), 'recipe-bank-test-'));
  await mkdir(join(dir, 'recipes'));
  await mkdir(join(dir, 'data'));
  for (const r of recipes) await writeRecipe(dir, r);
  return dir;
}

export const recipeText = (r) => JSON.stringify(r, null, 2) + '\n';

export async function writeRecipe(dir, r, name = `${r.id}.json`) {
  await writeFile(join(dir, 'recipes', name), typeof r === 'string' ? r : recipeText(r));
}

/** Run scripts/<script> with Node; resolves to { code, stdout, stderr } whatever the exit code. */
export async function runScript(script, args = [], env = {}) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [join(ROOT, 'scripts', script), ...args], {
      env: { ...process.env, ...env },
      cwd: ROOT,
    });
    return { code: 0, stdout, stderr };
  } catch (e) {
    if (typeof e.code !== 'number') throw e;
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}
