// Week plan: pick recipes for the days of the week. Self-contained; see INTEGRATION.md.
//
//   import { mount } from '/features/week-plan.mjs';
//   const plan = mount(document.querySelector('#week'), { recipes });
//
// With the `undoToast` option, Remove and Clear week can be undone, also after the plan has left the page.
// Persists to localStorage ('rb:week-plan') and fires 'rb:plan-change' { plan, source } with the plan that was stored.

import {
  DAYS, DAY_LABELS, ANY_DAY_LABEL, emptyPlan, normalizePlan, addToPlan, removeFromPlan, moveInPlan, planByDay,
  undoPlanChange,
} from '../../lib/plan.mjs';
import { esc, makeStore, ensureStylesheet, emit, renderNotice, renderDamaged, startAgain, sayStatus } from './shared.mjs';

export const PLAN_KEY = 'rb:week-plan';
export const PLAN_EVENT = 'rb:plan-change';
export const UNSAVED_NOTICE = 'Storage unavailable or unreadable. The week plan was not changed.';

/** The stored plan (never throws). Pass `recipes` to drop recipes that are no longer in the bank. */
export function readPlan({ key = PLAN_KEY, storage, recipes } = {}) {
  const raw = makeStore(storage).get(key, null);
  return normalizePlan(raw, recipes ? recipes.map((r) => r.id) : null);
}

/** Store the plan; returns false when storage is unavailable, or holds a plan that cannot be read (it is kept). */
export function writePlan(plan, { key = PLAN_KEY, storage } = {}) {
  return makeStore(storage, { keepDamaged: true }).set(key, normalizePlan(plan));
}

/**
 * Add a recipe to the stored week from anywhere (e.g. an "Add to week" button on a recipe page).
 * Mounted week plans and shopping lists update through the 'rb:plan-change' event.
 * Returns the plan that is stored now: the previous one, and no event, when storage did not keep the change.
 */
export function addRecipeToWeek(recipeId, day = null, { key = PLAN_KEY, storage, target = globalThis.document, makeId } = {}) {
  const previous = readPlan({ key, storage });
  const plan = addToPlan(previous, recipeId, day, makeId);
  if (!writePlan(plan, { key, storage })) return previous;
  if (target) emit(target, PLAN_EVENT, { plan, source: 'addRecipeToWeek' });
  return plan;
}

