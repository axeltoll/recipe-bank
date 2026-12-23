import { SELECTORS } from './selectors.mjs';

/**
 * The size of an absolutely positioned ::before or ::after with px insets on all four sides. Its containing
 * block is the element's padding box, so the insets are taken from the border box less the borders.
 * `box` is the element's border box ({ width, height }), `border` its border widths and `inset` the pseudo's
 * [top, right, bottom, left]. Pure: it runs in the page as part of measureLayout.
 */
export function pseudoBox(box, border, [top, right, bottom, left]) {
  return {
    width: box.width - border.left - border.right - left - right,
    height: box.height - border.top - border.bottom - top - bottom,
  };
}

// Runs in the page. Return measurements only; keep thresholds independently testable.
function measure(pseudoBox) {
  const visible = (el) => el.getClientRects().length > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const describe = (el) => ({
    tag: el.tagName.toLowerCase(), id: el.id || undefined,
    text: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 100),
  });
  // A link inside running text (an inline link in a sentence) is sized by the line it sits in; WCAG 2.5.8
  // exempts it from the target size rule. Marked here, so a check can choose to skip it.
  const squash = (text) => (text || '').trim().replace(/\s+/g, ' ');
  const inText = (el) => {
    if (!el.matches('a[href]') || getComputedStyle(el).display !== 'inline') return false;
    const block = el.parentElement?.closest('p, li, dd, dt, td, th, figcaption, blockquote');
    return Boolean(block) && squash(block.textContent).length > squash(el.textContent).length;
  };
  const targets = [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex="0"]')]
    .filter((el) => !el.disabled && visible(el))
    .map((el) => {
      // The label is the actual hit area of a checkbox/radio, including its text.
      const hit = el.matches('input[type="checkbox"], input[type="radio"]') && el.labels?.length ? el.labels[0] : el;
      const r = hit.getBoundingClientRect();
      // A positioned ::before or ::after with negative insets widens the hit area past the element's box.
      let { width, height } = r;
      const own = getComputedStyle(hit);
      const border = Object.fromEntries(['top', 'right', 'bottom', 'left'].map((side) => [side, parseFloat(own.getPropertyValue(`border-${side}-width`)) || 0]));
      for (const pseudo of ['::before', '::after']) {
        const ps = getComputedStyle(hit, pseudo);
        if (ps.content === 'none' || ps.position !== 'absolute' || own.position === 'static') continue;
        const inset = ['top', 'right', 'bottom', 'left'].map((side) => (/^-?[\d.]+px$/.test(ps[side]) ? parseFloat(ps[side]) : null));
        if (inset.includes(null)) continue;
        const box = pseudoBox(r, border, inset);
        width = Math.max(width, box.width);
        height = Math.max(height, box.height);
      }
      return { ...describe(el), width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10, inText: inText(el) };
    });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const textLines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const parent = node.parentElement;
    if (!node.textContent.trim() || !visible(parent) || parent.closest('script, style, button, select, textarea, svg')) continue;
    const style = getComputedStyle(parent);
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // Average glyph width for readable prose, rather than CSS ch (the width of '0').
    const sample = 'The quick brown fox jumps over the lazy dog. ';
    const charWidth = context.measureText(sample).width / sample.length;
    if (!charWidth) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const widest = Math.max(0, ...[...range.getClientRects()].map((r) => r.width));
    const estimatedCharacters = Math.min(node.textContent.trim().length, widest / charWidth);
    if (estimatedCharacters > 80) textLines.push({ ...describe(parent), estimatedCharacters: Math.round(estimatedCharacters), width: Math.round(widest) });
  }
  const paints = (el) => {
    const style = getComputedStyle(el);
    if (Number(style.opacity) === 0 || style.visibility !== 'visible') return false;
    const color = style.backgroundColor;
    return style.backgroundImage !== 'none' || (color !== 'transparent' && !/rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(color));
  };
  // HTML's background, or BODY's propagated canvas background, covers the viewport
  // even when the document is shorter than the screenshot. Inspect both edges too.
  const canvasPainted = paints(document.documentElement) || paints(document.body);
  const edgeSamples = [0, innerWidth - 1].flatMap((x) => [0, Math.floor(innerHeight / 2), innerHeight - 1].map((y) => ({
    x, y, painted: canvasPainted || document.elementsFromPoint(x, y).some(paints),
  })));
  // The page title, at the start, middle and end of its first line: something drawn over it hides where you are.
  // Not filter(visible): a page that fades in is measured while its title is still transparent.
  const coveredTitles = [...document.querySelectorAll('h1')].flatMap((el) => {
    if (!el.checkVisibility({ checkVisibilityCSS: true }) || el.getBoundingClientRect().width <= 1) return []; // 1px: for screen readers
    const range = document.createRange();
    range.selectNodeContents(el);
    const line = range.getClientRects()[0];
    if (!line || line.top < 0 || line.bottom > innerHeight) return [];
    const covers = [line.left + 2, (line.left + line.right) / 2, line.right - 2]
      .map((x) => document.elementFromPoint(x, (line.top + line.bottom) / 2))
      .find((top) => top && !el.contains(top) && !top.contains(el));
    return covers ? [{ ...describe(el), by: covers.id || covers.className || covers.tagName.toLowerCase() }] : [];
  });
  return {
    width: innerWidth, height: innerHeight,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    targets, textLines, edgeSamples, coveredTitles,
    background: { html: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor },
  };
}

