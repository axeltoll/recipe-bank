// Video links people paste that the parser read wrongly or not at all, and the normal form of a web page
// that decides whether two pastes are one source (docs/PLATFORMS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseVideoUrl, videoKey, embedUrl, isInstagramShare } from '../lib/video.mjs';
import { validateRecipe } from '../lib/recipe.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const web = (u) => parseVideoUrl(u, { allowWeb: true });
const webKey = (u) => videoKey(web(u));

test('an Instagram link opened from a profile has the user name first and is the same post', () => {
  const reel = { platform: 'instagram', id: 'DexeTQVzoT8', url: 'https://www.instagram.com/reel/DexeTQVzoT8/' };
  for (const u of ['https://www.instagram.com/cook/reel/DexeTQVzoT8/', 'https://instagram.com/cook.k_1/p/DexeTQVzoT8/?igsh=x',
    'https://www.instagram.com/cook/reels/DexeTQVzoT8', 'https://m.instagram.com/cook/tv/DexeTQVzoT8/']) {
    assert.deepEqual(parseVideoUrl(u), reel, u);
    assert.equal(videoKey(parseVideoUrl(u)), 'instagram:DexeTQVzoT8', u);
  }
  // What Instagram's own Share button gives: the code is a share token, not the shortcode of the post.
  for (const u of ['https://www.instagram.com/share/reel/BAxyz_123/', 'https://www.instagram.com/share/p/BAxyz_123/',
    'https://instagram.com/share/reel/BAxyz_123?igsh=x', 'https://www.instagram.com/share/BAxyz_123/',
    'https://www.instagram.com/Share/reel/BAxyz_123/', 'https://m.instagram.com./SHARE/p/BAxyz_123/']) {
    assert.equal(isInstagramShare(u), true, u);
    assert.equal(parseVideoUrl(u), null, u);
    assert.equal(web(u), null, u);
  }
  // Only "share" itself: a user name that starts with it is still a user name.
  assert.deepEqual(parseVideoUrl('https://www.instagram.com/share.kitchen/reel/DexeTQVzoT8/'), reel);
  // Nor a link the parser refuses for another reason: a different scheme, a password or a port.
  for (const u of ['https://www.instagram.com/share.kitchen/reel/DexeTQVzoT8/', 'https://www.facebook.com/share/r/1AbC23/', 'share', '', null,
    'ftp://www.instagram.com/share/reel/BAxyz_123/', 'https://user:pass@www.instagram.com/share/reel/BAxyz_123/', 'https://www.instagram.com:8443/share/reel/BAxyz_123/']) {
    assert.equal(isInstagramShare(u), false, String(u));
  }
  // A profile, its reels tab, a sound page and a user name that cannot be one are not posts, and never web pages.
  for (const u of ['https://www.instagram.com/cook/', 'https://www.instagram.com/cook/reels/', 'https://www.instagram.com/reels/audio/1234567890/',
    'https://www.instagram.com/cook/reels/audio/1234567890/', 'https://www.instagram.com/reels/Audio/1234567890/', 'https://www.instagram.com/c%2Fk/reel/DexeTQVzoT8/',
    `https://www.instagram.com/${'a'.repeat(31)}/reel/DexeTQVzoT8/`]) {
    assert.equal(parseVideoUrl(u), null, u);
    assert.equal(web(u), null, u);
  }
});

test('a Pinterest pin with a title slug before its id is the same pin', () => {
  const pin = { platform: 'pinterest', id: '1234567890123', url: 'https://www.pinterest.com/pin/1234567890123/' };
  for (const u of ['https://www.pinterest.com/pin/easy-chicken-curry--1234567890123/', 'https://de.pinterest.com/pin/one-pot-pasta--1234567890123/sent/?invite_code=x',
    'https://pinterest.co.uk/pin/caf%C3%A9-soup--1234567890123']) {
    assert.deepEqual(parseVideoUrl(u), pin, u);
  }
  for (const u of ['https://www.pinterest.com/pin/easy-chicken-curry/', 'https://www.pinterest.com/pin/easy-chicken-curry--12a/',
    'https://www.pinterest.com/pin/easy--1234567890123/other']) {
    assert.equal(parseVideoUrl(u), null, u);
  }
});

test('the new link forms pass the recipe contract with the parsed id', () => {
  for (const [url, platform, id] of [['https://www.instagram.com/cook/reel/DexeTQVzoT8/', 'instagram', 'DexeTQVzoT8'],
    ['https://www.pinterest.com/pin/easy-chicken-curry--12345/', 'pinterest', '12345']]) {
    const r = { id: 'x', title: 'X', status: 'analyzed', summary: 'S.', analyzed: '2026-01-01', video: { platform, id, url },
      creator: { name: 'C' }, tags: [], components: [{ name: 'A', ingredients: [], steps: [] }] };
    assert.deepEqual(validateRecipe(r, 'x'), [], url);
  }
});

