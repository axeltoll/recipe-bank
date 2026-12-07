// site/js/hero.js run in Node: a stand-in DOM (test/helpers/site-dom.mjs) and a stand-in three.js
// (test/helpers/three-stub.mjs) in place of the CDN build, with the render loop driven frame by frame. What the
// mark draws is read back from the instance matrices it sets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { buildTiles } from '../site/js/hero-shapes.js';
import { smoothstep } from '../site/js/stage-math.js';
import { installSiteDom } from './helpers/site-dom.mjs';
import { morphTarget, mountHero, pixelRatio, THREE_URL } from '../site/js/hero.js';

const stubUrl = new URL('./helpers/three-stub.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === THREE_URL) return { url: stubUrl, shortCircuit: true };
    return next(specifier, context);
  },
});
const three = await import(stubUrl);

const tiles = buildTiles();
const FRAME_MS = 50; // the loop's longest step

/**
 * Mounts the mark on a 600 x 800 container, put back after test `t`. Returns the api, the switch reports
 * (`states`), the visibility observer, the resize callback and run(n), which plays n animation frames.
 */
async function mount(t, { dpr = 2, width = 1280 } = {}) {
  const dom = installSiteDom([]);
  const saved = ['ResizeObserver', 'devicePixelRatio', 'innerWidth'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  let frames = [];
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  globalThis.cancelAnimationFrame = () => { frames = []; };
  const resizers = [];
  globalThis.ResizeObserver = class { constructor(fn) { resizers.push(fn); } observe() {} disconnect() {} };
  globalThis.devicePixelRatio = dpr;
  globalThis.innerWidth = width;

  const container = dom.document.createElement('div');
  container.clientWidth = 600;
  container.clientHeight = 800;
  const states = [];
  const api = await mountHero(container, { theme: 'light', onState: (isRecipe) => states.push(isRecipe) });
  t.after(() => {
    api.dispose();
    dom.restore();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  let clock = performance.now();
  const run = (n) => {
    for (let i = 0; i < n; i++) {
      const next = frames.shift();
      assert.ok(next, 'the render loop is running');
      clock += FRAME_MS;
      next(clock);
    }
  };
  return { api, states, run, view: dom.observers.at(-1), resize: () => resizers[0](), paused: () => frames.length === 0 };
}

/** How far the drawn mark is from the video (0) to the recipe (1): the mean size of the recipe-only tiles. */
function drawnShape() {
  const only = tiles.map((tile, i) => [tile, i]).filter(([tile]) => tile.as === 0);
  return only.reduce((sum, [, i]) => sum + three.last.mesh.drawn[i].scale, 0) / only.length;
}

/** Each tile's lift towards the viewer, read from its drawn position. Valid once the morph is at rest. */
const lifts = () => tiles.map((tile, i) => three.last.mesh.drawn[i].position.z - tile.z0);

/** Sends a pointer move to the screen position of the group-local point (x, y, 0), as the camera sees it now. */
function pointAt(x, y) {
  const { group, camera } = three.last;
  const w = three.eulerXYZ(group.rotation);
  const world = { x: w[0][0] * x + w[0][1] * y, y: w[1][0] * x + w[1][1] * y, z: w[2][0] * x + w[2][1] * y };
  const tan = Math.tan((camera.fov * Math.PI) / 360);
  const depth = camera.position.z - world.z;
  const ndcX = world.x / depth / (tan * camera.aspect);
  const ndcY = world.y / depth / tan;
  const r = three.last.renderer.domElement.getBoundingClientRect();
  globalThis.dispatchEvent({
    type: 'pointermove',
    clientX: r.left + ((ndcX + 1) / 2) * r.width,
    clientY: r.top + ((1 - ndcY) / 2) * r.height,
  });
}

// ---------- the switch and the drawn shape ----------

test('morphTarget: the scroll morph until the visitor uses the switch, then their choice', () => {
  assert.equal(morphTarget(0, 0, false), 0);
  assert.equal(morphTarget(1, 0, false), 1, 'the demo shows the recipe at the top of the page');
  assert.equal(morphTarget(0, 0.5, false), smoothstep(0.5), 'the scroll turns the video into the recipe');
  assert.equal(morphTarget(0, 1, false), 1);
  assert.equal(morphTarget(0, 0.5, true), 0, 'the visitor chose the video: the scroll does not override it');
  assert.equal(morphTarget(0, 1, true), 0);
  assert.equal(morphTarget(1, 0, true), 1);
});

test('choosing the video while the page is part-scrolled draws the video, as the switch says', async (t) => {
  const { api, states, run } = await mount(t);
  assert.equal(api.toggle(), true);
  api.setProgress(0.5);
  run(80);
  assert.ok(drawnShape() > 0.99, 'the recipe the visitor chose');
  assert.equal(api.toggle(), false);
  assert.deepEqual(states, [true, false]);
  run(80);
  assert.ok(drawnShape() < 0.01, `the drawn mark is the video, not half-way (${drawnShape().toFixed(3)})`);
});

test('the switch follows a recipe the scroll made, and its first press shows the video', async (t) => {
  const { api, states, run } = await mount(t);
  api.setProgress(0.3);
  assert.deepEqual(states, [], 'still nearer the video');
  api.setProgress(1);
  assert.deepEqual(states, [true], 'the switch now offers the video');
  run(80);
  assert.ok(drawnShape() > 0.99);
  assert.equal(api.toggle(), false, 'the press changes what the visitor sees');
  assert.deepEqual(states, [true, false]);
  run(80);
  assert.ok(drawnShape() < 0.01);
  assert.equal(api.toggle(), true);
  run(80);
  assert.ok(drawnShape() > 0.99);
  assert.deepEqual(states, [true, false, true]);
});

test('the one-time demo still shows the recipe and goes back to the video', async (t) => {
  const { states, run } = await mount(t);
  run(40); // 2 s
  assert.deepEqual(states, []);
  run(20); // 3 s: the demo has started
  assert.deepEqual(states, [true]);
  run(90); // 7.5 s: and ended
  assert.deepEqual(states, [true, false]);
  run(200);
  assert.deepEqual(states, [true, false], 'it runs once');
  assert.ok(drawnShape() < 0.01);
});

// ---------- hover ----------

test('hover lifts the tile under the pointer while the mark is turned by the scroll', async (t) => {
  const { api, run } = await mount(t);
  api.toggle(); // the recipe, so every tile is at rest on a grid cell
  api.setProgress(0.5); // the scroll turn is largest half-way
  run(80);
  assert.ok(three.last.group.rotation.y > 0.4, `the mark is turned (${three.last.group.rotation.y.toFixed(2)} rad)`);

  // A tile near the right edge, where the turn moves it furthest out of the world's z = 0 plane.
  const target = tiles.reduce((best, tile) => (tile.bx - Math.abs(tile.by) / 8 > best.bx - Math.abs(best.by) / 8 ? tile : best));
  pointAt(target.bx, target.by);
  run(20);
  const lift = lifts();
  const top = lift.indexOf(Math.max(...lift));
  assert.ok(lift[top] > 1, 'the hover lifts tiles');
  assert.deepEqual([tiles[top].bx, tiles[top].by], [target.bx, target.by], 'the tile under the pointer lifts most');
});

test('when the loop pauses, the pointer is let go, so the mark comes back untilted and flat', async (t) => {
  const { api, run, view, paused } = await mount(t);
  api.toggle();
  run(80);
  pointAt(0, 0);
  run(20);
  assert.ok(Math.max(...lifts()) > 1, 'the hover lifts tiles');

  view.callback([{ isIntersecting: false }]); // scrolled out of view
  assert.ok(paused(), 'the loop stops');
  view.callback([{ isIntersecting: true }]); // back, without a pointer move
  run(40);
  assert.ok(Math.max(...lifts()) < 0.05, `no tile stays lifted (${Math.max(...lifts()).toFixed(2)})`);
  const tilt = three.last.group.rotation.x;
  assert.ok(Math.abs(tilt - -0.08) < 0.03, `the tilt returns to rest (${tilt.toFixed(3)})`);
});

// ---------- pixel ratio ----------

test('pixelRatio caps the device pixel ratio at 1.5 on touch and narrow screens, 1.75 elsewhere', () => {
  assert.equal(pixelRatio(3, false, 1280), 1.75);
  assert.equal(pixelRatio(3, true, 1280), 1.5);
  assert.equal(pixelRatio(3, false, 767), 1.5);
  assert.equal(pixelRatio(3, false, 768), 1.75);
  assert.equal(pixelRatio(1, false, 1280), 1);
  assert.equal(pixelRatio(undefined, false, 1280), 1);
});

test('a resize sets the pixel ratio again when the cap or the screen changed', async (t) => {
  const { resize } = await mount(t, { dpr: 2, width: 700 });
  const { ratios } = three.last.renderer;
  assert.deepEqual(ratios, [1.5]);
  globalThis.innerWidth = 1280; // the window widened past 768
  resize();
  assert.deepEqual(ratios, [1.5, 1.75]);
  resize();
  assert.deepEqual(ratios, [1.5, 1.75], 'unchanged: not set again');
  globalThis.devicePixelRatio = 1; // moved to a less dense screen
  resize();
  assert.deepEqual(ratios, [1.5, 1.75, 1]);
});
