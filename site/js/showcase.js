// The interactive showcase: filters the sample recipes like the dashboard does and opens one as a recipe page.
// Every string from the data goes through esc() in showcase-core.js.

import recipes from '../data/showcase.js';
import {
  CHIP_LIMIT, activeAfterFilter, emptyMessage, filterRecipes, keyCounts, plural, renderCard, renderChips, renderDetail,
  renderEmptyDetail, shoppingList,
} from './showcase-core.js';

export function initShowcase() {
  const root = document.getElementById('demo');
  if (!root || !recipes.length) return;
  const el = (id) => document.getElementById(id);
  const side = el('demo-side');
  const search = el('demo-search');
  const chips = el('demo-chips');
  const count = el('demo-count');
  const list = el('demo-list');
  const detail = el('demo-detail');
  if (!side || !search || !chips || !count || !list || !detail) return;

  const counts = keyCounts(recipes);
  const state = { q: '', keys: new Set(), mode: 'all', showAll: false, activeId: recipes[0].id };
  const filter = () => ({ q: state.q, keys: state.keys, mode: state.mode });
  // null while nothing matches the filter: the recipe pane then shows an empty state.
  const active = () => recipes.find((r) => r.id === state.activeId) ?? null;

  function drawChips() {
    chips.innerHTML = renderChips(counts, state.keys, { showAll: state.showAll, limit: CHIP_LIMIT });
  }

  function drawDetail() {
    const r = active();
    detail.innerHTML = r ? renderDetail(r) : renderEmptyDetail();
  }

  function drawList() {
    const found = filterRecipes(recipes, filter());
    const filtering = state.keys.size > 0 || state.q.trim() !== '';
    count.textContent = filtering
      ? `${found.length} of ${recipes.length} match`
      : `${plural(recipes.length, 'recipe')} from the repository`;
    // Keep an open recipe that still matches; otherwise open the first match, or none when nothing matches.
    const next = activeAfterFilter(found, state.activeId);
    if (next !== state.activeId) {
      state.activeId = next;
      drawDetail();
    }
    list.innerHTML = found.length
      ? found.map((r) => renderCard(r, { selected: state.keys, active: r.id === state.activeId })).join('')
      : `<p class="demo-empty">${emptyMessage(filter())}</p>`;
  }

  search.addEventListener('input', () => { state.q = search.value; drawList(); });

  root.addEventListener('click', async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const chip = target.closest('[data-key]');
    if (chip) {
      const k = chip.dataset.key;
      if (state.keys.has(k)) state.keys.delete(k); else state.keys.add(k);
      // Redraw the row: an overflow chip shown only because it was selected leaves it once deselected. The
      // pressed button is replaced, so focus moves to its new copy, or to Show all when it left the row.
      const hadFocus = document.activeElement === chip;
      drawChips();
      if (hadFocus) {
        const again = [...chips.querySelectorAll('[data-key]')].find((b) => b.dataset.key === k);
        (again ?? el('demo-more') ?? search).focus();
      }
      return drawList();
    }
    if (target.closest('[data-more]')) {
      state.showAll = !state.showAll;
      drawChips();
      return el('demo-more')?.focus();
    }
    const mode = target.closest('[data-mode]');
    if (mode) {
      state.mode = mode.dataset.mode === 'any' ? 'any' : 'all';
      root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b === mode)));
      return drawList();
    }
    if (target.closest('#demo-clear')) {
      state.q = '';
      state.keys.clear();
      search.value = '';
      drawChips();
      return drawList();
    }
    const card = target.closest('[data-recipe]');
    if (card) {
      // The recipe already open is not redrawn: that would clear the ingredients the visitor ticked.
      if (card.dataset.recipe !== state.activeId) {
        state.activeId = card.dataset.recipe;
        list.querySelectorAll('[data-recipe]').forEach((b) => b.setAttribute('aria-pressed', String(b === card)));
        drawDetail();
      }
      // Below the desktop breakpoint (1280 px) the recipe sits under the list, so bring it into view.
      if (!matchMedia('(min-width: 1280px)').matches) {
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        detail.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      }
      return;
    }
    if (target.closest('[data-copy-list]')) {
      const open = active();
      if (!open) return;
      const text = shoppingList(open);
      let message;
      try {
        await navigator.clipboard.writeText(text);
        message = 'Shopping list copied.';
      } catch {
        // Clipboard access can be blocked (insecure origin, permissions). Show the list instead.
        message = `Copying is blocked here. The list: ${text.replace(/\n+/g, ' ; ')}`;
      }
      // Another recipe may have opened while the clipboard answered: this word is about a list no longer shown.
      if (state.activeId !== open.id) return;
      const status = detail.querySelector('[data-copy-status]');
      if (status) status.textContent = message;
    }
  });

  drawChips();
  drawDetail();
  drawList();
  el('demo-fallback')?.setAttribute('hidden', '');
  side.hidden = false;
  detail.hidden = false;
}
