import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { parseVideoUrl, videoKey } from '../lib/video.mjs';

const root = new URL('../', import.meta.url);
const readJSON = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));

// Captured before adding platforms. Deliberately pin the values, rather than
// calculating the expected keys with the parser under test.
test('every stored recipe and queue entry keeps its parsed URL and videoKey', async () => {
  const expected = await readJSON('test/video-compat.json');
  const files = (await readdir(new URL('recipes/', root))).filter((f) => f.endsWith('.json')).sort();
  for (const file of files) {
    const { video } = await readJSON(`recipes/${file}`);
    const parsed = parseVideoUrl(video.url, { allowWeb: video.platform === 'web' });
    const pinned = expected.recipes[file];
    if (!pinned) {
      // Added after the capture: its link must still parse, to the key the recipe file implies.
      assert.ok(parsed, `${file}: ${video.url} no longer parses`);
      assert.equal(videoKey(parsed), videoKey(video), file);
      continue;
    }
    assert.deepEqual(parsed, pinned.parsed, file);
    assert.equal(videoKey(video), pinned.key, file);
    assert.equal(videoKey(parsed), pinned.key, file);
  }
  for (const entry of await readJSON('data/queue.json')) checkQueueEntry(entry);
});

/** The queue is whatever the bank holds today, so it is not pinned: each link must still parse to the entry's own key. */
function checkQueueEntry({ id, video }) {
  const parsed = parseVideoUrl(video.url, { allowWeb: video.platform === 'web' });
  assert.ok(parsed, `queue ${id}: ${video.url} no longer parses`);
  assert.equal(videoKey(parsed), videoKey(video), `queue ${id}`);
}

// data/queue.json is often empty, so the check itself is tried on entries of its own.
test('the queue check passes a normal, a short and a web link, and fails a mismatched id or a link that is none', () => {
  const entry = (platform, id, url) => ({ id: 'q', video: { platform, id, url } });
  checkQueueEntry(entry('youtube', 'abcdefghijk', 'https://www.youtube.com/shorts/abcdefghijk'));
  checkQueueEntry(entry('tiktok', null, 'https://vm.tiktok.com/ZMabc123/'));
  checkQueueEntry(entry('web', null, 'https://example.com/soup'));
  assert.throws(() => checkQueueEntry(entry('youtube', 'zzzzzzzzzzz', 'https://www.youtube.com/shorts/abcdefghijk')), /queue q/);
  assert.throws(() => checkQueueEntry(entry('youtube', 'abcdefghijk', 'https://example.com/soup')), /no longer parses/);
});
