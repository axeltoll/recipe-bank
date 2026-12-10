// What the static copy (npm run build) says and shows, as someone meets it who opens a shared online copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats']);
document.documentElement.dataset.static = '1'; // before the import: public/ui/core.js reads it once
const { state } = await import('../public/ui/core.js');
const { renderQueued } = await import('../public/ui/queue.js');

test('the static copy: a queued video promises nothing that only the local server does', () => {
  const entry = (status) => ({ id: status, status, title: status, video: { platform: 'youtube', id: 'testvideo01', url: 'https://youtu.be/testvideo01' } });
  state.queue = ['queued', 'analyzing', 'failed'].map(entry);
  const page = (id) => {
    renderQueued(id);
    return dom.get('view').innerHTML;
  };
  assert.doesNotMatch(page('failed'), /remove it from the queue/i, 'there is no Remove button here');
  assert.doesNotMatch(page('queued'), /automatically/, 'the copy only changes when it is built again');
  assert.match(page('queued'), /once this online copy is updated/);
});

test('a shared link to the copy has a title and a sentence to preview', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const { description } = JSON.parse(await readFile(new URL('../public/manifest.json', import.meta.url), 'utf8'));
  assert.ok(html.includes(`<meta name="description" content="${description}">`));
  assert.ok(html.includes(`<meta property="og:description" content="${description}">`));
  assert.match(html, /<meta property="og:title" content="Recipe Bank">/);
  assert.match(html, /<meta property="og:type" content="website">/);
});
