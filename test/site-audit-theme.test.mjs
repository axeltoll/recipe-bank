// site/js/theme.js runs the whole theme: before first paint it sets the theme and the browser bar colour, and it
// handles the theme button itself, so the button it reveals always works, also when js/main.js never runs. Run here
// in a node:vm context with a stand-in document, the way a browser runs a classic script in <head>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { installSiteDom } from './helpers/site-dom.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SOURCE = await readFile(join(ROOT, 'site/js/theme.js'), 'utf8');
const LIGHT_BG = '#faf6f0';
const DARK_BG = '#14110e';

/** Runs theme.js as the <head> of a page would, while the body is still loading. */
function runTheme({ stored = null, systemDark = false } = {}) {
  const store = new Map(stored == null ? [] : [['rb-site-theme', stored]]);
  const listeners = {};
  const classes = new Set(['no-js']);
  const attrs = {};
  const meta = { content: LIGHT_BG, setAttribute(k, v) { if (k === 'content') this.content = String(v); } };
  const button = { attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); }, closest: (sel) => (sel === '#theme-toggle' ? button : null) };
  const icon = { closest: button.closest }; // the sun or moon inside the button
  const elsewhere = { closest: () => null };
  const events = [];
  const media = {
    matches: systemDark,
    handlers: [],
    addEventListener(type, fn) { if (type === 'change') this.handlers.push(fn); },
  };
  const document = {
    readyState: 'loading',
    documentElement: {
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      getAttribute: (k) => attrs[k] ?? null,
      setAttribute: (k, v) => { attrs[k] = String(v); },
    },
    querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? meta : null),
    // The button is in the body, which does not exist yet while the script runs in <head>.
    getElementById: (id) => (id === 'theme-toggle' && document.readyState !== 'loading' ? button : null),
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    dispatchEvent: (event) => { events.push(event); return true; },
  };
  const context = {
    document,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); } },
    matchMedia: () => media,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  };
  context.window = context;
  runInNewContext(SOURCE, context);
  const ready = () => { document.readyState = 'interactive'; for (const fn of listeners.DOMContentLoaded ?? []) fn({}); };
  const click = (target) => { for (const fn of listeners.click ?? []) fn({ target }); };
  const system = (dark) => { media.matches = dark; for (const fn of media.handlers) fn({ matches: dark }); };
  return { theme: () => attrs['data-theme'], classes, meta, button, icon, elsewhere, events, store, ready, click, system };
}

test('before first paint: the theme, the scripted class and the browser bar colour are set', () => {
  const light = runTheme();
  assert.equal(light.theme(), 'light');
  assert.ok(light.classes.has('js') && !light.classes.has('no-js'));
  assert.equal(light.meta.content, LIGHT_BG);
  const dark = runTheme({ systemDark: true });
  assert.equal(dark.theme(), 'dark', 'the system preference');
  assert.equal(dark.meta.content, DARK_BG, 'the browser bar is dark from the first paint, not once main.js has run');
  const chosen = runTheme({ stored: 'light', systemDark: true });
  assert.equal(chosen.theme(), 'light', 'a stored choice wins');
  assert.equal(chosen.meta.content, LIGHT_BG);
  assert.equal(runTheme({ stored: 'blue', systemDark: true }).theme(), 'dark', 'an unknown stored value is ignored');
});

test('the theme button works from theme.js alone: theme, storage, browser bar, label and the hero event', () => {
  const page = runTheme();
  page.ready();
  assert.equal(page.button.attrs['aria-label'], 'Switch to the dark theme', 'the label is set once the button exists');
  page.click(page.icon);
  assert.equal(page.theme(), 'dark');
  assert.equal(page.store.get('rb-site-theme'), 'dark');
  assert.equal(page.meta.content, DARK_BG);
  assert.equal(page.button.attrs['aria-label'], 'Switch to the light theme');
  const last = page.events.at(-1);
  assert.ok(last && last.type === 'rb:theme' && last.detail === 'dark', 'the hero mark hears the new theme');
  page.click(page.icon);
  assert.equal(page.theme(), 'light');
  assert.equal(page.store.get('rb-site-theme'), 'light');
  assert.equal(page.meta.content, LIGHT_BG);
  page.click(page.elsewhere);
  assert.equal(page.theme(), 'light', 'a click anywhere else changes nothing');
});

test('the system theme is followed only until the visitor chooses', () => {
  const page = runTheme();
  page.system(true);
  assert.equal(page.theme(), 'dark');
  assert.equal(page.meta.content, DARK_BG);
  page.ready();
  page.click(page.icon); // the visitor picks light
  page.system(false);
  page.system(true);
  assert.equal(page.theme(), 'light', 'the stored choice stays');
});

test('main.js leaves the theme alone: no theme attribute, no second click handler', async (t) => {
  const dom = installSiteDom(['theme-toggle']);
  t.after(dom.restore);
  await import('../site/js/main.js?theme-audit');
  const html = dom.document.documentElement;
  assert.equal(html.getAttribute('data-theme'), null, 'main.js does not set the theme');
  dom.els['theme-toggle'].fire('click');
  assert.equal(html.getAttribute('data-theme'), null, 'a click on the button is not handled by main.js');
});
