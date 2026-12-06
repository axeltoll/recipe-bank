// The theme button: same as the device, light, dark, in that order. "Same as the device" stores nothing and
// follows prefers-color-scheme; the other two are remembered (rb:theme), and index.html applies a remembered
// one before first paint. The browser bar (theme-color) follows the choice as well.
import { $, $$, store, icon, toast } from './core.js';

const ORDER = ['system', 'light', 'dark'];
const NAME = { system: 'same as your device', light: 'light', dark: 'dark' };
const ICON = { system: 'auto', light: 'sun', dark: 'moon' };

// index.html has one theme-color meta per prefers-color-scheme, each with that scheme's --bg, for first paint. A
// chosen theme gives every meta that theme's colour; "same as the device" puts each meta's own colour back.
function paintBar(now) {
  const metas = $$('meta[name="theme-color"]');
  for (const m of metas) if (m.getAttribute('data-device') === null) m.setAttribute('data-device', m.getAttribute('content'));
  const chosen = now === 'system' ? null : metas.find((m) => (m.getAttribute('media') ?? '').includes(now));
  for (const m of metas) m.setAttribute('content', (chosen ?? m).getAttribute('data-device'));
}

export function setupTheme() {
  const btn = $('#theme-toggle');
  if (!btn) return;
  const root = document.documentElement;
  const choice = () => (root.dataset.theme === 'light' || root.dataset.theme === 'dark' ? root.dataset.theme : 'system');
  const after = (name) => ORDER[(ORDER.indexOf(name) + 1) % ORDER.length];
  // The icon shows the current choice; the label says it in words and names what a press does.
  const paint = () => {
    const now = choice();
    paintBar(now);
    btn.innerHTML = icon(ICON[now]);
    btn.setAttribute('aria-label', `Theme: ${NAME[now]}. Switch to ${NAME[after(now)]}`);
  };
  btn.addEventListener('click', () => {
    const next = after(choice());
    if (next === 'system') {
      delete root.dataset.theme;
      store.remove('rb:theme');
    } else {
      root.dataset.theme = next;
      store.set('rb:theme', next);
    }
    paint();
    toast(`Theme: ${NAME[next]}`);
  });
  paint();
}
