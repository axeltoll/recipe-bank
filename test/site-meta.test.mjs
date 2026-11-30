// npm run site:sync writes site.json values into every page's <head>; they must not be able to break out of
// the attribute they are written into. The social preview image they point at is checked here too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE, metaLines, ogImagePath, renderSitemap } from '../scripts/sync-site.mjs';

const site = (over) => ({ baseUrl: 'https://recipes.example', ogImage: 'assets/og.png', ...over });

test('meta lines escape the base URL and the image path', () => {
  const lines = metaLines(site({ baseUrl: 'https://recipes.example/a&b' }), 'docs.html');
  assert.deepEqual(lines, [
    '<link rel="canonical" href="https://recipes.example/a&amp;b/docs">',
    '<meta property="og:url" content="https://recipes.example/a&amp;b/docs">',
    '<meta property="og:image" content="https://recipes.example/a&amp;b/assets/og.png">',
  ]);
});

test('sitemap.xml escapes the base URL in <loc> (issue #26)', () => {
  const map = renderSitemap(site({ baseUrl: 'https://recipes.example/a&b' }), ['index.html', 'docs.html']);
  assert.ok(map.includes('<loc>https://recipes.example/a&amp;b/</loc>'), map);
  assert.ok(map.includes('<loc>https://recipes.example/a&amp;b/docs</loc>'), map);
  assert.doesNotMatch(map, /&(?!amp;)/, 'no bare ampersand in the XML');
});

test('an ogImage that is not a relative path inside site/ is rejected', () => {
  for (const bad of ['assets/og.png" onload="alert(1)', 'x"><script>alert(1)</script>', '/assets/og.png',
    '../secret.png', 'assets/../../x.png', 'https://elsewhere.example/og.png', '', undefined, 'assets//og.png']) {
    assert.throws(() => ogImagePath({ ogImage: bad }), /ogImage must be a relative path/, String(bad));
    assert.throws(() => metaLines(site({ ogImage: bad }), 'index.html'), /ogImage/, String(bad));
  }
  assert.equal(ogImagePath({ ogImage: 'assets/og.svg' }), 'assets/og.svg');
  assert.deepEqual(metaLines(site({ baseUrl: '', ogImage: '"bad' }), 'index.html').length, 1, 'no address yet: nothing is written');
});

test('the SVG assets are well-formed XML: no comment holds two hyphens in a row', async () => {
  for (const file of ['assets/og.svg', 'assets/favicon.svg']) {
    const svg = await readFile(join(SITE, file), 'utf8');
    for (const [, body] of svg.matchAll(/<!--([\s\S]*?)-->/g)) assert.doesNotMatch(body, /--/, `${file}: "--" inside a comment`);
  }
});

test('the social preview image is a 1200 x 630 PNG, the one site.json names', async () => {
  const site = JSON.parse(await readFile(join(SITE, 'data/site.json'), 'utf8'));
  assert.equal(site.ogImage, 'assets/og.png');
  const png = await readFile(join(SITE, site.ogImage));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], 'width x height from the IHDR chunk');
});
