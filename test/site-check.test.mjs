// The rules of the website check (scripts/site-check.mjs, scripts/browser/site.mjs). The browser run itself
// is `npm run site:check`; these tests cover the thresholds without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CDN_HOST, SITE_VIEWPORTS, THEME_KEY, heroIssues, hostOf, siteIssues, summaryLines, visitPages } from '../scripts/browser/site.mjs';
import { SITE, listPages } from '../scripts/sync-site.mjs';
import { THREE_URL } from '../site/js/hero.js';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const snapshot = (overrides = {}) => ({ width: 390, scrollWidth: 390, targets: [], textLines: [], edgeSamples: [], ...overrides });
const checks = (issues) => issues.map((issue) => issue.check);

test('tap targets count at the touch widths, phone and tablet, but not from the desktop layout', () => {
  const targets = [{ width: 63, height: 28 }];
  assert.deepEqual(checks(siteIssues(snapshot({ targets }), 390)), ['tap-target']);
  assert.deepEqual(checks(siteIssues(snapshot({ targets, width: 768, scrollWidth: 768 }), 768)), ['tap-target']);
  assert.deepEqual(siteIssues(snapshot({ targets, width: 1280, scrollWidth: 1280 }), 1280), []);
  assert.deepEqual(siteIssues(snapshot({ targets: [{ width: 44, height: 44 }] }), 390), []);
});

test('a link inside running text is exempt from the tap-target rule', () => {
  const targets = [{ width: 60, height: 20, inText: true }, { width: 60, height: 20, inText: false }];
  assert.equal(siteIssues(snapshot({ targets }), 390).length, 1);
});

test('lines of code are exempt from the measure; prose is not', () => {
  const textLines = [{ tag: 'code', estimatedCharacters: 120 }, { tag: 'pre', estimatedCharacters: 90 }, { tag: 'p', estimatedCharacters: 86 }, { tag: 'td', estimatedCharacters: 85 }];
  assert.deepEqual(siteIssues(snapshot({ textLines }), 390).map((i) => i.tag), ['p']);
});

test('sideways scroll and, at the wide widths, unpainted edges still fail', () => {
  assert.deepEqual(checks(siteIssues(snapshot({ scrollWidth: 400 }), 390)), ['sideways-scroll']);
  const edgeSamples = [{ x: 0, y: 0, painted: false }];
  assert.deepEqual(checks(siteIssues(snapshot({ width: 1920, scrollWidth: 1920, edgeSamples }), 1920)), ['unpainted-edge']);
  assert.deepEqual(siteIssues(snapshot({ width: 1280, scrollWidth: 1280, edgeSamples }), 1280), []);
});

test('the hero: at most one canvas, the poster always, and under reduced motion no canvas and no CDN request', () => {
  assert.deepEqual(heroIssues({ canvases: 1, cdnRequests: 1, poster: true, reduced: false }), []);
  assert.deepEqual(checks(heroIssues({ canvases: 2, cdnRequests: 1, poster: true, reduced: false })), ['canvas-count']);
  assert.deepEqual(checks(heroIssues({ canvases: 0, cdnRequests: 0, poster: false, reduced: false })), ['hero-poster']);
  assert.deepEqual(heroIssues({ canvases: 0, cdnRequests: 0, poster: true, reduced: true }), []);
  assert.deepEqual(checks(heroIssues({ canvases: 1, cdnRequests: 1, poster: true, reduced: true })), ['reduced-motion-canvas', 'reduced-motion-request']);
});

test('the check follows the site: the CDN host of THREE_URL, the theme key of theme.js, the five widths', async () => {
  assert.equal(hostOf(THREE_URL), CDN_HOST);
  assert.equal(hostOf('not a url'), '');
  assert.ok((await readFile(join(ROOT, 'site/js/theme.js'), 'utf8')).includes(`localStorage.getItem('${THEME_KEY}')`));
  assert.deepEqual(SITE_VIEWPORTS.map(([width]) => width), [390, 768, 1280, 1920, 2560]);
});

test('the summary counts findings by check and names every visit', () => {
  const lines = summaryLines([
    { label: 'index 390x844 light', issues: [{ check: 'tap-target' }, { check: 'tap-target' }] },
    { label: 'index 390x844 dark', issues: [] },
  ]);
  assert.deepEqual(lines, ['FAIL: site check (1 of 2 visits, 2 findings)', 'index 390x844 light: {"tap-target":2}', 'index 390x844 dark: pass']);
  assert.equal(summaryLines([{ label: 'a', issues: [] }])[0], 'PASS: site check (1 visits)');
});

test('every page is visited once per width and theme, and the home page and getting started again under reduced motion', async () => {
  const pages = (await listPages(SITE)).map((file) => file.replace(/\.html$/, ''));
  assert.deepEqual(visitPages(pages, false), pages);
  assert.deepEqual(visitPages(pages, true), ['getting-started', 'index']);
  assert.deepEqual(visitPages(['index'], true), ['index'], 'only pages that exist');
});
