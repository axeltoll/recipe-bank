// On a phone the open filter panel is a modal sheet (public/ui/home.js applySheet): everything outside it is inert,
// so neither Tab nor Shift+Tab can leave it. The skip link sits outside the header, so it needs the same treatment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';

installUiResolver();
const { document, get } = installBrowser(['view', 'toast', 'stats', 'skip', 'topbar', 'open-add']);
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }); // a phone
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
