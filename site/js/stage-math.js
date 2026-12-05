// Scroll maths for the hero's 3D stage. Pure functions, shared by hero-boot.js, hero.js and the tests.

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const smoothstep = (t) => { const x = clamp01(t); return x * x * (3 - 2 * x); };

/**
 * The one place where document coordinates become viewport coordinates: a box measured in the document
 * ({ cx, cy, w, h }) as it sits on screen at a scroll position. The page never scrolls sideways (the site
 * check fails on it), so only the vertical axis moves.
 */
export const toViewport = (box, scrollY) => ({ ...box, cy: box.cy - scrollY });

/** Scroll distance of the desktop travel: at this scroll the landing slot is where the hero slot was at 0. */
export const travelEnd = (home, land) => Math.max(1, land.cy - home.cy);

/**
 * The scroll range of the slide, from the scroll position it starts at (`from`) to the one where the stage
 * has landed. It is always travelEnd long, so a slide that starts late (travel turned on while scrolled) keeps
 * the pace of one from the top instead of turning into a jump; it then catches the landing slot a little
 * after the slot has passed its resting height. From the top of the page that is 0 to travelEnd.
 */
export function slideRange(home, land, from = 0) {
  const end = travelEnd(home, land);
  const start = Math.min(Math.max(0, from), end);
  return { start, stop: start + end };
}

/** Whether any of the hero slot is still on screen at a scroll position (its bottom edge below the top). */
export const heroOnScreen = (home, scrollY) => toViewport(home, scrollY).cy + home.h / 2 > 0;

/**
 * The scroll position the slide starts from (`from` for stagePose), kept by the caller between frames.
 *
 * At the top of the page the stage leaves its slot right away (0). When travel turns on while the page is
 * scrolled (a resize across the breakpoint, a wide reload) and the hero slot is still on screen, the stage
 * starts from the slot as it is on screen at that moment, so it does not jump; `from` is that scroll position.
 * Once the hero has left the viewport there is nothing on screen to jump from, so the stage takes the path
 * from the top (0): it is on screen and lands on the landing slot at travelEnd. The same goes once the landing
 * slot has been reached. Scrolling back above `from` lowers it, and once the visitor has been at the top or
 * past the landing it is 0 again, where both paths agree.
 */
export function travelFrom(prev, scrollY, home, land) {
  if (!land || scrollY <= 0) return 0;
  if (prev == null) return scrollY < travelEnd(home, land) && heroOnScreen(home, scrollY) ? scrollY : 0;
  if (scrollY >= slideRange(home, land, prev).stop) return 0;
  return Math.min(prev, scrollY);
}

/**
 * Where the stage is for a scroll position.
 *
 * `home` and `land` are boxes in document coordinates ({ cx, cy, w, h }, centre and size): the slot in the
 * hero where the mark rests, and the empty slot beside the "How it works" steps where it lands. They become
 * viewport coordinates through toViewport() and nowhere else.
 *
 * With `travel` (desktop): the stage is fixed. Up to `from` (see travelFrom; 0 by default) it sits on its
 * slot as the slot is on screen. Over slideRange() it slides to the landing slot as that is on screen at the
 * end of the travel (or later), and shrinks to fit it; from the top of the page that keeps the stage at one
 * viewport height. After that it scrolls away with the landing slot, and it is `parked` once it has left the
 * top of the viewport.
 *
 * Without `travel` (phones, tablets): the stage stays in its slot and scrolls with the page; only `t` is
 * used, to turn the video shape into the recipe shape while the slot scrolls out.
 *
 * Returns the stage centre in viewport coordinates, its scale, the progress t and the parked flag.
 */
export function stagePose({ scrollY, home, land, travel, from = 0 }) {
  if (!travel || !land) {
    const span = Math.max(1, home.cy + home.h / 2);
    const slot = toViewport(home, scrollY);
    return { cx: slot.cx, cy: slot.cy, scale: 1, t: clamp01(scrollY / span), parked: false };
  }
  const end = travelEnd(home, land);
  const t = clamp01(scrollY / end);
  const { start, stop } = slideRange(home, land, from);
  const leave = toViewport(home, Math.min(scrollY, start)); // the hero slot on screen, until the stage leaves it
  const reach = toViewport(land, Math.max(scrollY, end)); // the landing slot on screen, once it is at its resting height
  const e = easeInOut(clamp01((scrollY - start) / (stop - start)));
  const scale = lerp(1, Math.min(1, land.w / home.w, land.h / home.h), e);
  const cx = lerp(leave.cx, reach.cx, e);
  const cy = lerp(leave.cy, reach.cy, e);
  const parked = cy + (home.h * scale) / 2 < -24;
  return { cx, cy, scale, t, parked };
}
