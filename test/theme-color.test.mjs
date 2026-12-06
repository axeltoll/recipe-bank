// The browser bar colour (#33): index.html gives one <meta name="theme-color"> per prefers-color-scheme for first
// paint; public/ui/theme.js makes them follow the theme the reader picks, and puts them back for "same as the
// device". The colours are the --bg tokens of public/styles.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const html = await readFile(join(ROOT, 'public', 'index.html'), 'utf8');
const css = await readFile(join(ROOT, 'public', 'styles.css'), 'utf8');

/** --bg in the first rule for `selector`. */
function bgOf(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no rule for ${selector}`);
  return /--bg:\s*([^;]+);/.exec(css.slice(start))[1].trim();
}
const BG = { light: bgOf(':root'), dark: bgOf(":root[data-theme='dark']") };

/** The theme-color metas of index.html as stand-in elements. */
const metas = [...html.matchAll(/<meta name="theme-color"([^>]*)>/g)].map(([, rest]) => {
  const attrs = { name: 'theme-color' };
  for (const [, k, v] of rest.matchAll(/([a-z-]+)="([^"]*)"/g)) attrs[k] = v;
  return {
    attrs,
    getAttribute: (k) => (Object.hasOwn(attrs, k) ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
  };
});
const content = () => Object.fromEntries(metas.map((m) => [/dark/.test(m.attrs.media) ? 'dark' : 'light', m.attrs.content]));

test('index.html gives each colour scheme its --bg as theme-color for first paint', () => {
  assert.equal(metas.length, 2);
  assert.equal(bgOf(":root:not([data-theme='light'])"), BG.dark, 'both dark palettes share --bg');
  assert.deepEqual(content(), BG);
});

test('the theme button sets theme-color to the chosen theme and restores it for "same as the device"', async () => {
  installUiResolver();
  const dom = installBrowser(['view', 'toast', 'theme-toggle']);
  dom.document.querySelectorAll = (sel) => (sel === 'meta[name="theme-color"]' ? metas : []);
  // index.html applied a remembered dark theme before first paint.
  dom.document.documentElement.dataset.theme = 'dark';
  const { setupTheme } = await import('../public/ui/theme.js');
  setupTheme();
  assert.deepEqual(content(), { light: BG.dark, dark: BG.dark }, 'a remembered theme shows at boot');

  const press = () => dom.get('theme-toggle').dispatchEvent({ type: 'click' });
  press(); // dark → same as the device
  assert.deepEqual(content(), BG);
  press(); // → light
  assert.deepEqual(content(), { light: BG.light, dark: BG.light });
  press(); // → dark
  assert.deepEqual(content(), { light: BG.dark, dark: BG.dark });
  press(); // → same as the device again
  assert.deepEqual(content(), BG);
  clearTimeout((await import('../public/ui/core.js')).toast.t);
});
