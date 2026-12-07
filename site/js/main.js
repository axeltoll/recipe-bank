// Page behaviour for every page of the site: theme, the docs menu, scroll reveals, the reading progress
// line, the sticky action on phones and tablets, copy and print buttons. The parts only some pages have
// (the showcase and the hero on the home page, the feature groups and status notes) are imported on demand,
// so a docs page does not download them. Each part runs on its own, so one failure cannot take the others
// down. Without this module every page is still complete: all content is in the HTML, the header navigation
// needs no script, and nothing is hidden until `js-ready` is set below.

const root = document.documentElement;
const THEME_KEY = 'rb-site-theme';
/** --bg of css/site.css per theme, for the browser chrome. */
const THEME_COLOR = { light: '#faf6f0', dark: '#14110e' };
/** The desktop breakpoint of the layout contract (css/site.css). */
const DESKTOP = '(min-width: 1280px)';

function initTheme() {
  const button = document.getElementById('theme-toggle');
  const meta = document.querySelector('meta[name="theme-color"]');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const current = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const stored = () => {
    try { return localStorage.getItem(THEME_KEY); } catch { return null; }
  };

  function apply(theme) {
    root.setAttribute('data-theme', theme);
    if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
    if (button) button.setAttribute('aria-label', theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme');
    document.dispatchEvent(new CustomEvent('rb:theme', { detail: theme }));
  }

  apply(current());
  button?.addEventListener('click', () => {
    const next = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch { /* storage unavailable */ }
    apply(next);
  });
  // Follow the system only while the visitor has not chosen.
  system.addEventListener('change', () => { if (!stored()) apply(system.matches ? 'dark' : 'light'); });
}

// Docs pages: below the desktop breakpoint the docs list is a menu behind a button. The button is hidden in
// the HTML and shown here, together with the class that folds the list, so without this module (no
// JavaScript, or main.js slow, blocked or broken) the list is simply visible.
function initDocsMenu() {
  const button = document.getElementById('docs-menu-toggle');
  const nav = document.getElementById('docs-nav');
  if (!button || !nav) return;
  const set = (open) => {
    nav.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
  };
  button.hidden = false;
  nav.classList.add('is-collapsible');
  button.addEventListener('click', () => set(button.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') { set(false); button.focus(); }
  });
  matchMedia(DESKTOP).addEventListener('change', () => set(false));
}

function initReveal() {
  const items = [...document.querySelectorAll('.reveal')];
  if (!items.length || !('IntersectionObserver' in window)) return;
  // Mark what is already on screen first, so nothing visible blinks when js-ready turns the effect on.
  for (const item of items) {
    if (item.getBoundingClientRect().top < window.innerHeight) item.classList.add('is-in');
  }
  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) { entry.target.classList.add('is-in'); watch.unobserve(entry.target); }
    }
  }, { rootMargin: '0px 0px -8% 0px' });
  for (const item of items) if (!item.classList.contains('is-in')) watch.observe(item);
  root.classList.add('js-ready');
}

function initProgress() {
  const bar = document.getElementById('scroll-progress');
  if (!bar) return;
  let frame = 0;
  const draw = () => {
    frame = 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    // Clamped both ways: overscroll (Safari's bounce) gives a negative scrollY at the top.
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)).toFixed(4) : 0})`;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  // The page also grows without a scroll or resize (images, fonts, the sticky bar's padding): redraw then too.
  // The border box, because the sticky bar's room is padding on the body, which the content box does not see.
  if ('ResizeObserver' in window) new ResizeObserver(schedule).observe(document.body, { box: 'border-box' });
  draw();
}

// The bar shows once the hero has left the screen and hides while a section that carries the same action
// (or the footer) is on screen, so it never sits on top of its own target.
function initSticky() {
  const bar = document.getElementById('sticky-cta');
  const hero = document.getElementById('hero');
  if (!bar || !hero || !('IntersectionObserver' in window)) return;
  const quiet = [...document.querySelectorAll('[data-sticky-quiet]')];
  const onScreen = new Set();
  let heroVisible = true;
  const sync = () => {
    const on = !heroVisible && onScreen.size === 0;
    bar.classList.toggle('is-on', on);
    bar.toggleAttribute('inert', !on);
  };
  // One batch can hold several entries for the hero, oldest first: the last one is where it is now.
  new IntersectionObserver((entries) => { heroVisible = entries[entries.length - 1].isIntersecting; sync(); }).observe(hero);
  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) onScreen.add(entry.target); else onScreen.delete(entry.target);
    }
    sync();
  });
  quiet.forEach((section) => watch.observe(section));
  document.body.classList.add('has-sticky');
  sync();
}

function initCopy() {
  for (const button of document.querySelectorAll('[data-copy-from]')) {
    const source = document.getElementById(button.dataset.copyFrom);
    const status = button.parentElement?.querySelector('[data-copy-status]');
    if (!source) continue;
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(source.textContent.trim());
        if (status) status.textContent = 'Copied.';
      } catch {
        // Clipboard access blocked: select the text so the visitor can copy it by hand.
        const range = document.createRange();
        range.selectNodeContents(source);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        if (status) status.textContent = 'Selected. Copy it with your keyboard.';
      }
    });
  }
}

function initPrint() {
  for (const button of document.querySelectorAll('[data-print]')) {
    button.hidden = false;
    button.addEventListener('click', () => window.print());
  }
}

// Parts that only some pages have. A failed download leaves the static HTML as it is.
function initLazy() {
  const load = (present, path, name) => {
    if (!present) return;
    import(path).then((mod) => mod[name]()).catch((err) => console.error(`Recipe Bank site: ${name} failed`, err));
  };
  load(document.querySelector('[data-features], [data-feature-status]'), './features.js', 'initFeatures');
  load(document.getElementById('demo'), './showcase.js', 'initShowcase');
  load(document.getElementById('hero-slot'), './hero-boot.js', 'initHero');
}

for (const init of [initTheme, initDocsMenu, initReveal, initProgress, initSticky, initCopy, initPrint, initLazy]) {
  try {
    init();
  } catch (err) {
    console.error(`Recipe Bank site: ${init.name} failed`, err);
  }
}