/** Runs in the page: whether every stylesheet is in. A feature page adds its own when it opens, after the page is drawn. */
export function stylesLoaded() {
  return [...document.querySelectorAll('link[rel="stylesheet"]')].every((link) => link.sheet);
}

/**
 * Runs in the page: `page.evaluate(measureLayout)` sends its source text (cdp.mjs), so the helpers it uses are
 * written into that text rather than imported.
 */
export const measureLayout = new Function(`return (${measure})(${pseudoBox});`);

// The phone and wide rules follow the viewport that was asked for; innerWidth can be a scrollbar narrower.
const TOLERANCE = 20;

/** `viewport` is the requested width (defaults to the measured one). */
export function layoutIssues(measurements, viewport = measurements.width) {
  const issues = [];
  if (measurements.scrollWidth > measurements.width) issues.push({ check: 'sideways-scroll', scrollWidth: measurements.scrollWidth, viewport: measurements.width });
  if (viewport <= 390 + TOLERANCE) for (const target of measurements.targets) {
    if (target.width < 44 || target.height < 44) issues.push({ check: 'tap-target', ...target });
  }
  // Allow small font-metric differences around the 80-character target.
  for (const line of measurements.textLines) if (line.estimatedCharacters > 85) issues.push({ check: 'line-length', ...line });
  for (const title of measurements.coveredTitles ?? []) issues.push({ check: 'covered-title', ...title });
  if (viewport >= 1920 - TOLERANCE) for (const edge of measurements.edgeSamples) {
    if (!edge.painted) issues.push({ check: 'unpainted-edge', ...edge });
  }
  return issues;
}

/** The recipe the device check measures: the first one with steps, since the recipe page waits for its step list. */
export function deviceRecipe(recipes) {
  const recipe = recipes.find((r) => r.components?.some((c) => c.steps?.length));
  if (!recipe) throw new Error(`No recipe has steps, so the recipe page cannot be measured (checked: ${recipes.map((r) => r.id).join(', ') || 'none'})`);
  return recipe;
}

/**
 * On a phone the filters are a bottom sheet behind the Filters button. Open it and measure it, so small chips
 * cannot evade the check. A missing button, or a sheet that never opens, is a finding, not a pass.
 * Returns { issues, opened, close } where close says the check opened the sheet and should close it again.
 */
export async function filterSheetIssues(page, baseline, viewport) {
  const state = await page.evaluate(`(() => {
    const toggle = document.querySelector(${JSON.stringify(SELECTORS.filterToggle)});
    if (!toggle) return 'missing';
    if (toggle.getAttribute('aria-expanded') === 'true') return 'open';
    toggle.click();
    return 'clicked';
  })()`);
  if (state === 'missing') return { issues: [{ check: 'filter-sheet', text: `${SELECTORS.filterToggle} is missing` }], opened: false, close: false };
  try {
    await page.waitFor(SELECTORS.filtersOpen);
  } catch {
    return { issues: [{ check: 'filter-sheet', text: `${SELECTORS.filtersOpen} never appeared` }], opened: false, close: state === 'clicked' };
  }
  const seen = new Set(baseline.map((issue) => JSON.stringify(issue)));
  const issues = layoutIssues(await page.evaluate(measureLayout), viewport)
    .filter((issue) => issue.check !== 'covered-title') // the open sheet lies over the page
    .filter((issue) => !seen.has(JSON.stringify(issue))).map((issue) => ({ ...issue, state: 'filters-open' }));
  return { issues, opened: true, close: state === 'clicked' };
}

/**
 * The page with the browser's text size at "Very large" (24 px where 16 is usual): columns sized in rem grow with it,
 * the window does not. Returns the sideways scroll as issues, and puts the text back.
 */
export async function largeTextIssues(page, viewport) {
  const size = (px) => page.evaluate(`(async () => {
    document.documentElement.style.fontSize = ${JSON.stringify(px)};
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  await size('24px');
  let issues;
  try {
    issues = layoutIssues(await page.evaluate(measureLayout), viewport)
      .filter((issue) => issue.check === 'sideways-scroll').map((issue) => ({ ...issue, state: 'large-text' }));
  } catch (e) {
    await size('').catch(() => {}); // a page that is gone fails here too: the first error is the one to report
    throw e;
  }
  await size('');
  return issues;
}
