// The rules of the website check (scripts/site-check.mjs, scripts/browser/site.mjs). The browser run itself
// is `npm run site:check`; these tests cover the thresholds without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CDN_HOST, REDUCED_MOTION_PAGES, SITE_VIEWPORTS, THEMES, THEME_KEY, TRAVEL_WIDTHS, heroIssues, heroLiveIssues, hostOf, liveStageIssues,
  remoteRequests, samplesStagePath, siteIssues, stagePathIssues, stagePathResult, summaryLines, visitPages,
} from '../scripts/browser/site.mjs';
import { TRAVEL_FROM } from '../site/js/hero-boot.js';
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

test('the stage path (#23): on its slot at the breakpoint, the top and the landing; no jump while scrolling', () => {
  const at = (x, y) => ({ x, y });
  const good = {
    breakpoint: { scrollY: 300, stage: at(900, 100.5), slot: at(900, 100) },
    path: [{ scrollY: 300, x: 900, y: 100 }, { scrollY: 340, x: 880, y: 104 }, { scrollY: 380, x: 840, y: 110 }],
    top: { stage: at(900, 400), slot: at(900, 400) },
    landed: { stage: at(300, 200), slot: at(301, 200) },
  };
  assert.deepEqual(stagePathIssues(good), []);
  // The bug: the stage at the slot's document Y, off by scrollY, and the jump that follows.
  const bad = {
    breakpoint: { scrollY: 300, stage: at(900, 400), slot: at(900, 100) },
    path: [{ scrollY: 300, x: 900, y: 400 }, { scrollY: 301, x: 900, y: 99 }],
    top: { stage: at(900, 400), slot: at(900, 380) },
    landed: { stage: at(300, 200), slot: at(300, 230) },
  };
  assert.deepEqual(checks(stagePathIssues(bad)), ['stage-breakpoint-jump', 'stage-path-jump', 'stage-top', 'stage-landed']);
  assert.ok(TRAVEL_WIDTHS.every((width) => width >= TRAVEL_FROM && SITE_VIEWPORTS.some(([w]) => w === width)));
});

// Review of #55: with SITE_CHECK_THREE set, a live mark that fails to mount must not let the path visits pass
// unchecked. The visits that sample the path report the missing stage; the others, and stub runs, do not.
test('the stage path (#23): a visit that should sample it fails when the live mark did not mount', () => {
  const visit = { three: 'local-copy', reduced: false, theme: 'light', width: 1280 };
  assert.ok(samplesStagePath(visit));
  assert.deepEqual(checks(liveStageIssues({ ...visit, live: false })), ['stage-not-live']);
  assert.deepEqual(liveStageIssues({ ...visit, live: true }), []);
  for (const other of [{ three: 'stub' }, { reduced: true }, { theme: 'dark' }, { width: 768 }, { width: 2560 }]) {
    assert.ok(!samplesStagePath({ ...visit, ...other }), JSON.stringify(other));
    assert.deepEqual(liveStageIssues({ ...visit, ...other, live: false }), [], JSON.stringify(other));
  }
  assert.ok(TRAVEL_WIDTHS.every((width) => samplesStagePath({ ...visit, width })));
});

// README "What to check in a browser": every request to another host is logged, and the only one allowed is
// three.js from its CDN on the home page.
test('requests to another host: all are recorded, only the CDN on the home page passes', () => {
  const origin = 'http://127.0.0.1:4790';
  const urls = [`${origin}/index.html`, `${origin}/js/site.js`, THREE_URL, 'data:image/png;base64,AAAA', 'blob:http://127.0.0.1:4790/x'];
  assert.deepEqual(remoteRequests({ name: 'index', origin, urls }), {
    remote: [{ url: THREE_URL, host: CDN_HOST, allowed: true }], issues: [],
  });
  const other = remoteRequests({ name: 'getting-started', origin, urls });
  assert.deepEqual(other.remote, [{ url: THREE_URL, host: CDN_HOST, allowed: false }]);
  assert.deepEqual(other.issues, [{ check: 'remote-request', url: THREE_URL, host: CDN_HOST }]);
  const fonts = 'https://fonts.googleapis.com/css2?family=Inter';
  const elsewhere = [fonts, 'http://127.0.0.1:9999/x.js', 'https://example.com/a.png'];
  assert.deepEqual(remoteRequests({ name: 'index', origin, urls: elsewhere }).issues.map((i) => i.host),
    ['fonts.googleapis.com', '127.0.0.1:9999', 'example.com'], 'another port of the same machine is another host');
  assert.deepEqual(remoteRequests({ name: 'index', origin, urls: [] }), { remote: [], issues: [] });
});

