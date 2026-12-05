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
