// Decides whether the hero gets its live 3D mark, and moves it with the scroll.
//
// Poster first: the hero always contains an inline SVG poster. The live mark replaces it only when motion is
// allowed, the visitor has not asked to save data, WebGL 2 works and three.js loads. three.js is requested
// lazily: after the page has loaded, and only once the hero is on screen. Under prefers-reduced-motion
// there is no canvas and no request at all.
//
// Desktop (TRAVEL_FROM px and up): the stage is a fixed layer behind the section content. It slides from the
// hero to the empty slot beside the "How it works" steps while the video shape turns into the recipe shape,
// then scrolls away with that slot. The fixed layer takes no pointer events (css/site.css), so it cannot
// intercept a click. Phones and tablets: the stage sits inside the hero and scrolls with it (no travel).
//
// Every change of mode (resize across the breakpoint, a layout shift) measures, places and positions the
// stage in the same task, so there is never a frame where the stage is fixed but not yet positioned.

import { stagePose, travelFrom } from './stage-math.js';

/** The desktop breakpoint of the layout contract (css/site.css). */
export const TRAVEL_FROM = 1280;

export function initHero() {
  const wrap = document.getElementById('hero-slot');
  const area = document.getElementById('hero-stage');
  if (!wrap || !area) return;
  const landing = document.getElementById('how-slot');
  const toggle = document.getElementById('hero-toggle');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia(`(min-width: ${TRAVEL_FROM}px)`);

  let api = null;
  let stage = null;
  let booting = false;
  let again = false; // boot was asked for while one was running (reduced motion off again): one more try at the end
  let wanted = false; // the hero has been on screen after load: the live mark may be requested
  let travel = false;
  let home = null;
  let land = null;
  let from = null; // scroll position the travel starts from (stage-math.js, travelFrom); null while not travelling
  let frame = 0;

  const theme = () => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const saveData = () => Boolean(navigator.connection && navigator.connection.saveData);

  function docBox(el) {
    const r = el.getBoundingClientRect();
    return {
      cx: r.left + window.scrollX + r.width / 2,
      cy: r.top + window.scrollY + r.height / 2,
      w: r.width,
      h: r.height,
    };
  }

  function measure() {
    home = docBox(area);
    land = desktop.matches && landing && landing.offsetParent !== null ? docBox(landing) : null;
  }

  // Fixed layer on desktop, inside the hero slot otherwise. The canvas follows its container's size.
  function place() {
    if (!stage) return;
    const next = Boolean(land) && home.w > 0 && home.h > 0;
    if (next) {
      if (stage.parentNode !== document.body) document.body.appendChild(stage);
      stage.className = 'stage stage--fixed';
      stage.style.width = `${home.w}px`;
      stage.style.height = `${home.h}px`;
    } else {
      if (stage.parentNode !== area) area.appendChild(stage);
      stage.className = 'stage stage--inflow';
      stage.removeAttribute('style');
    }
    if (next !== travel) from = null; // a change of mode: travelFrom picks the start again
    travel = next;
  }

  function update() {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (!stage || !home) return;
    // home and land are document boxes; stagePose turns them into viewport coordinates (toViewport).
    if (travel) from = travelFrom(from, window.scrollY, home, land);
    const pose = stagePose({ scrollY: window.scrollY, home, land, travel, from: from ?? 0 });
    if (travel) {
      const x = pose.cx - home.w / 2;
      const y = pose.cy - home.h / 2;
      stage.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${pose.scale.toFixed(4)})`;
      stage.classList.toggle('is-parked', pose.parked);
    }
    api?.setProgress(pose.t);
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  // Synchronous on purpose: see the note about mode changes at the top of this file.
  const relayout = () => { if (!stage) return; measure(); place(); update(); };

  function setToggle(isRecipe) {
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(isRecipe));
    toggle.textContent = isRecipe ? 'Show it as a video' : 'Show it as a recipe';
  }

  function teardown() {
    const old = api;
    api = null;
    old?.dispose();
    stage?.remove();
    stage = null;
    travel = false;
    from = null;
    wrap.classList.remove('is-live');
    if (toggle) toggle.hidden = true;
  }

  async function boot() {
    if (booting) again = true; // asked for again during a boot: see `finally`
    if (api || booting || !wanted || reduce.matches || saveData()) return;
    booting = true;
    try {
      const mod = await import('./hero.js');
      // Reduced motion may have been switched on while three.js downloaded.
      if (reduce.matches || !mod.webgl2Available()) return;
      stage = document.createElement('div');
      stage.setAttribute('aria-hidden', 'true');
      measure();
      place();
      update();
      const mounted = await mod.mountHero(stage, { theme: theme(), onState: setToggle, onLost: teardown });
      if (reduce.matches || !stage) { mounted.dispose(); teardown(); return; }
      api = mounted;
      // The page theme may have changed while three.js loaded, when there was no api to tell.
      api.setTheme(theme());
      await mounted.ready;
      // Torn down while it got ready (reduced motion switched on, or the WebGL context lost): keep the poster.
      if (api !== mounted || reduce.matches || !stage) return;
      wrap.classList.add('is-live');
      if (toggle) { setToggle(false); toggle.hidden = false; }
      // The start was fixed while the poster showed; the visitor may have scrolled since three.js began loading.
      from = null;
      relayout();
    } catch {
      // three.js did not load, or the renderer could not start: keep the poster.
      teardown();
    } finally {
      booting = false;
      // Reduced motion on and off during this boot: its teardown ended it, so start once more. Only a request
      // made during the boot sets `again`, so a renderer that cannot start is never retried in a loop.
      if (again) { again = false; boot(); }
    }
  }

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', relayout);
  window.addEventListener('load', relayout);
  desktop.addEventListener('change', relayout);
  reduce.addEventListener('change', () => (reduce.matches ? teardown() : boot()));
  document.addEventListener('rb:theme', () => api?.setTheme(theme()));
  toggle?.addEventListener('click', () => api?.toggle());
  if ('ResizeObserver' in window) {
    const watch = new ResizeObserver(relayout);
    watch.observe(document.body);
    watch.observe(area);
  }

  // Lazy: wait for the page to finish loading, then for the hero to be on screen (a visitor who lands on a
  // link to a lower section never downloads three.js unless they scroll up to the hero).
  function arm() {
    if (!('IntersectionObserver' in window)) return; // very old browser: the poster stays
    const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 200));
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      wanted = true;
      idle(boot);
    });
    seen.observe(wrap);
  }
  if (document.readyState === 'complete') arm();
  else window.addEventListener('load', arm, { once: true });
}
