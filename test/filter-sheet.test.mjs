// On a phone the open filter panel is a modal sheet (public/ui/home.js applySheet): everything outside it is inert,
// so neither Tab nor Shift+Tab can leave it. The skip link sits outside the header, so it needs the same treatment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const { document, get } = installBrowser(['view', 'toast', 'stats', 'skip', 'topbar', 'open-add']);
const resized = [];
const phone = { matches: true, addEventListener: (type, fn) => resized.push(fn), removeEventListener() {} };
globalThis.matchMedia = () => phone;
document.documentElement.classList = { toggle() {} };
document.dispatchEvent = () => true;
get('view').querySelectorAll = () => [];
const { renderHome, teardownHome } = await import('../public/ui/home.js');

test('phone filter sheet: its close button gives the skip link back', () => {
  renderHome();
  get('filter-toggle').dispatchEvent({ type: 'click' });
  assert.equal(get('skip').inert, true);
  get('filter-close').dispatchEvent({ type: 'click' });
  assert.equal(get('filters').getAttribute('aria-modal'), null, 'the sheet is closed');
  assert.equal(get('skip').inert, false);
  assert.equal(get('topbar').inert, false);
});

test('phone filter sheet: the skip link is inert while the sheet is open, like the header', () => {
  renderHome();
  get('filter-toggle').dispatchEvent({ type: 'click' });
  assert.equal(get('filters').getAttribute('aria-modal'), 'true', 'the sheet is open as a modal dialog');
  assert.equal(get('topbar').inert, true);
  assert.equal(get('skip').inert, true, 'Shift+Tab from the sheet must not reach the skip link');

  teardownHome();
  assert.equal(get('topbar').inert, false);
  assert.equal(get('skip').inert, false, 'closing the sheet gives the skip link back');
});

// public/ui/press.js announces inside an open [aria-modal="true"], so the panel must carry it only while it is one.
test('the filter panel is modal only while it is the open sheet of a phone', () => {
  renderHome();
  const modal = () => get('filters').getAttribute('aria-modal');
  const resize = (matches) => { phone.matches = matches; for (const fn of resized) fn(); };
  const toggle = () => get('filter-toggle').dispatchEvent({ type: 'click' });
  assert.equal(modal(), null, 'closed');
  toggle();
  assert.equal(modal(), 'true');
  resize(false);
  assert.equal(modal(), null, 'the window grew: the same panel is inline');
  assert.equal(get('skip').inert, false);
  resize(true);
  assert.equal(modal(), 'true');
  toggle();
  resize(false);
  toggle();
  assert.equal(modal(), null, 'opened on a tablet');
  toggle();
  resize(true);
  teardownHome();
});
