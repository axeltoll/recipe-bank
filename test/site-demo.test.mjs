// The live demo link: the read-only copy of the dashboard named by demoUrl in site/data/site.json. It is the
// one host besides GitHub and YouTube the site links to, allowed by exact origin, and it is written into the
// pages by npm run site:sync. An empty demoUrl turns it off: the checks of the pages follow site.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE, blockLines, demoLines, demoUrl, loadData, syncPage } from '../scripts/sync-site.mjs';
import { DEMO_ORIGIN as DEMO, linkOrigin } from './helpers/site-links.mjs';

const site = JSON.parse(await readFile(join(SITE, 'data/site.json'), 'utf8'));
const brand = JSON.parse(await readFile(join(SITE, 'brand.json'), 'utf8'));
const page = (name) => readFile(join(SITE, name), 'utf8');
const withDemo = { demoUrl: DEMO };
const noDemo = { demoUrl: '' };

test('site.json names the demo or none, and the link allowlist takes exactly its origin', () => {
  assert.ok(['', DEMO].includes(demoUrl(site)), 'demoUrl is empty or the allowed demo origin (test/helpers/site-links.mjs)');
  assert.equal(linkOrigin(DEMO), DEMO);
  assert.equal(linkOrigin(`${DEMO}/`), DEMO);
  assert.equal(linkOrigin(`${DEMO}/#/r/cold-pan-chicken`), DEMO);
});

test('a look-alike of the demo address is not an allowed link', () => {
  for (const bad of [
    'https://recipe-bank.pages.dev.evil.example',
    'https://recipe-bank.pages.dev.evil.example/',
    'http://recipe-bank.pages.dev',
    'https://recipe-bank.pages.dev:8443',
    'https://evil.recipe-bank.pages.dev',
    'https://recipe-bank-site.pages.dev',
    'https://recipe-bank.pages.de',
    'https://xrecipe-bank.pages.dev',
    'https://user@recipe-bank.pages.dev',
    'https://recipe-bank.pages.dev@evil.example',
    '//recipe-bank.pages.dev',
    'recipe-bank.pages.dev',
  ]) assert.equal(linkOrigin(bad), null, bad);
  // The existing hosts are exact too.
  for (const bad of ['http://github.com', 'https://github.com.evil.example', 'https://youtube.com', 'https://gist.github.com']) {
    assert.equal(linkOrigin(bad), null, bad);
  }
});

test('demoUrl must be a bare https origin', () => {
  for (const bad of ['http://recipe-bank.pages.dev', 'https://recipe-bank.pages.dev/app', 'https://recipe-bank.pages.dev:8443',
    'https://user@recipe-bank.pages.dev', 'https://recipe-bank.pages.dev/?x=1', 'https://recipe-bank.pages.dev/#/', 'recipe-bank.pages.dev',
    'https://recipe-bank.pages.dev" onclick="x', 'javascript:alert(1)']) {
    assert.throws(() => demoUrl({ demoUrl: bad }), /demoUrl must be a bare https origin/, bad);
  }
  assert.equal(demoUrl({ demoUrl: 'https://recipe-bank.pages.dev/' }), DEMO);
  assert.equal(demoUrl({}), '');
});

test('the demo blocks: a secondary button and one sentence, both gone without a demoUrl', () => {
  assert.deepEqual(demoLines(withDemo, 'button'), [`<a class="btn btn-ghost" data-cta="demo" href="${DEMO}">Live demo</a>`]);
  const [note] = demoLines(withDemo, 'note');
  assert.match(note, /read-only copy of the dashboard/);
  assert.ok(note.includes(`href="${DEMO}"`), 'the note links to the demo');
  assert.deepEqual(blockLines('demo:button', 'index.html', { site: noDemo }), []);
  assert.deepEqual(blockLines('demo:note', 'getting-started.html', { site: noDemo }), []);
  assert.throws(() => blockLines('demo:other', 'index.html', { site: withDemo }), /unknown block gen:demo:other/);
  const html = '<div>\n  <!-- gen:demo:button -->\n  <a href="old">x</a>\n  <!-- /gen:demo:button -->\n</div>';
  assert.equal(syncPage(html, 'index.html', { site: {}, features: { features: [] } }), '<div>\n  <!-- gen:demo:button -->\n  <!-- /gen:demo:button -->\n</div>');
});

test('an unknown gen:demo block is refused with or without a demoUrl, so its contents are never erased', () => {
  for (const s of [withDemo, noDemo, {}]) {
    assert.equal(demoLines(s, 'other'), null);
    assert.equal(demoLines(s, ''), null);
    assert.throws(() => blockLines('demo:other', 'index.html', { site: s }), /index\.html: unknown block gen:demo:other/);
  }
  const html = '<div>\n  <!-- gen:demo:other -->\n  <p>kept</p>\n  <!-- /gen:demo:other -->\n</div>';
  assert.throws(() => syncPage(html, 'index.html', { site: noDemo, features: { features: [] } }), /unknown block gen:demo:other/);
});

/** The hero row of the home page: from its section to the end of that section. */
const heroRow = (home) => {
  const start = home.indexOf('<section class="band hero"');
  return home.slice(start, home.indexOf('</section>', start));
};

/**
 * What the two pages must carry for a demoUrl: with one, the hero's secondary action after the GitHub action
 * and one sentence in getting started; without one, empty blocks and no link to the demo anywhere.
 */
function assertDemoMarkup(home, gs, url) {
  const row = heroRow(home);
  const primary = row.indexOf('data-cta="primary"');
  assert.ok(primary > 0, 'the GitHub action is in the hero');
  if (!url) {
    assert.doesNotMatch(home, /data-cta="demo"/, 'no demo action on the home page');
    assert.ok(!home.includes(DEMO) && !gs.includes(DEMO), 'no link to the demo');
    assert.match(home, /<!-- gen:demo:button -->\n[ \t]*<!-- \/gen:demo:button -->/, 'the button block is empty');
    assert.match(gs, /<!-- gen:demo:note -->\n[ \t]*<!-- \/gen:demo:note -->/, 'the note block is empty');
    return;
  }
  const demo = row.indexOf('data-cta="demo"');
  assert.ok(demo > primary, 'the GitHub action comes first and stays primary');
  assert.ok(row.includes(`<a class="btn btn-ghost" data-cta="demo" href="${url}">Live demo</a>`), 'the demo button');
  assert.equal((home.match(/data-cta="demo"/g) ?? []).length, 1, 'one demo action on the home page');
  assert.equal(gs.split(`href="${url}"`).length - 1, 1, 'one demo link in getting started');
}

test('the home page hero and getting started carry the demo exactly when site.json names one', async () => {
  assertDemoMarkup(await page('index.html'), await page('getting-started.html'), demoUrl(site));
});

test('with or without a demoUrl, the pages npm run site:sync writes pass the demo markup checks', async () => {
  // Regenerated in memory, so turning the demo off (or on) in site.json cannot break this suite.
  const data = await loadData();
  const [home, gs] = [await page('index.html'), await page('getting-started.html')];
  for (const s of [noDemo, withDemo]) {
    const set = { ...data, site: { ...data.site, ...s } };
    assertDemoMarkup(syncPage(home, 'index.html', set), syncPage(gs, 'getting-started.html', set), demoUrl(set.site));
  }
});

test('the demo link is in the facts ledger with its source', { skip: !demoUrl(site) && 'site.json has no demoUrl' }, () => {
  const fact = brand.facts.find((f) => f.claim.includes(DEMO));
  assert.ok(fact, 'brand.json facts names the demo address');
  assert.ok(fact.source.trim().length > 0);
});
