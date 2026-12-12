// The "Today" card at the top of Home: the meal planned for today and one button, "Start cooking".
//
//   import { mount } from '/features/today.mjs';
//   const card = mount(document.querySelector('#today'), { recipes, onStart: (id) => … });
//
// The meal is picked by lib/today.mjs from the stored week plan (readPlan in week-plan.mjs). The card follows
// 'rb:plan-change' (this tab) and the 'storage' event (another tab). With no meal for today and none for any
// day, the element stays empty. Escapes every title.
import { DAY_LABELS } from '../../lib/plan.mjs';
import { dayOf, hasSteps, pickToday } from '../../lib/today.mjs';
import { readPlan, PLAN_KEY, PLAN_EVENT } from './week-plan.mjs';
import { esc, ensureStylesheet } from './shared.mjs';

/** The card as HTML for a pick (lib/today.mjs pickToday), or '' for none. Pure: used by mount() and the tests. */
export function renderToday(pick, { href = (r) => `#/r/${encodeURIComponent(r.id)}` } = {}) {
  if (!pick) return '';
  const { recipe, day, fromAnyDay, more } = pick;
  const kicker = fromAnyDay ? 'Today · from this week’s plan' : `Today · ${DAY_LABELS[day]}`;
  return `<section class="rbf rbf-today" aria-label="Today">
    <p class="rbf-today-kicker">${esc(kicker)}</p>
    <h2 class="rbf-today-title"><a href="${esc(href(recipe))}">${esc(recipe.title)}</a></h2>
    ${more ? `<p class="rbf-today-more">and ${esc(more)} more${fromAnyDay ? ' for this week' : ' today'} · <a href="#/plan">See the plan</a></p>` : ''}
    ${hasSteps(recipe)
      ? `<button type="button" class="rbf-btn rbf-btn-primary" data-start="${esc(recipe.id)}">Start cooking</button>`
      : `<a class="rbf-btn rbf-btn-primary" href="${esc(href(recipe))}">Open the recipe</a>`}
  </section>`;
}

/**
 * Mount the card into `el`.
 * options: recipes (required), onStart(id) (called by Start cooking), now() (default: the clock; tests),
 *          storage, storageKey, css (default true).
 * Returns { update, destroy }. update({ recipes }) redraws, with the plan read again from storage.
 */
export function mount(el, options = {}) {
  const opts = { storageKey: PLAN_KEY, css: true, now: () => new Date(), ...options };
  if (opts.css) ensureStylesheet(new URL('./today.css', import.meta.url).href);
  let recipes = opts.recipes ?? [];
  const doc = el.ownerDocument ?? globalThis.document;
  const win = globalThis.window;

  const render = (plan) => {
    const html = renderToday(pickToday(plan ?? readPlan({ key: opts.storageKey, storage: opts.storage }), recipes, dayOf(opts.now())));
    if (html) el.innerHTML = html;
    else el.replaceChildren(); // an empty mount point is hidden by the dashboard
  };
  const onClick = (e) => {
    const button = e.target.closest?.('[data-start]');
    if (button) opts.onStart?.(button.dataset.start);
  };
  const onPlan = (e) => render(e?.detail?.plan);
  const onStorage = (e) => { if (e?.key == null || e.key === opts.storageKey) render(); };

  el.addEventListener('click', onClick);
  doc?.addEventListener?.(PLAN_EVENT, onPlan);
  win?.addEventListener?.('storage', onStorage);
  render();
  return {
    update(next = {}) {
      if (next.recipes) recipes = next.recipes;
      render();
    },
    destroy() {
      el.removeEventListener('click', onClick);
      doc?.removeEventListener?.(PLAN_EVENT, onPlan);
      win?.removeEventListener?.('storage', onStorage);
      el.replaceChildren();
    },
  };
}
