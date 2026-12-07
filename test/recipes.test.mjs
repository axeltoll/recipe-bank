import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateRecipe } from '../lib/recipe.mjs';
import { parseVideoUrl, PLATFORMS } from '../lib/video.mjs';

const DIR = resolve(import.meta.dirname, '..', 'recipes');

test('every recipe file passes the contract', async () => {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const r = JSON.parse(await readFile(join(DIR, f), 'utf8'));
    assert.deepEqual(validateRecipe(r, f.slice(0, -5)), [], f);
  }
});

test('the validator catches an invented amount on an unstated ingredient', () => {
  const r = {
    id: 'x', title: 'X', status: 'analyzed', summary: 's', analyzed: '2026-10-12',
    video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' },
    creator: { name: 'c' }, tags: [],
    components: [{ name: 'a', steps: [], ingredients: [{ item: 'Salt', key: 'salt', amount: '1 tsp', basis: 'unstated' }] }],
  };
  assert.ok(validateRecipe(r, 'x').some((e) => e.includes('amount must be null')));
});

test('recipe video validation accepts the new platforms and only explicit HTTPS web sources', async () => {
  const [file] = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  const recipe = JSON.parse(await readFile(join(DIR, file), 'utf8'));
  for (const url of [
    'https://facebook.com/watch?v=12345', 'https://fb.watch/AbC123/',
    'https://pinterest.com/pin/12345/', 'https://pin.it/AbC123',
    'https://x.com/kitchen/status/12345', 'https://example.com/recipe-video',
  ]) {
    const video = parseVideoUrl(url, { allowWeb: true });
    assert.deepEqual(validateRecipe({ ...recipe, video }), [], url);
    const errors = validateRecipe({ ...recipe, video: { ...video, platform: 'youtube' } });
    assert.ok(errors.some((e) => /video\.(?:url|platform)/.test(e)), url);
    if (video.id) {
      assert.ok(validateRecipe({ ...recipe, video: { ...video, id: 'wrong' } })
        .some((e) => e.includes('video.id')));
    } else {
      assert.ok(validateRecipe({ ...recipe, video: { ...video, id: 'invented' } })
        .some((e) => e.includes('video.id')));
      const { id, ...withoutId } = video;
      assert.deepEqual(validateRecipe({ ...recipe, video: withoutId }), []);
    }
  }
  const bad = { ...recipe, video: { platform: 'web', id: null, url: 'http://example.com/video' } };
  const [message] = validateRecipe(bad);
  for (const { label } of PLATFORMS) assert.ok(message.includes(label), label);
  assert.ok(validateRecipe({ ...bad, video: { ...bad.video, url: 'https://facebook.com/reel/abc' } }).length);
});

// A recipe file is untrusted JSON: an object where a string belongs (`{"toString": 1}` cannot even be printed)
// must come back as a problem, never as a throw. Every field of a real recipe is replaced in turn.
test('validateRecipe and videoKey return instead of throwing on any value in any field', async () => {
  const { videoKey } = await import('../lib/video.mjs');
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  const base = JSON.parse(await readFile(join(dir, 'gochujang-chicken-thighs.json'), 'utf8'));
  const values = ['{"toString":1}', '{"toString":1,"valueOf":1}', '[{"toString":1}]', 'null', '5', '[]', '{}'];
  const paths = [];
  const walk = (value, path) => {
    if (path.length) paths.push(path);
    if (value && typeof value === 'object') for (const key of Object.keys(value)) walk(value[key], [...path, key]);
  };
  walk(base, []);
  const thrown = [];
  for (const path of paths) for (const text of values) {
    const r = structuredClone(base);
    let at = r;
    for (const key of path.slice(0, -1)) at = at[key];
    at[path.at(-1)] = JSON.parse(text);
    for (const [name, call] of [['validateRecipe', () => validateRecipe(r, base.id)], ['videoKey', () => videoKey(r.video)]]) {
      try {
        const out = call();
        if (name === 'validateRecipe' && !Array.isArray(out)) thrown.push(`${name} ${path.join('.')} = ${text}: no list`);
      } catch (e) {
        thrown.push(`${name} ${path.join('.')} = ${text}: ${e.message}`);
      }
    }
  }
  assert.deepEqual(thrown, []);
  // The problem is still named.
  assert.ok(validateRecipe({ ...base, id: { toString: 1 } }, base.id).some((m) => m.startsWith('id ')));
  assert.ok(validateRecipe({ ...base, uploaded: { toString: 1 } }).includes('uploaded must be YYYY-MM-DD'));
  // Strings keep their key exactly.
  assert.equal(videoKey(base.video), `${base.video.platform}:${base.video.id}`);
});
