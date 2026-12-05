// Site check (`npm run site:check`): every page of the public website in site/ at five widths, in the light
// and the dark theme, measured for sideways scroll, unpainted edges, tap targets under 44 px at the touch
// widths (links inside running text exempt), over-long lines, console errors and exceptions. On the home page
// it also counts canvases (at most one) and, under emulated prefers-reduced-motion, checks that there is no
// canvas and no request to the three.js CDN. The home page and getting started are measured again under
// reduced motion (REDUCED_MOTION_PAGES). Screenshots and a summary go to .smoke/site/.
//
// Remote requests never leave the machine (scripts/browser/cdp.mjs answers them with empty stubs), so three.js
// is stubbed and the live 3D mark is not drawn. To exercise it, point SITE_CHECK_THREE at a local copy of
// three.module.js r170: it is then served in place of the CDN file.
//
// Options: --only <page name | width | light | dark>, --headed.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { measureLayout } from './browser/layout.mjs';
import { ROOT, options, browserAvailable, withBrowser } from './browser/support.mjs';
import { CDN_HOST, SITE_VIEWPORTS, THEMES, THEME_KEY, heroIssues, hostOf, siteIssues, summaryLines, visitPages } from './browser/site.mjs';
import { SITE, listPages } from './sync-site.mjs';
import { THREE_URL } from '../site/js/hero.js';

const output = join(ROOT, '.smoke/site');
const HERO_WAIT = 5000;
const REDUCED_WAIT = 1500;

// Measurement only: show every scroll reveal at once, so content below the fold is measured as a reader sees
// it after scrolling, not while it is still transparent.
const revealAll = `(async () => {
  const style = document.createElement('style');
  style.textContent = '.reveal { transition: none !important; }';
  document.head.append(style);
  for (const el of document.querySelectorAll('.reveal')) el.classList.add('is-in');
  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
})()`;
const heroProbe = `({
  canvases: document.querySelectorAll('canvas').length,
  poster: Boolean(document.querySelector('#hero-stage .poster')),
  live: Boolean(document.querySelector('#hero-slot.is-live')),
  theme: document.documentElement.getAttribute('data-theme'),
})`;
// Scrolls through the page in viewport steps (the mark travels on desktop) and returns the most canvases seen.
const scrollProbe = `(async () => {
  let most = document.querySelectorAll('canvas').length;
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  for (let y = 0; y <= document.documentElement.scrollHeight; y += innerHeight) {
    window.scrollTo({ top: y, behavior: 'instant' });
    await frame();
    most = Math.max(most, document.querySelectorAll('canvas').length);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  await frame();
  return most;
})()`;

async function threeFiles() {
  const path = process.env.SITE_CHECK_THREE;
  if (!path) return { files: new Map(), source: 'stub' };
  const body = await readFile(path);
  if (!body.toString('utf8', 0, Math.min(body.length, 400_000)).includes("REVISION = '170'")) {
    throw new Error('SITE_CHECK_THREE must point at three.module.js r170 (the version THREE_URL names)');
  }
  return { files: new Map([[THREE_URL, { type: 'text/javascript', body }]]), source: 'local-copy' };
}

