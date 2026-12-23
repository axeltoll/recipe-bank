import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFile } from 'node:fs/promises';
import { layoutIssues, deviceRecipe, filterSheetIssues, largeTextIssues, measureLayout, pseudoBox } from '../scripts/browser/layout.mjs';

const snapshot = (overrides = {}) => ({ width: 390, scrollWidth: 390, targets: [], textLines: [], edgeSamples: [], ...overrides });
test('device audit fails sideways scroll, undersized mobile targets and long lines', () => {
  const issues = layoutIssues(snapshot({ scrollWidth: 391,
    targets: [{ width: 44, height: 44 }, { width: 43.9, height: 44 }, { width: 100, height: 30 }],
    textLines: [{ estimatedCharacters: 80 }, { estimatedCharacters: 85 }, { estimatedCharacters: 86 }],
  }));
  assert.deepEqual(issues.map((i) => i.check), ['sideways-scroll', 'tap-target', 'tap-target', 'line-length']);
});
test('tap target rule is mobile-only, edge paint rule is wide-only', () => {
  const values = { targets: [{ width: 10, height: 10 }], edgeSamples: [{ painted: false, x: 0, y: 0 }, { painted: true, x: 1, y: 0 }] };
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 1280 })), []);
  assert.equal(layoutIssues(snapshot({ ...values, width: 1920 }))[0].check, 'unpainted-edge');
  assert.equal(layoutIssues(snapshot({ ...values, width: 2560 }))[0].check, 'unpainted-edge');
});
test('the phone and wide rules follow the requested viewport, with a scrollbar of tolerance', () => {
  const values = { targets: [{ width: 10, height: 10 }], edgeSamples: [{ painted: false, x: 0, y: 0 }] };
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 389, scrollWidth: 389 })).map((i) => i.check), ['tap-target']);
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 1919, scrollWidth: 1919 })).map((i) => i.check), ['unpainted-edge']);
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 375, scrollWidth: 375 }), 390).map((i) => i.check), ['tap-target']);
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 1905, scrollWidth: 1905 }), 1920).map((i) => i.check), ['unpainted-edge']);
  assert.deepEqual(layoutIssues(snapshot({ ...values, width: 1280, scrollWidth: 1280 }), 1280), []);
});
test('a page title with something drawn over it is a finding at every width', () => {
  const coveredTitles = [{ tag: 'h1', text: 'What are we cooking?', by: 'filters' }];
  for (const width of [390, 768, 1280, 1920]) {
    assert.deepEqual(layoutIssues(snapshot({ width, scrollWidth: width, coveredTitles })),
      [{ check: 'covered-title', tag: 'h1', text: 'What are we cooking?', by: 'filters' }]);
  }
});

test('the device check measures a recipe that has steps, and names the recipes when none has', () => {
  const recipe = (id, steps) => ({ id, components: [{ steps }] });
  assert.equal(deviceRecipe([recipe('empty', []), recipe('full', [{ text: 'Cook' }])]).id, 'full');
  assert.throws(() => deviceRecipe([recipe('empty', []), recipe('none', [])]), /No recipe has steps.*empty, none/);
});

// A fake page: evaluate() answers the toggle probe with `state`, and measureLayout with `measured`.
function fakePage({ state, opens = true, measured = snapshot() }) {
  return {
    evaluate: async (fn) => (fn === measureLayout ? measured : state),
    waitFor: async () => { if (!opens) throw new Error('Timed out waiting for page condition'); },
  };
}

// The run needs Chrome, so this reads the script: a run that stops half way must not leave an older PASS behind.
test('the device check removes the summary of an earlier run before it starts the browser', async () => {
  const src = await readFile(new URL('../scripts/device-check.mjs', import.meta.url), 'utf8');
  const removed = src.search(/for \(const name of \['summary\.json', 'summary\.txt'\]\) await rm\(join\(output, name\), \{ force: true \}\);/);
  assert.ok(removed > 0, 'both files are removed');
  assert.ok(removed < src.indexOf('await withBrowser('), 'before the browser starts');
});

test('a missing Filters button or a sheet that never opens fails the phone home page', async () => {
  const missing = await filterSheetIssues(fakePage({ state: 'missing' }), [], 390);
  assert.deepEqual(missing.issues.map((i) => i.check), ['filter-sheet']);
  assert.equal(missing.opened, false);
  const stuck = await filterSheetIssues(fakePage({ state: 'clicked', opens: false }), [], 390);
  assert.deepEqual(stuck.issues.map((i) => i.check), ['filter-sheet']);
  assert.equal(stuck.close, true, 'the check still closes what it clicked');
});

test('the open filter sheet reports only findings the closed page did not have', async () => {
  const old = { check: 'tap-target', width: 10, height: 10 };
  const chip = { check: 'tap-target', width: 30, height: 30 };
  const measured = snapshot({ targets: [{ width: 10, height: 10 }, { width: 30, height: 30 }],
    coveredTitles: [{ tag: 'h1', text: 'What are we cooking?', by: 'filters' }] }); // by the sheet: as it should be
  const sheet = await filterSheetIssues(fakePage({ state: 'clicked', measured }), [old], 390);
  assert.deepEqual(sheet.issues, [{ ...chip, state: 'filters-open' }]);
  assert.deepEqual([sheet.opened, sheet.close], [true, true]);
  const already = await filterSheetIssues(fakePage({ state: 'open', measured }), [old], 390);
  assert.equal(already.close, false, 'a sheet that was already open stays open');
});

