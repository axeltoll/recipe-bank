// Issue #23: the hero's fixed 3D stage must be placed in viewport coordinates. The slots are measured in
// document coordinates (site/js/hero-boot.js), so a travel that turns on while the page is scrolled used to
// put the stage off its slot by exactly scrollY. Pure maths, no browser: site/js/stage-math.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as math from '../site/js/stage-math.js';

const { stagePose, travelEnd, travelFrom } = math;

// #23: home and land are document boxes. The stage is a fixed layer, so its position is a viewport position.
// Travel that turns on while the page is scrolled (a resize across 1280, a wide reload) must start from the
// slot as it is on screen, not from the slot's document Y.
test('desktop: travel that turns on while scrolled starts from the slot on screen, not its document Y', () => {
  const home = { cx: 900, cy: 400, w: 400, h: 600 };
  const land = { cx: 300, cy: 1400, w: 300, h: 480 };
  const scrollY = 300;
  // The travel turned on at this scroll, so the slide starts here.
  const pose = math.stagePose({ scrollY, home, land, travel: true, from: scrollY });
  // Before the fix the stage sat at home.cy (400), the slot's document Y: wrong by exactly scrollY.
  assert.deepEqual([pose.cx, pose.cy, pose.scale], [900, 100, 1]);
  assert.equal(math.travelFrom(null, scrollY, home, land), scrollY);
  assert.deepEqual(math.toViewport(home, scrollY), { ...home, cy: 100 });
});

test('desktop: the stage pose is continuous at the 1280 breakpoint, at the start and at the end of the travel', () => {
  const home = { cx: 880, cy: 420, w: 420, h: 560 };
  const land = { cx: 320, cy: 1780, w: 360, h: 460 };
  const end = travelEnd(home, land);
  const close = (a, b, step, label) => {
    for (const key of ['cx', 'cy']) assert.ok(Math.abs(a[key] - b[key]) <= step, `${label}: ${key} moved ${a[key] - b[key]} px in a ${step} px scroll`);
    assert.ok(Math.abs(a.scale - b.scale) <= 0.01, `${label}: scale`);
  };
  for (const s0 of [0, 1, 150, 600, end - 200, end - 1, end, end + 300]) {
    // The breakpoint: the in-flow stage (below 1280) and the fixed stage (1280 and up) agree where travel turns on.
    const inflow = stagePose({ scrollY: s0, home, land: null, travel: false });
    const from = travelFrom(null, s0, home, land);
    const fixed = stagePose({ scrollY: s0, home, land, travel: true, from });
    // Before the fix the fixed stage sat at home.cy whatever the scroll: off by exactly s0.
    if (s0 < end) assert.deepEqual([fixed.cx, fixed.cy, fixed.scale], [inflow.cx, inflow.cy, 1], `breakpoint at scroll ${s0}`);
    else assert.deepEqual([fixed.cx, fixed.cy], [land.cx, land.cy - s0], `landed at scroll ${s0}`);

    // Then scroll down past the end and back to the top, one pixel at a time: no step bigger than a few px.
    let f = from;
    let prev = fixed;
    const path = [...Array(Math.ceil(end + 400 - s0)).keys()].map((i) => s0 + i + 1)
      .concat([...Array(Math.ceil(end + 400)).keys()].map((i) => end + 400 - i - 1));
    for (const s of path) {
      f = travelFrom(f, s, home, land);
      const pose = stagePose({ scrollY: s, home, land, travel: true, from: f });
      close(pose, prev, 4, `from ${s0}, scroll ${s}`);
      prev = pose;
    }
    // Back at the top the stage is in its slot and the full travel is restored.
    assert.equal(f, 0);
    assert.deepEqual([prev.cx, prev.cy, prev.scale], [home.cx, home.cy, 1]);
  }
});