try {
  const opts = options();
  const pages = (await listPages(SITE)).map((file) => file.replace(/\.html$/, ''));
  const allowed = [...pages, ...SITE_VIEWPORTS.map(([width]) => String(width)), ...THEMES];
  if (opts.only && !allowed.includes(opts.only)) throw new Error(`--only must be one of: ${allowed.join(', ')}`);
  const wanted = (name, width, theme) => !opts.only || [name, String(width), theme].includes(opts.only);
  if (browserAvailable()) {
    const three = await threeFiles();
    const report = { date: new Date().toISOString(), three: three.source, notes: [
      'Remote requests are answered locally. three.js: ' + (three.source === 'stub'
        ? 'stubbed with an empty file, so the live 3D mark was not drawn; the hero shows its SVG poster.'
        : 'served from a local copy of r170 in place of the CDN file.'),
      'Fonts are the system fallbacks of the machine that ran the check.',
      'Scroll reveals are shown at once before measuring, so content below the fold counts.',
      `Tap targets: under 44 px at the touch widths (below 1280), links inside running text exempt. Line length: about 80 characters, 85 tolerated.`,
      'Edge paint is checked at 1920 and 2560. The home page is scrolled top to bottom to count canvases while the mark travels.',
    ], visits: [] };
    await mkdir(output, { recursive: true });
    // Software WebGL, so the hero can start in a headless browser without a GPU.
    await withBrowser(async (page, [origin]) => {
      const visit = async ({ name, width, height, theme, reduced }) => {
        const label = `${name} ${width}x${height} ${theme}${reduced ? ' reduced-motion' : ''}`;
        const marks = { console: page.console.length, exceptions: page.exceptions.length, requests: page.requests.length };
        await page.goto(`${origin}/${name}.html`);
        await page.waitFor(() => document.readyState === 'complete');
        let hero = null;
        if (name === 'index') {
          // The mark is requested after load, once the hero is on screen, in an idle callback.
          if (reduced) await new Promise((resolve) => setTimeout(resolve, REDUCED_WAIT));
          else await page.waitFor('#hero-slot.is-live', HERO_WAIT).catch(() => {});
          hero = await page.evaluate(heroProbe);
        }
        await page.evaluate(revealAll);
        const measurements = await page.evaluate(measureLayout);
        const issues = siteIssues(measurements, width);
        const shown = await page.evaluate('document.documentElement.getAttribute("data-theme")');
        if (shown !== theme) issues.push({ check: 'theme', expected: theme, shown });
        const screenshot = `${name}-${width}x${height}-${theme}${reduced ? '-reduced' : ''}.png`;
        await page.screenshot(join(output, screenshot));
        if (hero) {
          const canvases = Math.max(hero.canvases, await page.evaluate(scrollProbe));
          const cdnRequests = page.requests.slice(marks.requests).filter((r) => hostOf(r.url) === CDN_HOST).length;
          hero = { ...hero, canvases, cdnRequests };
          issues.push(...heroIssues({ ...hero, reduced }));
        }
        issues.push(...page.console.slice(marks.console).filter((entry) => entry.type === 'error').map((entry) => ({ check: 'console-error', text: entry.text })),
          ...page.exceptions.slice(marks.exceptions).map((text) => ({ check: 'exception', text })));
        report.visits.push({ label, page: name, width, height, theme, reduced, screenshot, hero, measurements, issues });
        console.log(`${issues.length ? 'FAIL' : 'PASS'} ${label}: ${issues.length} finding(s)${hero ? ` (canvases ${hero.canvases}, live ${hero.live}, cdn requests ${hero.cdnRequests})` : ''}`);
      };
      for (const reduced of [false, true]) {
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
        for (const theme of THEMES) {
          const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
            source: `try { localStorage.setItem(${JSON.stringify(THEME_KEY)}, ${JSON.stringify(theme)}); } catch {}`,
          });
          for (const [width, height] of SITE_VIEWPORTS) {
            await page.setViewport(width, height, width === 390);
            // Reduced motion: the pages in REDUCED_MOTION_PAGES.
            for (const name of visitPages(pages, reduced)) {
              if (wanted(name, width, theme)) await visit({ name, width, height, theme, reduced });
            }
          }
          await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        }
      }
    }, { ...opts, root: SITE, files: three.files, args: ['--enable-unsafe-swiftshader'] });
    const total = report.visits.reduce((sum, visit) => sum + visit.issues.length, 0);
    report.passed = total === 0;
    report.findings = total;
    const homes = report.visits.filter((visit) => visit.hero);
    report.heroLive = homes.filter((visit) => visit.hero.live).length;
    const lines = [...summaryLines(report.visits),
      `three.js: ${three.source}; live mark mounted on ${report.heroLive} of ${homes.length} home page visits`, ...report.notes];
    await writeFile(join(output, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
    await writeFile(join(output, 'summary.txt'), lines.join('\n') + '\n');
    console.log(lines.join('\n'));
    if (!report.passed) process.exitCode = 1;
  }
} catch (error) { console.error(`FAIL: ${error.message}`); process.exitCode = 1; }
