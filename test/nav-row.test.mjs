// The section row in the header scrolls sideways on a phone: the current section has to be in view (public/app.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './helpers/bank.mjs';
import * as nav from '../lib/nav.mjs';

const { rowScroll } = nav;

test('the row scrolls just far enough to show the current section, with a bit of its neighbour', () => {
  // A row 374 px wide, `scroll` px along; the section's place is measured from the row's visible left edge.
  assert.equal(rowScroll({ left: 344, right: 412 }, 374, 0), 70, 'cut off on the right: 412 + 32 - 374');
  assert.equal(rowScroll({ left: -60, right: 24 }, 374, 70), 0, 'cut off on the left, never below 0');
  assert.equal(rowScroll({ left: -60, right: 24 }, 374, 200), 108, '200 - 60 - 32');
  assert.equal(rowScroll({ left: 100, right: 200 }, 374, 70), 70, 'in view: the row stays where the reader left it');
  assert.equal(rowScroll({ left: -0.4, right: 90 }, 374, 60), 60, 'a fraction of a pixel is in view');
  assert.equal(rowScroll({ left: 0, right: 400 }, 374, 50), 50, 'wider than the row, its start in view: it stays');
  assert.equal(rowScroll({ left: 20, right: 420 }, 374, 50), 70, 'wider than the row: scrolled to its start, no further');
});

test('the dashboard applies it when the section changes and when the web font arrives', async () => {
  const app = await readFile(join(ROOT, 'public', 'app.js'), 'utf8');
  const render = app.slice(app.indexOf('function renderNav('), app.indexOf('/** What a view that threw shows'));
  assert.match(render, /showCurrentSection\(\);\s*\}/);
  assert.match(app, /nav\.scrollLeft = rowScroll\(/);
  assert.match(app, /'loadingdone', \(\) => \{ if \(!rowMoved\) showCurrentSection\(\); \}\);/, 'not under the finger of a reader who moved the row');
  assert.match(app, /for \(const type of \['pointerdown', 'wheel', 'focusin'\]\) \$\('#nav'\)\.addEventListener\(type, \(\) => \{ rowMoved = true; \}, \{ passive: true \}\);/);
  // Only for the keyboard: a row that moves between press and release would lose the tap.
  assert.match(app, /addEventListener\('focusin', \(e\) => \{ if \(e\.target\.matches\(':focus-visible'\)\) showInRow\(e\.target\); \}\);/);
});