test('large text: only the sideways scroll is reported, and the text size is put back', async () => {
  const sizes = [];
  const pageWith = (measured) => ({
    async evaluate(what) {
      const size = /fontSize = "(.*?)"/.exec(String(what));
      if (!size) return measured();
      sizes.push(size[1]);
      return undefined;
    },
  });
  const wide = () => snapshot({ width: 768, scrollWidth: 982, textLines: [{ estimatedCharacters: 90 }] });
  assert.deepEqual(await largeTextIssues(pageWith(wide), 768),
    [{ check: 'sideways-scroll', scrollWidth: 982, viewport: 768, state: 'large-text' }]);
  assert.deepEqual(await largeTextIssues(pageWith(() => snapshot({ width: 768, scrollWidth: 768 })), 768), []);
  await assert.rejects(largeTextIssues(pageWith(() => { throw new Error('page gone'); }), 768), /page gone/);
  // The page died during the measurement: putting the text back fails too, and the first error is still the one reported.
  let measured = false;
  const dying = { async evaluate(what) {
    if (/fontSize = "/.test(String(what))) { if (measured) throw new Error('target closed'); return undefined; }
    measured = true;
    throw new Error('measurement failed');
  } };
  await assert.rejects(largeTextIssues(dying, 768), /measurement failed/);
  assert.deepEqual(sizes, ['24px', '', '24px', '', '24px', '']);
});

test('a pseudo-element hit box is measured from the padding box, not the border box', () => {
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  assert.deepEqual(pseudoBox({ width: 40, height: 30 }, none, [-4, -4, -4, -4]), { width: 48, height: 38 });
  assert.deepEqual(pseudoBox({ width: 40, height: 30 }, { top: 1, right: 2, bottom: 3, left: 4 }, [-4, -4, -4, -4]),
    { width: 42, height: 34 }, 'the borders are not part of the containing block');
  assert.deepEqual(pseudoBox({ width: 40, height: 30 }, { top: 2, right: 2, bottom: 2, left: 2 }, [0, 5, 0, 5]), { width: 26, height: 26 });
});

/**
 * A page with one 40 x 40 button, 2 px borders and a ::before with -4 px insets: as the page runs it, in a vm.
 * `title` is its h1 ({ width, opacity }) and `over` what lies on top of its left end.
 */
function measureFakeButton({ title, over } = {}) {
  const paints = { opacity: '1', visibility: 'visible', backgroundColor: 'rgb(255, 255, 255)', backgroundImage: 'none' };
  const button = {
    tagName: 'BUTTON', id: 'go', disabled: false, textContent: 'Go', labels: [],
    getAttribute: () => null, matches: () => false, getClientRects: () => [{}], checkVisibility: () => true,
    getBoundingClientRect: () => ({ width: 40, height: 40 }),
  };
  const h1 = title && {
    tagName: 'H1', id: '', textContent: 'What are we cooking?', getAttribute: () => null, contains: (el) => el === h1,
    getBoundingClientRect: () => ({ width: title.width }),
    checkVisibility: ({ checkOpacity } = {}) => !checkOpacity || title.opacity > 0,
  };
  const styles = {
    '::before': { content: '""', position: 'absolute', top: '-4px', right: '-4px', bottom: '-4px', left: '-4px' },
    '::after': { content: 'none' },
    '': { position: 'relative', display: 'inline-block', getPropertyValue: (name) => (/^border-\w+-width$/.test(name) ? '2px' : '') },
  };
  const page = {
    NodeFilter: { SHOW_TEXT: 4 }, innerWidth: 390, innerHeight: 844,
    getComputedStyle: (el, pseudo = '') => (el === button ? styles[pseudo] : paints),
    document: {
      documentElement: { scrollWidth: 390 }, body: { scrollWidth: 390 },
      querySelectorAll: (selector) => (selector === 'h1' ? [h1].filter(Boolean) : [button]), elementsFromPoint: () => [],
      createRange: () => ({ selectNodeContents() {}, getClientRects: () => [{ left: 32, right: 32 + title.width, top: 90, bottom: 140 }] }),
      elementFromPoint: (x) => (over && x < 100 ? over : h1),
      createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
      createTreeWalker: () => ({ nextNode: () => null }),
    },
  };
  return runInNewContext(`(${measureLayout})()`, page);
}

test('measureLayout runs from its source text and counts the border in a pseudo-element hit box', () => {
  const [target] = measureFakeButton().targets;
  assert.deepEqual([target.width, target.height], [44, 44], '40 - 2 * 2 + 2 * 4');
});

test('a covered page title is seen while the page fades in, and one for screen readers is left alone', () => {
  const over = { id: 'filters', contains: () => false };
  const by = (page) => [...measureFakeButton(page).coveredTitles].map((t) => t.by); // an array of this realm, not of the vm
  assert.deepEqual(by({ title: { width: 400, opacity: 1 } }), []);
  assert.deepEqual(by({ title: { width: 400, opacity: 1 }, over }), ['filters']);
  assert.deepEqual(by({ title: { width: 400, opacity: 0 }, over }), ['filters']);
  assert.deepEqual(by({ title: { width: 1, opacity: 1 }, over }), []);
});

test('the device check measures a page once its stylesheets are in: a feature page adds its own when it opens', async () => {
  const src = await readFile(new URL('../scripts/device-check.mjs', import.meta.url), 'utf8');
  const styled = src.indexOf('page.waitFor(stylesLoaded)');
  assert.ok(styled > src.indexOf('page.waitFor(ready)') && styled < src.indexOf('page.evaluate(measureLayout)'));
  const { stylesLoaded } = await import('../scripts/browser/layout.mjs');
  const loaded = (sheets) => {
    const before = globalThis.document;
    globalThis.document = { querySelectorAll: () => sheets.map((sheet) => ({ sheet })) };
    try { return stylesLoaded(); } finally { globalThis.document = before; }
  };
  assert.equal(loaded([{}, {}]), true);
  assert.equal(loaded([{}, null]), false);
});
