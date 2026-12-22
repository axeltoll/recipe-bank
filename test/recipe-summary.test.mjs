import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// CLAUDE.md and the JSON Schema: a summary is one or two plain sentences.
const DIR = resolve(import.meta.dirname, '..', 'recipes');
const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
const recipes = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'))));
const sentences = (s) => s.trim().split(/(?<=[.!?])\s+/).length;

test('the sentence count sees a full stop inside a number or a handle as no break', () => {
  assert.equal(sentences('Rated 9.8/10 by @a.b. Makes 2.'), 2);
  assert.equal(sentences('One. Two. Three.'), 3);
});

test('every summary is one or two sentences', () => {
  const long = recipes.filter((r) => sentences(r.summary) > 2).map((r) => `${r.id}: ${sentences(r.summary)}`);
  assert.deepEqual(long, []);
});