test('the CDN allowance is three.js over https only, and a page name cannot reach the prototype', () => {
  const origin = 'http://127.0.0.1:4790';
  const notAllowed = ['http://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js', 'https://cdn.jsdelivr.net/npm/left-pad@1.3.0/index.js'];
  assert.deepEqual(remoteRequests({ name: 'index', origin, urls: notAllowed }).issues.map((i) => i.url), notAllowed);
  for (const name of ['__proto__', 'constructor', 'toString']) {
    assert.deepEqual(remoteRequests({ name, origin, urls: [THREE_URL] }).issues.map((i) => i.url), [THREE_URL], name);
  }
});

test('with the local three.js copy, a home page visit with motion allowed fails when the mark did not mount', () => {
  const visit = { three: 'local-copy', reduced: false, theme: 'dark', width: 390 };
  assert.deepEqual(checks(heroLiveIssues({ ...visit, live: false })), ['hero-not-live']);
  assert.deepEqual(heroLiveIssues({ ...visit, live: true }), []);
  // A visit that samples the path reports it once, as stage-not-live.
  assert.deepEqual(checks(heroLiveIssues({ ...visit, theme: 'light', width: 1280, live: false })), ['stage-not-live']);
  // The stub never mounts the mark, and reduced motion must not: neither is a finding here.
  for (const width of SITE_VIEWPORTS.map(([w]) => w)) {
    for (const theme of THEMES) {
      assert.deepEqual(heroLiveIssues({ three: 'stub', reduced: false, theme, width, live: false }), []);
      assert.deepEqual(heroLiveIssues({ three: 'local-copy', reduced: true, theme, width, live: false }), []);
      assert.equal(heroLiveIssues({ three: 'local-copy', reduced: false, theme, width, live: false }).length, 1, `${width} ${theme}`);
    }
  }
});

test('the stage path: a stage that is gone before or during the walk is a finding, not a crash', () => {
  const at = (x, y) => ({ x, y });
  const breakpoint = { scrollY: 300, stage: at(900, 100), slot: at(900, 100) };
  assert.deepEqual(stagePathResult({ width: 1280, breakpoint: null, walk: null }),
    { sampled: false, issues: [{ check: 'stage-not-fixed', width: 1280 }] });
  const lost = stagePathResult({ width: 1920, breakpoint, walk: null });
  assert.equal(lost.sampled, false);
  assert.deepEqual(checks(lost.issues), ['stage-lost']);
  const walk = { path: [{ scrollY: 300, x: 900, y: 100 }], top: { stage: at(1, 1), slot: at(1, 1) }, landed: { stage: at(2, 2), slot: at(2, 2) } };
  assert.deepEqual(stagePathResult({ width: 1280, breakpoint, walk }),
    { sampled: true, breakpoint, samples: 1, landed: walk.landed, top: walk.top, issues: [] });
});

// The run needs Chrome, so this reads the script: a run that stops half way must not leave an older PASS behind.
test('the site check removes the summary of an earlier run before it starts the browser', async () => {
  const src = await readFile(join(ROOT, 'scripts/site-check.mjs'), 'utf8');
  const removed = src.search(/for \(const name of \['summary\.json', 'summary\.txt'\]\) await rm\(join\(output, name\), \{ force: true \}\);/);
  assert.ok(removed > 0, 'both files are removed');
  assert.ok(removed < src.indexOf('await withBrowser('), 'before the browser starts');
});

test('a full site check visits every page at five widths in two themes, and REDUCED_MOTION_PAGES again', async () => {
  const pages = (await listPages(SITE)).map((file) => file.replace(/\.html$/, ''));
  const visits = [false, true].reduce((sum, reduced) => sum + visitPages(pages, reduced).length * SITE_VIEWPORTS.length * THEMES.length, 0);
  assert.equal(visits, (pages.length + REDUCED_MOTION_PAGES.length) * 5 * 2);
  const readme = await readFile(join(ROOT, 'site/README.md'), 'utf8');
  assert.ok(readme.includes(`${visits} page visits`), `site/README.md states ${visits} page visits`);
});
