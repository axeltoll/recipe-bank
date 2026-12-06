// Rules for the website check (scripts/site-check.mjs). Pure: the browser work stays in the script, the
// thresholds here are tested on their own (test/site-check.test.mjs).
import { layoutIssues } from './layout.mjs';

export const SITE_VIEWPORTS = [[390, 844], [768, 1024], [1280, 800], [1920, 1080], [2560, 1440]];
export const THEMES = ['light', 'dark'];
/** The localStorage key site/js/theme.js reads before first paint. */
export const THEME_KEY = 'rb-site-theme';
/** The host three.js comes from (THREE_URL in site/js/hero.js). */
export const CDN_HOST = 'cdn.jsdelivr.net';
/** Below the desktop breakpoint the layouts are the touch ones (phone and tablet): tap targets count there. */
export const TOUCH_BELOW = 1280;
/**
 * Pages visited again under prefers-reduced-motion: the home page, where it changes what loads, and getting
 * started, the other page with the live demo link.
 */
export const REDUCED_MOTION_PAGES = ['index', 'getting-started'];
const MIN_TARGET = 44;
const CODE_TAGS = new Set(['code', 'pre', 'kbd', 'samp']);

/**
 * Layout findings for one site page: sideways scroll, over-long lines and unpainted edges as in the dashboard
 * check (layout.mjs), plus tap targets under 44 px at every touch width. A link inside running text is exempt,
 * and so are lines of code.
 */
export function siteIssues(measurements, viewport = measurements.width) {
  // Code blocks scroll inside themselves and are not prose: their lines are exempt from the measure.
  const textLines = measurements.textLines.filter((line) => !CODE_TAGS.has(line.tag));
  const issues = layoutIssues({ ...measurements, targets: [], textLines }, viewport);
  if (viewport < TOUCH_BELOW) {
    for (const target of measurements.targets) {
      if (!target.inText && (target.width < MIN_TARGET || target.height < MIN_TARGET)) issues.push({ check: 'tap-target', ...target });
    }
  }
  return issues;
}

/** The pages (names without .html) to visit in one pass: every page, or under reduced motion REDUCED_MOTION_PAGES. */
export const visitPages = (pages, reduced) => (reduced ? pages.filter((page) => REDUCED_MOTION_PAGES.includes(page)) : pages);

/** The host of a URL, or '' when it is not one. */
export const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };

/**
 * What a page may request from a host other than the local server, by page name: three.js over https from CDN_HOST
 * (the three package's path, THREE_URL in site/js/hero.js), on the home page only.
 */
export const REMOTE_ALLOWED = { index: [{ host: CDN_HOST, path: '/npm/three@' }] };

const remoteAllowed = (name, url) => url.protocol === 'https:' && Object.hasOwn(REMOTE_ALLOWED, name)
  && REMOTE_ALLOWED[name].some(({ host, path }) => url.host === host && url.pathname.startsWith(path));

/**
 * The requests of one visit to a host other than the local server (`origin`), and a finding for each one
 * REMOTE_ALLOWED does not allow on that page. `urls` are every request URL of the visit; data: and blob: URLs
 * never reach a host and are left out. Each recorded request is { url, host, allowed }.
 */
export function remoteRequests({ name, origin, urls }) {
  const remote = [];
  for (const raw of urls) {
    let url;
    try { url = new URL(raw); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === origin) continue;
    remote.push({ url: raw, host: url.host, allowed: remoteAllowed(name, url) });
  }
  const issues = remote.filter((r) => !r.allowed).map(({ url, host }) => ({ check: 'remote-request', url, host }));
  return { remote, issues };
}

/**
 * Findings for the home page hero. `canvases` is the most canvases seen at once, `cdnRequests` the requests to
 * CDN_HOST, `poster` whether the SVG poster is in the page, `reduced` whether prefers-reduced-motion was on.
 */
export function heroIssues({ canvases, cdnRequests, poster, reduced }) {
  const issues = [];
  if (canvases > 1) issues.push({ check: 'canvas-count', canvases });
  if (!poster) issues.push({ check: 'hero-poster', text: 'the SVG poster is missing' });
  if (reduced && canvases > 0) issues.push({ check: 'reduced-motion-canvas', canvases });
  if (reduced && cdnRequests > 0) issues.push({ check: 'reduced-motion-request', cdnRequests });
  return issues;
}

/** Widths where the hero's stage travels (from TRAVEL_FROM in site/js/hero-boot.js) and its path is sampled. */
export const TRAVEL_WIDTHS = [1280, 1920];
/** How far the stage may be from where it belongs (px), and how far it may move per px of scroll. */
export const STAGE_TOLERANCE = 2;
export const STAGE_MAX_SPEED = 6; // the slide itself peaks near 3-4 px per px; a jump by scrollY is far beyond

