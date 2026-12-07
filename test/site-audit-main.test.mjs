// site/js/main.js run in Node on a stand-in DOM (test/helpers/site-dom.mjs). main.js starts every part when it
// is imported, so each test imports its own copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installSiteDom } from './helpers/site-dom.mjs';

let copies = 0;
async function loadMain(t, ids) {
  const dom = installSiteDom(ids);
  t.after(dom.restore);
  await import(`../site/js/main.js?copy=${++copies}`);
  return dom;
}

test('the sticky action follows the latest hero entry of a batch, not the first', async (t) => {
  const { els, observers } = await loadMain(t, ['sticky-cta', 'hero']);
  const hero = observers.find((o) => o.targets.includes(els.hero));
  // One batch, oldest first: the hero was on screen, then left it (a restored scroll position, a fast jump).
  hero.callback([{ isIntersecting: true, target: els.hero }, { isIntersecting: false, target: els.hero }]);
  assert.ok(els['sticky-cta'].classes.has('is-on'), 'the hero is off screen now: the bar shows');
  hero.callback([{ isIntersecting: false, target: els.hero }, { isIntersecting: true, target: els.hero }]);
  assert.ok(!els['sticky-cta'].classes.has('is-on'), 'the hero is back on screen: the bar hides');
});

test('the reading progress stays between 0 and 1, also in overscroll', async (t) => {
  const { els } = await loadMain(t, ['scroll-progress']);
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  const progress = (y) => {
    globalThis.scrollY = y;
    globalThis.fire('scroll');
    frames.splice(0).forEach((fn) => fn());
    return Number(/scaleX\(([^)]*)\)/.exec(els['scroll-progress'].style.transform)[1]);
  };
  assert.equal(progress(-40), 0, 'Safari overscroll at the top: scrollY is negative');
  assert.equal(progress(4200), 1, 'the bottom (scrollHeight 5000, innerHeight 800)');
  assert.equal(progress(99999), 1, 'overscroll at the bottom');
  assert.equal(progress(2100), 0.5);
});

test('installSiteDom puts the globals it replaced back', () => {
  const keys = ['window', 'document', 'matchMedia', 'IntersectionObserver', 'CustomEvent', 'requestAnimationFrame',
    'cancelAnimationFrame', 'requestIdleCallback', 'scrollX', 'scrollY', 'innerHeight', 'addEventListener',
    'removeEventListener', 'dispatchEvent', 'fire'];
  const before = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const { restore } = installSiteDom(['hero']);
  assert.ok(globalThis.document.getElementById('hero'), 'the stand-in DOM is installed');
  globalThis.scrollY = 300; // a test may change a global after the install
  restore();
  for (const k of keys) assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, k), before[k], k);
});

test('the reading progress is redrawn when the page grows without a scroll or resize', async (t) => {
  const watchers = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; watchers.push(this); }
    observe(target, options = {}) { this.targets.push(target); this.options = options; }
    unobserve() {}
    disconnect() {}
  };
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'ResizeObserver', saved); else delete globalThis.ResizeObserver; });
  const { els, document } = await loadMain(t, ['scroll-progress']);
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  const ratio = () => Number(/scaleX\(([^)]*)\)/.exec(els['scroll-progress'].style.transform)[1]);
  globalThis.scrollY = 2100;
  globalThis.fire('scroll');
  frames.splice(0).forEach((fn) => fn());
  assert.equal(ratio(), 0.5);

  // Images and fonts load, the sticky bar adds its padding: the page is twice as tall, nobody scrolled.
  document.documentElement.scrollHeight = 9000;
  const watch = watchers.find((w) => w.targets.includes(document.body) || w.targets.includes(document.documentElement));
  assert.ok(watch, 'a ResizeObserver watches the page');
  // The sticky bar's room is padding on the body: only the border box (or the root element) sees it change.
  assert.ok(watch.targets[0] === document.documentElement || watch.options.box === 'border-box', 'padding changes are seen');
  watch.callback([{ target: watch.targets[0] }]);
  frames.splice(0).forEach((fn) => fn());
  assert.equal(ratio(), Number((2100 / 8200).toFixed(4)));
});