const dayOptions = (selected) =>
  [...DAYS.map((d) => [d, DAY_LABELS[d]]), ['', ANY_DAY_LABEL]]
    .map(([v, l]) => `<option value="${v}"${(selected ?? '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('');

/**
 * The week plan as HTML. Pure: used by mount() and by the tests.
 * `href(recipe)` makes the link for a planned recipe. `damaged` is what renderDamaged() shows of a stored plan that
 * cannot be read.
 */
export function renderWeekPlan(plan, recipes, { href = (r) => `#/r/${encodeURIComponent(r.id)}`, showEmptyDays = false, title = 'Week plan', notice = '', damaged = [] } = {}) {
  const byId = new Map((recipes ?? []).map((r) => [r.id, r]));
  const p = normalizePlan(plan, [...byId.keys()]);
  const byDay = planByDay(p);
  const count = p.items.length;
  const sorted = [...byId.values()].sort((a, b) => a.title.localeCompare(b.title));

  const day = (d) => {
    const ids = byDay[d === '' ? 'any' : d];
    if (!ids.length && !showEmptyDays) return '';
    const label = d === '' ? ANY_DAY_LABEL : DAY_LABELS[d];
    return `
      <li class="rbf-day${ids.length ? '' : ' rbf-day-empty'}" data-day="${d}">
        <h3>${esc(label)}</h3>
        ${ids.length ? `<ul class="rbf-planned">${ids.map((id) => {
          const r = byId.get(id);
          return `<li>
            <a href="${esc(href(r))}">${esc(r.title)}</a>
            <span class="rbf-row-actions">
              <select data-move="${esc(id)}" data-from="${d}" aria-label="Move ${esc(r.title)} to another day">${dayOptions(d)}</select>
              <button type="button" class="rbf-btn rbf-btn-quiet" data-remove="${esc(id)}" data-from="${d}" aria-label="Remove ${esc(r.title)} from ${esc(label)}">Remove</button>
            </span>
          </li>`;
        }).join('')}</ul>` : '<p class="rbf-empty">Nothing planned</p>'}
      </li>`;
  };

  return `
    <section class="rbf rbf-week" aria-label="${esc(title)}">
      <header class="rbf-head">
        <h2>${esc(title)}</h2>
        <p class="rbf-muted" data-count>${count === 0 ? 'Nothing planned yet' : `${count} ${count === 1 ? 'meal' : 'meals'} planned`}</p>
        ${count ? '<button type="button" class="rbf-btn rbf-btn-quiet" data-clear>Clear week</button>' : ''}
      </header>
      ${notice ? renderNotice(notice) : ''}${renderDamaged(damaged)}
      <form class="rbf-add" data-add>
        <label><span>Recipe</span>
          <select name="recipe" required>
            <option value="">Choose a recipe…</option>
            ${sorted.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}</option>`).join('')}
          </select>
        </label>
        <label><span>Day</span><select name="day">${dayOptions('')}</select></label>
        <button type="submit" class="rbf-btn rbf-btn-primary">Add to week</button>
      </form>
      ${count || showEmptyDays ? `<ol class="rbf-days">${[...DAYS, ''].map(day).join('')}</ol>` : ''}
    </section>`;
}

const live = new Set(); // the mounted week plans: an undo can come after the one it belongs to has gone

/**
 * Mount the week plan into `el`.
 * options: recipes (required), plan (initial; default: the stored plan), storageKey, storage,
 *          persist (default true), href, showEmptyDays, title, css (default true), onChange(plan),
 *          undoToast(label, { undo }) (offers Undo after Remove and Clear week; without it there is none),
 *          confirm(words) (asks before Start again deletes a stored plan that cannot be read; default: the browser's).
 * Returns { getPlan, setPlan, add, update, destroy }.
 */
export function mount(el, options = {}) {
  let opts = { storageKey: PLAN_KEY, persist: true, css: true, ...options };
  const token = Symbol('week-plan');
  if (opts.css) ensureStylesheet(new URL('./week-plan.css', import.meta.url).href);
  let recipes = opts.recipes ?? [];
  // Kept unfiltered: a recipe that isn't loaded (yet) is hidden when rendering, never dropped from storage.
  let plan = normalizePlan(opts.plan ?? readPlan({ key: opts.storageKey, storage: opts.storage }));

  const render = (notice = '') => {
    const damaged = opts.persist ? [{ key: opts.storageKey, what: 'week plan', text: makeStore(opts.storage).damaged(opts.storageKey) }] : [];
    el.innerHTML = renderWeekPlan(plan, recipes, { ...opts, notice, damaged });
  };
  // A change that storage did not keep is not applied: the plan on screen, the event and the
  // stored plan stay the same, and a notice says why.
  // A redraw replaces every control, so `refocus(kept)` puts keyboard focus back on the one in use.
  // Returns whether the change was kept.
  const commit = (next, refocus) => {
    const candidate = normalizePlan(next);
    if (opts.persist && !writePlan(candidate, { key: opts.storageKey, storage: opts.storage })) {
      render(UNSAVED_NOTICE);
      refocus?.(false);
      sayStatus(el, UNSAVED_NOTICE); // the line came with the redraw: read out only once its words change
      return false;
    }
    plan = candidate;
    render();
    refocus?.(true);
    opts.onChange?.(plan);
    emit(el, PLAN_EVENT, { plan, source: token });
    return true;
  };
  const focusMove = (id, day) =>
    [...el.querySelectorAll('[data-move]')].find((s) => s.dataset.move === id && (s.dataset.from || null) === day)?.focus();
  const focusAdd = () => el.querySelector('[data-add] select[name="recipe"]')?.focus();
  const removeButtons = () => [...el.querySelectorAll('[data-remove]')];
  const focusRemove = (id, day) =>
    removeButtons().find((b) => b.dataset.remove === id && (b.dataset.from || null) === day)?.focus();
  const focusClear = () => el.querySelector('[data-clear]')?.focus();

  const self = {
    shows: (o) => opts.persist && o.persist && opts.storageKey === o.storageKey && opts.storage === o.storage,
    /** Undo the change `before` → `after`, keeping what was planned since; `meal` is the one to point at. */
    undo(before, after, meal) {
      commit(undoPlanChange(plan, before, after), () => (meal ? focusRemove(meal.recipe, meal.day) : focusClear()));
    },
  };
  const offerUndo = (label, before, meal) => {
    const after = plan;
    opts.undoToast?.(label, {
      undo() {
        // This plan, or the one the reader came back to; with neither on the page only the stored plan changes.
        const shown = live.has(self) ? self : [...live].find((p) => p.shows(opts));
        if (shown) return shown.undo(before, after, meal);
        if (!opts.persist) return;
        const at = { key: opts.storageKey, storage: opts.storage };
        const next = undoPlanChange(readPlan(at), before, after);
        if (writePlan(next, at)) emit(document, PLAN_EVENT, { plan: next, source: 'undo' });
      },
    });
  };

  const onClick = (e) => {
    const before = plan;
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const meal = { recipe: rm.dataset.remove, day: rm.dataset.from || null };
      const row = removeButtons().indexOf(rm);
      const kept = commit(removeFromPlan(plan, meal.recipe, meal.day), (saved) => {
        if (!saved) return focusRemove(meal.recipe, meal.day);
        const rows = removeButtons();
        if (rows.length) rows[Math.min(Math.max(row, 0), rows.length - 1)].focus();
        else focusAdd();
      });
      const title = recipes.find((r) => r.id === meal.recipe)?.title ?? meal.recipe;
      if (kept && plan.items.length < before.items.length) offerUndo(`Removed from the week: ${title}`, before, meal);
      return;
    }
    if (e.target.closest('[data-clear]') && plan.items.length) {
      if (commit(emptyPlan(), (saved) => (saved ? focusAdd() : focusClear()))) offerUndo('Week cleared', before);
      return;
    }
    if (e.target.closest('[data-rb-restart]') && startAgain(makeStore(opts.storage), opts.storageKey, 'week plan', opts.confirm)) {
      if (!opts.plan) plan = readPlan({ key: opts.storageKey, storage: opts.storage });
      render();
      focusAdd();
    }
  };
  const onChange = (e) => {
    const mv = e.target.closest('[data-move]');
    if (!mv) return;
    const [id, from, to] = [mv.dataset.move, mv.dataset.from || null, mv.value || null];
    // On Windows and Linux an arrow key on a closed select fires change at once: keep focus on this meal's picker.
    commit(moveInPlan(plan, id, from, to), (kept) => focusMove(id, kept ? to : from));
  };
  const onSubmit = (e) => {
    const form = e.target.closest('[data-add]');
    if (!form) return;
    e.preventDefault();
    const id = form.elements.recipe.value;
    if (!id) return;
    commit(addToPlan(plan, id, form.elements.day.value || null), focusAdd);
  };
  // Another module (or addRecipeToWeek) changed the plan.
  const onExternal = (e) => {
    if (e.detail?.source === token || !e.detail?.plan) return;
    plan = normalizePlan(e.detail.plan);
    render();
  };
  // Another tab changed the stored plan.
  const onStorage = (e) => {
    if (e.key !== opts.storageKey || !opts.persist) return;
    plan = readPlan({ key: opts.storageKey, storage: opts.storage });
    render();
  };

  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('submit', onSubmit);
  document.addEventListener(PLAN_EVENT, onExternal);
  window.addEventListener('storage', onStorage);
  live.add(self);
  render();

  return {
    getPlan: () => plan,
    setPlan: (next) => commit(next),
    add: (recipeId, day = null) => commit(addToPlan(plan, recipeId, day)),
    update(next = {}) {
      opts = { ...opts, ...next };
      if (next.recipes) recipes = next.recipes;
      if (next.plan) plan = normalizePlan(next.plan);
      render();
    },
    destroy() {
      live.delete(self);
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
      el.removeEventListener('submit', onSubmit);
      document.removeEventListener(PLAN_EVENT, onExternal);
      window.removeEventListener('storage', onStorage);
      el.innerHTML = '';
    },
  };
}