const off = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Whether a home page visit samples the stage path: with the live mark (`three` is the run's three.js source,
 * 'local-copy' when SITE_CHECK_THREE is set), motion allowed, the light theme and a travel width.
 */
export const samplesStagePath = ({ three, reduced, theme, width }) =>
  three === 'local-copy' && !reduced && theme === THEMES[0] && TRAVEL_WIDTHS.includes(width);

/**
 * Findings for a visit that should sample the stage path but has no live stage (`live` false: the mark did not
 * mount). Without this the path probe is skipped and the visit passes unchecked.
 */
export function liveStageIssues({ live, ...visit }) {
  if (!samplesStagePath(visit) || live) return [];
  return [{ check: 'stage-not-live', width: visit.width, text: 'the live mark did not mount, so the stage path was not sampled' }];
}

/**
 * Findings for a home page visit whose live mark should have mounted and did not: with the local three.js copy
 * (`three` 'local-copy') and motion allowed, at every width and in both themes. A visit that samples the stage
 * path reports it once, as liveStageIssues does. The stub never mounts the mark and reduced motion must not, so
 * neither is a finding here (heroIssues covers reduced motion).
 */
export function heroLiveIssues({ live, ...visit }) {
  if (live || visit.three !== 'local-copy' || visit.reduced) return [];
  if (samplesStagePath(visit)) return liveStageIssues({ live, ...visit });
  return [{ check: 'hero-not-live', width: visit.width, theme: visit.theme, text: 'the live mark did not mount with the local three.js copy' }];
}

/**
 * The result of the stage path probe at a travel width. `breakpoint` is the stage after widening across the
 * breakpoint (null: the stage did not turn fixed), `walk` the sampled path (null: the fixed stage was gone before
 * or during the walk). Either is a finding, never a crash.
 */
export function stagePathResult({ width, breakpoint, walk }) {
  if (!breakpoint) return { sampled: false, issues: [{ check: 'stage-not-fixed', width }] };
  if (!walk) return { sampled: false, issues: [{ check: 'stage-lost', width, text: 'the fixed stage disappeared before or while the path was sampled' }] };
  const issues = stagePathIssues({ breakpoint, ...walk });
  return { sampled: true, breakpoint, samples: walk.path.length, landed: walk.landed, top: walk.top, issues };
}

/**
 * Findings for the stage's path on a travel width (#23). Points are viewport centres ({ x, y }).
 * - `breakpoint`: the page was scrolled, then widened from below the breakpoint: the fixed stage must start
 *   on its hero slot as the slot is on screen, not at the slot's document position.
 * - `path`: samples ({ scrollY, x, y }) while scrolling past the landing and back to the top: no step may
 *   move the stage further than STAGE_MAX_SPEED px per px of scroll.
 * - `top` and `landed`: the stage on the hero slot at the top, and on the landing slot past the travel.
 */
export function stagePathIssues({ breakpoint, path, top, landed }) {
  const issues = [];
  if (breakpoint && off(breakpoint.stage, breakpoint.slot) > STAGE_TOLERANCE) {
    issues.push({ check: 'stage-breakpoint-jump', scrollY: breakpoint.scrollY, stage: breakpoint.stage, slot: breakpoint.slot });
  }
  for (let i = 1; i < (path ?? []).length; i += 1) {
    const [a, b] = [path[i - 1], path[i]];
    const limit = STAGE_MAX_SPEED * Math.abs(b.scrollY - a.scrollY) + STAGE_TOLERANCE;
    if (off(a, b) > limit) issues.push({ check: 'stage-path-jump', from: a, to: b, moved: Math.round(off(a, b)) });
  }
  if (top && off(top.stage, top.slot) > STAGE_TOLERANCE) issues.push({ check: 'stage-top', ...top });
  if (landed && off(landed.stage, landed.slot) > STAGE_TOLERANCE) issues.push({ check: 'stage-landed', ...landed });
  return issues;
}

/** Summary lines: one verdict, then one line per visit with its findings counted by check. */
export function summaryLines(visits) {
  const total = visits.reduce((sum, visit) => sum + visit.issues.length, 0);
  const failed = visits.filter((visit) => visit.issues.length).length;
  return [
    total ? `FAIL: site check (${failed} of ${visits.length} visits, ${total} findings)` : `PASS: site check (${visits.length} visits)`,
    ...visits.map((visit) => {
      const counts = {};
      for (const issue of visit.issues) counts[issue.check] = (counts[issue.check] ?? 0) + 1;
      return `${visit.label}: ${visit.issues.length ? JSON.stringify(counts) : 'pass'}`;
    }),
  ];
}