// Two pastes of one page must be one source; two pages that differ in anything that can pick a video stay two.
test('a web page has one normal form: host dot, empty ? and #, text fragments, escape case and click tracking', () => {
  const page = 'https://cooking.example.com/recipes/curry';
  for (const u of [`${page}`, 'https://cooking.example.com./recipes/curry', `${page}?`, `${page}#`, `${page}?#`,
    `${page}#:~:text=garam%20masala`, `${page}?utm_source=pinterest&utm_medium=social`, `${page}?fbclid=IwAR0abc`,
    `${page}?gclid=abc&utm_campaign=x`, `${page}?msclkid=1`, `${page}?utm_source`]) {
    assert.equal(webKey(u), page, u);
    assert.equal(web(u).url, page, u);
  }
  // Escapes are compared with upper-case hex digits, also a pasted "é", in the path, query and fragment.
  for (const u of ['https://example.com/caf%c3%a9?q=%c3%a9#%c3%a9', 'https://example.com/café?q=é#é', 'https://example.com/caf%C3%A9?q=%C3%A9#%C3%A9']) {
    assert.equal(webKey(u), 'https://example.com/caf%C3%A9?q=%C3%A9#%C3%A9', u);
  }
  // Only the tracking pairs go; every other parameter stays as it was written, in its order.
  assert.equal(webKey(`${page}?b=2&utm_source=x&a=1&fbclid=y&v=3`), `${page}?b=2&a=1&v=3`);
  assert.equal(webKey(`${page}#step-2:~:text=curry`), `${page}#step-2`);
});

test('a web page query that starts with "?" and a fragment that starts with "#" stay as written', () => {
  for (const u of ['https://example.com/page??id=3', 'https://example.com/page##x', 'https://example.com/page???a=1&b=2##', 'https://example.com/page?#?x']) {
    const expected = u === 'https://example.com/page?#?x' ? 'https://example.com/page#?x' : u;
    assert.equal(web(u).url, expected, u);
    assert.equal(web(expected).url, expected, `${u}: parsing it again changes nothing`);
  }
  assert.notEqual(webKey('https://example.com/page??id=3'), webKey('https://example.com/page?id=3'));
  assert.equal(webKey('https://example.com/page??id=3&utm_source=x'), 'https://example.com/page??id=3');
});

test('what can pick another video on a page keeps two web sources apart', () => {
  const page = 'https://cooking.example.com/recipes/curry';
  const distinct = [page, `${page}/`, `${page}?video=2`, `${page}?Video=2`, `${page}#step-2`, `${page}#/v/2`,
    'https://www.cooking.example.com/recipes/curry', 'https://cooking.example.com/Recipes/curry', `${page}?utm=1`,
    `${page}?fbclid_page=1`, `${page}?source=pinterest`, `${page}?si=abc`];
  assert.equal(new Set(distinct.map(webKey)).size, distinct.length);
});

test('the web normal form is stable: parsing it again gives the same link and key', () => {
  for (const u of ['https://example.com./a?utm_source=x&b=1#c:~:text=d', 'https://example.com/caf%c3%a9?q=a%2fb', 'https://example.com/?',
    'https://example.com/a?x=%27&y=it\'s#it\'s']) {
    const once = web(u);
    assert.deepEqual(web(once.url), once, u);
    assert.equal(videoKey({ platform: 'web', url: u }), once.url, u);
    assert.equal(videoKey({ platform: 'web', url: once.url }), once.url, u);
  }
});

test('a stored entry with no id still gets the platform key its link gives', () => {
  // A hand-written queue entry or recipe that left out video.id must still be found as the same video.
  assert.equal(videoKey({ platform: 'youtube', url: 'https://youtu.be/abcdefghijk' }), 'youtube:abcdefghijk');
  assert.equal(videoKey({ platform: 'tiktok', id: null, url: 'https://www.tiktok.com/@cook/video/123' }), 'tiktok:123');
  assert.equal(videoKey({ platform: 'web', url: 'https://www.youtube.com/watch?v=abcdefghijk' }), 'youtube:abcdefghijk');
  // Short links and web pages keep their URL key.
  assert.equal(videoKey({ platform: 'pinterest', id: null, url: 'https://pin.it/AbC' }), 'https://pin.it/AbC');
  assert.equal(videoKey({ platform: 'web', id: null, url: 'https://example.com/r' }), 'https://example.com/r');
});

test('every recipe in the bank keeps the key and link it has today', () => {
  for (const f of readdirSync(join(ROOT, 'recipes')).filter((n) => n.endsWith('.json'))) {
    const { video } = JSON.parse(readFileSync(join(ROOT, 'recipes', f), 'utf8'));
    const parsed = parseVideoUrl(video.url, { allowWeb: video.platform === 'web' });
    assert.equal(videoKey(parsed), videoKey(video), f);
    if (video.platform !== 'web') assert.ok(!embedUrl(parsed) || new URL(embedUrl(parsed)).protocol === 'https:', f);
  }
});
