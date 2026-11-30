// The live demo link: the read-only copy of the dashboard named by demoUrl in site/data/site.json. It is the
// one host besides GitHub and YouTube the site links to, allowed by exact origin, and it is written into the
// pages by npm run site:sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE, blockLines, demoLines, demoUrl, syncPage } from '../scripts/sync-site.mjs';
import { linkOrigin } from './helpers/site-links.mjs';

const DEMO = 'https://recipe-bank.pages.dev';
const site = JSON.parse(await readFile(join(SITE, 'data/site.json'), 'utf8'));
const brand = JSON.parse(await readFile(join(SITE, 'brand.json'), 'utf8'));
const page = (name) => readFile(join(SITE, name), 'utf8');

test('site.json names the demo, and the link allowlist takes exactly its origin', () => {
  assert.equal(demoUrl(site), DEMO);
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
  assert.deepEqual(demoLines(site, 'button'), [`<a class="btn btn-ghost" data-cta="demo" href="${DEMO}">Live demo</a>`]);
  const [note] = demoLines(site, 'note');
  assert.match(note, /read-only copy of the dashboard/);
  assert.match(note, new RegExp(`href="${DEMO}"`));
  assert.deepEqual(blockLines('demo:button', 'index.html', { site: { demoUrl: '' } }), []);
  assert.deepEqual(blockLines('demo:note', 'getting-started.html', { site: { demoUrl: '' } }), []);
  assert.throws(() => blockLines('demo:other', 'index.html', { site }), /unknown block gen:demo:other/);
  const html = '<div>\n  <!-- gen:demo:button -->\n  <a href="old">x</a>\n  <!-- /gen:demo:button -->\n</div>';
  assert.equal(syncPage(html, 'index.html', { site: {}, features: { features: [] } }), '<div>\n  <!-- gen:demo:button -->\n  <!-- /gen:demo:button -->\n</div>');
});

test('the home page hero has the demo as a secondary action after the GitHub action, and getting started explains it', async () => {
  const home = await page('index.html');
  const row = home.slice(home.indexOf('<section class="band hero"'), home.indexOf('</section>', home.indexOf('<section class="band hero"')));
  const primary = row.indexOf('data-cta="primary"');
  const demo = row.indexOf('data-cta="demo"');
  assert.ok(primary > 0 && demo > primary, 'the GitHub action comes first and stays primary');
  assert.match(row, /<a class="btn btn-ghost" data-cta="demo" href="https:\/\/recipe-bank\.pages\.dev">Live demo<\/a>/);
  assert.equal((home.match(/data-cta="demo"/g) ?? []).length, 1, 'one demo action on the home page');
  const gs = await page('getting-started.html');
  assert.equal((gs.match(/href="https:\/\/recipe-bank\.pages\.dev"/g) ?? []).length, 1);
});

test('the demo link is in the facts ledger with its source', () => {
  const fact = brand.facts.find((f) => f.claim.includes(DEMO));
  assert.ok(fact, 'brand.json facts names the demo address');
  assert.ok(fact.source.trim().length > 0);
});
