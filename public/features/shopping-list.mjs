// Combined shopping list for the week plan (or any set of recipes). Self-contained; see INTEGRATION.md.
//
//   import { mount } from '/features/shopping-list.mjs';
//   mount(document.querySelector('#shop'), { recipes });          // follows the stored week plan
//   mount(el, { recipes, plan: { items: [{ recipe: 'banana-milk', day: null }] }, persist: false });
//
// A tick means "bought for the meals that were planned": localStorage ('rb:shopping-ticks') keeps, per ingredient key,
// the ids of the planned meals it was bought for, and a key shows as ticked while every planned meal that needs it is in
// that list (lib/plan.mjs tickedKeys). A meal planned later that needs the key opens it again, whoever planned it.
// Fires 'rb:shopping-check' { checked: [the ticked keys] } and 'rb:shopping-copy' { text, copied }.
//
// Purchase option (see PURCHASE.md): mount(el, { recipes, household: true }) shows how
// much to buy for the household profile instead, with a pantry of keys that are left out
// ('rb:pantry', fires 'rb:pantry-change' { pantry }). Without the option nothing changes.
//
// With the `undoToast` option, Untick all and the pantry's × and Reset can be undone, also after the list has gone.
//
// Your number (PURCHASE.md): under Meals, the purchase option asks "How many adult portions does this make?" for each
// planned recipe whose `serves` gives no plain number. The answer is kept in this browser only ('rb:serves-estimates',
// fires 'rb:serves-estimates-change' { estimates }), never in a recipe file, a pack or a link.

import {
  shoppingListForPlan, shoppingListText, lineAmount, normalizePlan, mealId, normalizeTicks, tickedKeys, setTick, untickMeals, ticksOf, pruneTicks,
  SPARE_MEALS, mergeTicks, mealIdsNeeding, undoListChange,
} from '../../lib/plan.mjs';
import { BASIS_SHORT } from '../../lib/format.mjs';
import { unitsHtml } from '../../lib/units.mjs';
import { esc, makeStore, ensureStylesheet, emit, copyText, renderNotice, renderDamaged, startAgain, field, keepFocusedField } from './shared.mjs';
import { PLAN_KEY, PLAN_EVENT, readPlan } from './week-plan.mjs';
// purchase option
import {
  purchaseList, purchaseListText, householdLine, normalizePantry, DEFAULT_PANTRY, FLAGS,
  needsServesEstimate, parseEstimate, formatEstimate, normalizeEstimates, setEstimate, undoEstimate, estimateChangesLittle,
  feedsLabel, MAX_ESTIMATE, MAX_ESTIMATES, pruneEstimates, YOURS_SOURCE,
} from '../../lib/purchase.mjs';
import { normalizeProfile } from '../../lib/household.mjs'; // purchase option

export const CHECKED_KEY = 'rb:shopping-ticks';
// The bare list of ticked keys kept before ticks went by meal. It says nothing about meals, so it is removed once.
export const LEGACY_CHECKED_KEY = 'rb:shopping-checked';
export const VISIT_NOTICE = 'Storage unavailable or unreadable. Ticks, pantry changes and your numbers last until you leave this page.';

/** What every one of `list` gives for `read`, or null when they differ (or there are none). */
const shared = (list, read) => (list.length && list.every((x) => read(x) === read(list[0])) ? read(list[0]) : null);

/** Where an amount comes from, in the recipe page's words. Nothing for an amount that was not given. */
const basisHtml = (basis) => (Object.hasOwn(BASIS_SHORT, basis ?? '') ? `<span class="rbf-basis">${esc(BASIS_SHORT[basis])}</span>` : '');

/** An amount as it is drawn, with its units as words for a screen reader. */
const amountText = (amount) => unitsHtml(amount, 'rbf-said');

/** Why an amount is marked "check". Nothing for "amount not given": the amount itself says that. */
const reasonHtml = (flag) => (flag !== 'unstated' && Object.hasOwn(FLAGS, flag ?? '') ? `<span class="rbf-flag-note">${esc(FLAGS[flag])}</span>` : '');

/** The list as HTML. Pure: used by mount() and by the tests. `checked` is a Set of ingredient keys. */
export function renderShoppingList(list, checked = new Set(), { title = 'Shopping list', href = (id) => `#/r/${encodeURIComponent(id)}`, notice = '', damaged = [] } = {}) {
  if (!list.recipes.length) { // nothing planned: no empty list box, only what could not be read
    const lost = renderDamaged(damaged);
    return lost && `<section class="rbf rbf-shop" aria-label="${esc(title)}">${renderNotice(notice)}${lost}</section>`;
  }
  const done = list.groups.reduce((n, g) => n + g.items.filter((it) => checked.has(it.key)).length, 0);
  return `
    <section class="rbf rbf-shop" aria-label="${esc(title)}">
      <header class="rbf-head">
        <h2>${esc(title)}</h2>
        <p class="rbf-muted" data-progress>${done} of ${list.itemCount} ticked</p>
        <div class="rbf-actions">
          <button type="button" class="rbf-btn" data-copy>Copy list</button>
          <button type="button" class="rbf-btn rbf-btn-quiet" data-untick${done ? '' : ' hidden'}>Untick all</button>
        </div>
      </header>
      ${renderNotice(notice)}${renderDamaged(damaged)}
      <p class="rbf-for">For ${list.recipes.map((r) => `<a href="${esc(href(r.id))}">${esc(r.title)}</a>${r.times > 1 ? ` <span class="rbf-times">×${r.times}</span>` : ''}`).join(', ')}</p>
      <p class="rbf-note">Amounts are as each creator gave them, listed per recipe and never added up. <i>Amount not given</i> means the video didn't say.</p>
      ${list.groups.map((g) => `
        <section class="rbf-aisle" data-aisle="${esc(g.aisle)}">
          <h3>${esc(g.label)}</h3>
          <ul class="rbf-items">
            ${g.items.map((it) => {
              // One line says it beside its amount; several that agree say it once, beside the name.
              const basis = it.lines.length > 1 ? shared(it.lines, (l) => l.basis) : null;
              return `
              <li class="rbf-item${checked.has(it.key) ? ' rbf-done' : ''}">
                <label>
                  <input type="checkbox" data-key="${esc(it.key)}"${checked.has(it.key) ? ' checked' : ''}>
                  <span class="rbf-key">${esc(it.key)}</span>
                  ${it.recipes > 1 ? `<span class="rbf-count">${it.recipes} recipes</span>` : ''}
                  ${basisHtml(basis)}
                </label>
                <ul class="rbf-lines">
                  ${it.lines.map((l) => `
                    <li>
                      <span class="rbf-amt${l.amount == null ? ' rbf-unstated' : ''}">${amountText(lineAmount(l))}</span>
                      ${basis ? '' : basisHtml(l.basis)}
                      <span class="rbf-from">${esc(l.item)} · ${esc(l.title)}${it.lines.filter((x) => x.recipeId === l.recipeId).length > 1 ? ` (${esc(l.component)})` : ''}</span>
                    </li>`).join('')}
                </ul>
              </li>`;
            }).join('')}
          </ul>
        </section>`).join('')}
      <p class="rbf-copy-fallback" hidden><label>Copy this list<textarea readonly rows="8"></textarea></label></p>
    </section>`;
}

// ---------- purchase option ----------

export const PANTRY_KEY = 'rb:pantry';
export const PANTRY_EVENT = 'rb:pantry-change';
// The household profile as public/features/household.mjs stores and announces it. The key is repeated
// here instead of imported, so this module keeps loading on its own.
export const HOUSEHOLD_KEY = 'recipe-bank:household';
export const HOUSEHOLD_EVENT = 'recipe-bank:household-change';

/** The stored household profile, normalised (two adults when there is none or storage is blocked). */
export function readHousehold({ key = HOUSEHOLD_KEY, storage } = {}) {
  return normalizeProfile(makeStore(storage).get(key, null));
}

/** The stored pantry; DEFAULT_PANTRY until the user changes it (an emptied pantry stays empty). */
export function readPantry({ key = PANTRY_KEY, storage } = {}) {
  const raw = makeStore(storage).get(key, null);
  return raw == null ? [...DEFAULT_PANTRY] : normalizePantry(raw);
}

/** Store the pantry; returns false when storage is unavailable, or holds a pantry that cannot be read (it is kept). */
export function writePantry(pantry, { key = PANTRY_KEY, storage } = {}) {
  return makeStore(storage, { keepDamaged: true }).set(key, normalizePantry(pantry));
}

// Your number: how many adult portions a recipe feeds, for a recipe whose `serves` gives no plain number.
export const ESTIMATES_KEY = 'rb:serves-estimates';
export const ESTIMATES_EVENT = 'rb:serves-estimates-change';
export const ESTIMATE_ERROR = `Type a number above 0 and at most ${MAX_ESTIMATE}, such as 4 or 2.5.`;
// A valid number that storage cannot take: an id that cannot be a key (lib/purchase.mjs safeId), or the cap.
export const ESTIMATE_REFUSED = 'Not saved: this recipe cannot keep a number in this browser.';
export const ESTIMATE_FULL = `Not saved: this browser already keeps ${MAX_ESTIMATES} numbers. Forget one first.`;

/** The stored numbers, checked: anything that is not a valid number for a safe recipe id is dropped ({} when blocked). */
export function readEstimates({ key = ESTIMATES_KEY, storage } = {}) {
  return normalizeEstimates(makeStore(storage).get(key, null));
}

/** Store the numbers; returns false when storage is unavailable, or holds numbers that cannot be read (they are kept). */
export function writeEstimates(estimates, { key = ESTIMATES_KEY, storage } = {}) {
  return makeStore(storage, { keepDamaged: true }).set(key, normalizeEstimates(estimates));
}

/**
 * The question under Meals: one small form per planned recipe without a plain serving count. `recipes` are the recipe
 * objects (to see how much a number would change); `error` is { id, typed } for a number that was not valid.
 */
function renderEstimates(purchase, { recipes = [], error = null } = {}) {
  const rows = purchase.recipes.filter((r) => needsServesEstimate(r));
  if (!rows.length) return '';
  const byId = new Map(recipes.filter((r) => r?.id).map((r) => [r.id, r]));
  return `
      <section class="rbf-serves">
        <h3>Your number: how many it feeds</h3>
        <p class="rbf-note">These recipes give no plain number of servings, so their amounts can’t be scaled until you say how many adult portions one batch makes. It is your number: it stays in this browser and is never written into the recipe.</p>
        <ul class="rbf-serves-list">
          ${rows.map((r) => {
            const id = esc(r.id);
            const base = `rbf-serves-${id}`;
            const wrong = error?.id === r.id;
            const little = estimateChangesLittle(byId.get(r.id));
            const value = wrong ? error.typed : r.estimate ? formatEstimate(r.servesCount) : '';
            const describedBy = [`${base}-said`, little && `${base}-little`, wrong && `${base}-error`].filter(Boolean).join(' ');
            const title = esc(r.title);
            const said = typeof r.serves === 'string' ? r.serves.trim() : '';
            return `
            <li>
              <form class="rbf-serves-form" data-serves-form="${id}" novalidate>
                <label for="${base}"><span class="rbf-serves-title">${title}</span> <span>How many adult portions does this make?</span></label>
                <p class="rbf-muted" id="${base}-said">${said ? `The recipe says: ${esc(said)}` : 'The recipe doesn’t say how many it makes.'}</p>
                ${little ? `<p class="rbf-muted" id="${base}-little">Most amounts are not given, so this changes little.</p>` : ''}
                <span class="rbf-serves-row">
                  <input id="${base}" name="serves" type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off" maxlength="8" value="${esc(value)}" data-serves-input="${id}" data-keep="serves-${id}" aria-describedby="${describedBy}"${wrong ? ' aria-invalid="true"' : ''}>
                  <button type="submit" class="rbf-btn" data-serves-save="${id}" aria-label="Save your number for ${title}">Save</button>
                  ${r.estimate ? `<button type="button" class="rbf-btn rbf-btn-quiet" data-serves-forget="${id}" aria-label="Forget your number for ${title}">Forget</button>` : ''}
                </span>
                ${wrong ? `<p class="rbf-serves-error" id="${base}-error"${error.told ? '' : ' role="alert"'}>${esc(error.message ?? ESTIMATE_ERROR)}</p>` : ''}
              </form>
            </li>`;
          }).join('')}
        </ul>
      </section>`;
}

/** What a creator amount became: "800g → 520g", or the creator's words as they were. */
function sourceAmount(s) {
  if (s.original == null) return 'amount not given';
  return (s.status === 'added' || s.status === 'scaled') && s.amount !== s.original ? `${s.original} → ${s.amount}` : s.original;
}

function renderPantry(pantry, leftOut, open) {
  if (!pantry) return '';
  const said = leftOut.length
    ? `Left out: you have these: ${esc(leftOut.join(', '))}.`
    : 'Nothing left out: none of this week’s ingredients is in your pantry.';
  return `
      <section class="rbf-pantry" aria-label="Pantry">
        <p class="rbf-note" data-left-out>${said}</p>
        <details class="rbf-pantry-edit"${open ? ' open' : ''}>
          <summary>Pantry: ${pantry.length ? `${pantry.length} ${pantry.length === 1 ? 'thing' : 'things'} you always have` : 'empty'}</summary>
          <ul class="rbf-chips">
            ${pantry.map((k) => `<li><button type="button" class="rbf-chip" data-pantry-remove="${esc(k)}" aria-label="Remove ${esc(k)} from the pantry">${esc(k)} <span aria-hidden="true">×</span></button></li>`).join('')}
          </ul>
          <form class="rbf-pantry-form" data-pantry-form>
            <label>Add to the pantry <input name="pantry" type="text" maxlength="200" autocomplete="off" placeholder="olive oil, sugar" data-keep="pantry"></label>
            <button type="submit" class="rbf-btn">Add</button>
          </form>
          <button type="button" class="rbf-btn rbf-btn-quiet" data-pantry-reset>Reset to ${esc(DEFAULT_PANTRY.join(', '))}</button>
        </details>
      </section>`;
}

/**
 * The purchase list (lib/purchase.mjs purchaseList()) as HTML. Pure: used by mount() and the tests.
 * `checked` is a Set of keys; options: title, href, pantry (the pantry list, shows the editor), pantryOpen, notice,
 * damaged (stored texts that cannot be read, for renderDamaged),
 * servesForm ({ recipes, error }: shows the "how many adult portions" question under Meals; see renderEstimates).
 */
export function renderPurchaseList(purchase, checked = new Set(), {
  title = 'Shopping list for your household', href = (id) => `#/r/${encodeURIComponent(id)}`, pantry = null, pantryOpen = false, notice = '',
  damaged = [], servesForm = null,
} = {}) {
  const pantryHtml = renderPantry(pantry, purchase.leftOut, pantryOpen);
  if (!purchase.recipes.length) {
    // Nothing planned: no empty list. The household line and the pantry stay, they are settings.
    return `
    <section class="rbf rbf-shop rbf-purchase" aria-label="${esc(title)}">
      ${renderNotice(notice)}${renderDamaged(damaged)}
      <p class="rbf-for rbf-household">${esc(householdLine(purchase))}</p>
      ${pantryHtml}
    </section>`;
  }
  const done = purchase.groups.reduce((n, g) => n + g.items.filter((it) => checked.has(it.key)).length, 0);
  const unscaled = purchase.recipes.filter((r) => r.flag);
  return `
    <section class="rbf rbf-shop rbf-purchase" aria-label="${esc(title)}">
      <header class="rbf-head">
        <h2>${esc(title)}</h2>
        <p class="rbf-muted" data-progress>${done} of ${purchase.itemCount} ticked</p>
        <div class="rbf-actions">
          <button type="button" class="rbf-btn" data-copy>Copy list</button>
          <button type="button" class="rbf-btn rbf-btn-quiet" data-print>Print</button>
          <button type="button" class="rbf-btn rbf-btn-quiet" data-untick${done ? '' : ' hidden'}>Untick all</button>
        </div>
      </header>
      ${renderNotice(notice)}${renderDamaged(damaged)}
      <p class="rbf-for rbf-household">${esc(householdLine(purchase))}</p>
      <p class="rbf-for">Meals: ${purchase.recipes.map((r) => `<a href="${esc(href(r.id))}">${esc(r.title)}</a>${r.times > 1 ? ` <span class="rbf-times">×${r.times}</span>` : ''}${r.estimate ? ` <span class="rbf-feeds">${esc(feedsLabel(r.servesCount))}</span>` : ''}`).join(', ')}</p>
      ${servesForm ? renderEstimates(purchase, servesForm) : ''}
      <p class="rbf-note">Amounts are scaled from what each recipe serves to your household and added up when the units match; grams, cups and spoons are never converted into each other. Amounts in words, per person, or from a recipe that doesn’t state its servings and has no number of yours, are shown as the creator gave them and marked <b>check</b>. An amount scaled with your number says <i>your number</i>.</p>
      ${unscaled.length ? `<p class="rbf-note rbf-unscaled">Not scaled: ${unscaled.map((r) => `${esc(r.title)} (${esc(FLAGS[r.flag])})`).join('; ')}.</p>` : ''}
      ${purchase.groups.map((g) => `
        <section class="rbf-aisle" data-aisle="${esc(g.aisle)}">
          <h3>${esc(g.label)}</h3>
          <ul class="rbf-items">
            ${g.items.map((it) => {
              // What every source shares is said once, beside the total; else each line says its own.
              const basis = shared(it.sources, (s) => s.basis);
              const reason = shared(it.sources, (s) => s.status);
              return `
              <li class="rbf-item${checked.has(it.key) ? ' rbf-done' : ''}">
                <label>
                  <input type="checkbox" data-key="${esc(it.key)}"${checked.has(it.key) ? ' checked' : ''}>
                  <span class="rbf-key">${esc(it.key)}</span>
                  <span class="rbf-amt rbf-buy${it.amount == null ? ' rbf-unstated' : ''}">${amountText(it.amount ?? 'amount not given')}</span>
                  ${basisHtml(basis)}
                  ${it.estimate ? '<span class="rbf-yours">uses your number</span>' : ''}
                  ${it.flagged ? `<span class="rbf-check">check</span>${reasonHtml(reason)}` : ''}
                </label>
                <ul class="rbf-lines">
                  ${it.sources.map((s) => `
                    <li>
                      <span class="rbf-amt${s.original == null ? ' rbf-unstated' : ''}">${amountText(sourceAmount(s))}</span>
                      ${basis ? '' : basisHtml(s.basis)}
                      ${s.estimate ? `<span class="rbf-yours">${esc(YOURS_SOURCE)}</span>` : ''}
                      <span class="rbf-from">${esc(s.item)} · ${esc(s.title)}${s.times > 1 ? ` ×${s.times}` : ''}</span>
                      ${reason ? '' : reasonHtml(s.status)}
                    </li>`).join('')}
                </ul>
              </li>`;
            }).join('')}
          </ul>
        </section>`).join('')}
      ${pantryHtml}
      <p class="rbf-copy-fallback" hidden><label>Copy this list<textarea readonly rows="8"></textarea></label></p>
    </section>`;
}

const live = new Set(); // the mounted lists: an undo can come after the one it belongs to has gone
// Every meal id a list has been shown in this visit. When a tick is written these ids and the planned ones stay, so an
// Undo of Clear week brings the meals back ticked. Of the ids this page does not know only the oldest are dropped, and
// only when there are more than SPARE_MEALS: they can belong to another tab.
const seenMeals = new Set();

/**
 * Mount the shopping list into `el`.
 * options: recipes (required); plan (fixed plan; default: follow the stored week plan and 'rb:plan-change');
 *          planKey, checkedKey, storage, persist (default true), title, href, css (default true),
 *          copyChecked (default false: ticked items are left out of the copied text);
 *          undoToast(label, { undo }) (offers Undo after Untick all and the pantry's × and Reset);
 *          confirm(words) (asks before Start again deletes stored text that cannot be read; default: the browser's);
 *          copyButton (optional `(button, text, said) => Promise<copied>`, in the dashboard rb.copyButton: the button
 *          reports the copy and shows the text when the clipboard is blocked, instead of this module).
 *          Purchase option: household (default false: show purchase amounts for the
 *          household profile); profile (fixed profile; default: the stored one, following
 *          'recipe-bank:household-change'); pantry (initial pantry; default the stored one or DEFAULT_PANTRY);
 *          householdKey, pantryKey, estimatesKey; announce(text) (says a saved number once to a screen reader,
 *          from a live line outside this list, which every redraw replaces; the Plan page passes its own line).
 * Returns { getList, getText, update, destroy } and, for the purchase option, getPurchase, getPantry, setPantry,
 * getEstimates, setServesEstimate(recipeId, value).
 */
export function mount(el, options = {}) {
  let opts = {
    planKey: PLAN_KEY, checkedKey: CHECKED_KEY, persist: true, css: true, copyChecked: false,
    householdKey: HOUSEHOLD_KEY, pantryKey: PANTRY_KEY, estimatesKey: ESTIMATES_KEY, // purchase option
    ...options,
  };
  if (opts.css) ensureStylesheet(new URL('./shopping-list.css', import.meta.url).href);
  const store = makeStore(opts.storage, { keepDamaged: true });
  const follow = !opts.plan;
  let recipes = opts.recipes ?? [];
  let plan = normalizePlan(opts.plan ?? readPlan({ key: opts.planKey, storage: opts.storage }));
  // A stored value that is not { key: [meal ids] } (edited by hand, an old list of keys, another app's data) counts as
  // nothing ticked.
  const storedTicks = () => normalizeTicks(opts.persist ? store.get(opts.checkedKey, {}) : {});
  if (opts.persist && opts.checkedKey === CHECKED_KEY) store.remove(LEGACY_CHECKED_KEY);
  let ticks = storedTicks();
  const derive = () => tickedKeys(plan, recipes, ticks);
  let checked = derive(); // the keys that show as ticked, from the plan and the ticks
  let list;
  // What storage did not keep ('ticks', 'pantry', 'estimates'). The notice about it is said when it changes, not on every
  // tick: its line is always on the page, empty until then, and a redraw brings the words along.
  const lost = new Set();
  let notice = '';
  const tell = (what, kept) => {
    if (kept) lost.delete(what); else lost.add(what);
    const now = lost.size ? VISIT_NOTICE : '';
    if (now === notice) return;
    notice = now;
    const line = el.querySelector('.rb-feature-status');
    if (line) line.textContent = now;
  };

  // What is stored but cannot be read, of what is on the page. It is kept until the reader starts again.
  const damaged = () => (!opts.persist ? [] : [
    { key: opts.checkedKey, what: 'ticks' },
    ...(opts.household ? [{ key: opts.pantryKey, what: 'pantry' }, { key: opts.estimatesKey, what: 'numbers' }] : []),
  ].map((r) => ({ ...r, text: store.damaged(r.key) })).filter((r) => r.text !== null));

  // ---- purchase option: state is only read when opts.household is on ----
  let followHousehold = !options.profile; // a profile passed in (at mount or through update) is kept
  let purchase = null;
  let profile = null;
  let pantry = null;
  let pantryOpen = false;
  let estimates = null; // your numbers: { recipeId: portions }
  let estimateError = null; // { id, typed, message, told }: stays until that number is saved or forgotten
  const estimatesAt = () => ({ key: opts.estimatesKey, storage: opts.storage });
  const loadPurchaseState = () => {
    profile ??= normalizeProfile(opts.profile ?? readHousehold({ key: opts.householdKey, storage: opts.storage }));
    pantry ??= opts.pantry ? normalizePantry(opts.pantry)
      : opts.persist ? readPantry({ key: opts.pantryKey, storage: opts.storage }) : [...DEFAULT_PANTRY];
    estimates ??= opts.persist ? readEstimates(estimatesAt()) : {};
  };
  const renderPurchase = () => {
    loadPurchaseState();
    purchase = purchaseList(plan, recipes, profile, { pantry, servesOverride: estimates });
    el.innerHTML = renderPurchaseList(purchase, checked, { ...opts, notice, damaged: damaged(), pantry, pantryOpen, servesForm: { recipes, error: estimateError } });
    // A redraw (another tab, the household) leaves the error at its field, but only the first draw is an alert.
    if (estimateError) estimateError = purchase.recipes.some((r) => r.id === estimateError.id && needsServesEstimate(r)) ? { ...estimateError, told: true } : null;
  };
  // The numbers to change: what storage holds now (another tab may have written), unless storage has not kept ours.
  const currentEstimates = () => (loadPurchaseState(), opts.persist && !lost.has('estimates') ? readEstimates(estimatesAt()) : estimates);
  const setEstimates = (next) => {
    estimates = normalizeEstimates(next);
    const kept = !opts.persist || writeEstimates(estimates, estimatesAt());
    emit(el, ESTIMATES_EVENT, { estimates: { ...estimates } });
    render();
    tell('estimates', kept);
  };
  const setPantry = (next) => {
    loadPurchaseState();
    pantry = normalizePantry(next);
    const kept = !opts.persist || writePantry(pantry, { key: opts.pantryKey, storage: opts.storage });
    emit(el, PANTRY_EVENT, { pantry: [...pantry] });
    render();
    tell('pantry', kept);
  };
  // ---- end purchase option ----

  // A redraw keeps what the reader is typing in a text field (keepFocusedField), except in the form just sent.
  let sent = null;
  const render = () => keepFocusedField(el, () => {
    for (const it of plan.items) seenMeals.add(mealId(it));
    checked = derive();
    list = shoppingListForPlan(plan, recipes);
    if (opts.household) return renderPurchase(); // purchase option
    purchase = null; // purchase option
    el.innerHTML = renderShoppingList(list, checked, { ...opts, notice, damaged: damaged() });
  }, sent);
  const sending = (keep, fn) => {
    sent = keep;
    try {
      fn();
    } finally {
      sent = null;
    }
  };
  const saveTicks = () => {
    tell('ticks', !opts.persist || store.set(opts.checkedKey, ticks));
    emit(el, 'rb:shopping-check', { checked: [...checked] });
  };
  // The ticks to change: what storage holds now (another tab may have written), unless storage has not kept ours.
  const currentTicks = () => (opts.persist && !lost.has('ticks') ? storedTicks() : ticks);

  const onChange = (e) => {
    const box = e.target.closest('input[data-key]');
    if (!box) return;
    const key = box.dataset.key;
    for (const it of plan.items) seenMeals.add(mealId(it));
    const ids = mealIdsNeeding(plan, recipes, key);
    // A list speaks only for its own meals: a cleared week, another tab's meal and the week beside a fixed list keep theirs.
    ticks = box.checked ? setTick(currentTicks(), key, true, ids) : untickMeals(currentTicks(), ids, key);
    if (box.checked && follow) {
      const stored = readPlan({ key: opts.planKey, storage: opts.storage }).items; // another tab may have planned more
      ticks = pruneTicks(ticks, [...seenMeals, ...plan.items.map(mealId), ...stored.map(mealId)], SPARE_MEALS);
    }
    checked = derive();
    box.checked = checked.has(key); // a tick that could not be kept does not show
    box.closest('.rbf-item')?.classList.toggle('rbf-done', checked.has(key));
    const shown = purchase ?? list; // purchase option: count what is on screen
    const done = shown.groups.reduce((n, g) => n + g.items.filter((it) => checked.has(it.key)).length, 0);
    const progress = el.querySelector('[data-progress]');
    if (progress) progress.textContent = `${done} of ${shown.itemCount} ticked`;
    const untick = el.querySelector('[data-untick]');
    if (untick) untick.hidden = !done;
    saveTicks();
  };
  // purchase option: the plain text of whatever is shown
  const textNow = () => (purchase
    ? purchaseListText(purchase, { checked: opts.copyChecked ? null : checked })
    : shoppingListText(list, { checked: opts.copyChecked ? null : checked }));
  const pantryChips = () => [...el.querySelectorAll('[data-pantry-remove]')];
  const focusOn = (sel) => el.querySelector(sel)?.focus();
  // The first of these that is on the page, else the list's heading, the list or its place: the focus never gets lost.
  const landOn = (...sels) => {
    const target = sels.map((sel) => el.querySelector(sel)).find(Boolean);
    if (target) return target.focus();
    const list = el.querySelector('h2') ?? el.querySelector('.rbf') ?? el;
    list.setAttribute('tabindex', '-1');
    list.focus();
  };
  // purchase option: the Save button, field or Forget button of one recipe's number (`what`: save, input, forget)
  const focusServes = (what, id) => {
    const name = `serves${what[0].toUpperCase()}${what.slice(1)}`;
    [...el.querySelectorAll(`[data-serves-${what}]`)].find((b) => b.dataset[name] === id)?.focus();
  };

  // ---- undo: the change goes back into the list as it is then, and what was ticked or added since stays ----
  const self = {
    shows: (key, o) => opts.persist && o.persist && opts[key] === o[key] && opts.storage === o.storage,
    undoTicks(before) {
      ticks = mergeTicks(currentTicks(), before);
      render();
      saveTicks();
      // Untick all is hidden when what came back shows nothing ticked (the plan changed meanwhile).
      const untick = el.querySelector('[data-untick]');
      if (untick && !untick.hidden) untick.focus();
      else landOn('input[data-key]');
    },
    undoPantry(before, after, key) { // purchase option
      loadPurchaseState();
      pantryOpen = true;
      setPantry(undoListChange(pantry, before, after));
      if (key == null) focusOn('[data-pantry-reset]');
      else pantryChips().find((b) => b.dataset.pantryRemove === key)?.focus();
    },
    restoreEstimate(id, value) { // purchase option
      if (estimateError?.id === id) estimateError = null;
      sending(`serves-${id}`, () => setEstimates(undoEstimate(currentEstimates(), id, value)));
      focusServes('forget', id);
    },
  };
  // This list, or the one the reader came back to; with neither on the page only what is stored changes.
  const shownWith = (key) => (live.has(self) ? self : [...live].find((l) => l.shows(key, opts)));
  const offerUndoTicks = (before) => opts.undoToast?.('Ticks cleared', {
    undo() {
      const shown = shownWith('checkedKey');
      if (shown) return shown.undoTicks(before);
      if (!opts.persist) return;
      const next = mergeTicks(storedTicks(), before);
      if (store.set(opts.checkedKey, next)) {
        const at = { key: opts.planKey, storage: opts.storage };
        emit(document, 'rb:shopping-check', { checked: [...tickedKeys(follow ? readPlan(at) : plan, recipes, next)] });
      }
    },
  });
  // purchase option. `key`: the chip that was removed, null for Reset.
  const changePantry = (label, next, key = null) => {
    const before = pantry;
    pantryOpen = true;
    setPantry(next);
    const after = pantry;
    if (before.length === after.length && before.every((k) => after.includes(k))) return; // nothing to undo
    opts.undoToast?.(label, {
      undo() {
        const shown = shownWith('pantryKey');
        if (shown) return shown.undoPantry(before, after, key);
        if (!opts.persist) return;
        const at = { key: opts.pantryKey, storage: opts.storage };
        const back = normalizePantry(undoListChange(readPantry(at), before, after));
        if (writePantry(back, at)) emit(document, PANTRY_EVENT, { pantry: back });
      },
    });
  };
  // purchase option: your number for a recipe. An empty field is Forget; a number that is not valid changes nothing
  // and is shown at the field.
  const titleOf = (id) => recipes.find((r) => r?.id === id)?.title ?? id;
  const forgetEstimate = (id) => {
    if (estimateError?.id === id) estimateError = null;
    const before = currentEstimates();
    if (!Object.hasOwn(before, id)) {
      // Nothing to forget (an empty field, or another tab removed it): show what is stored; focus stays on the field.
      estimates = before;
      render();
      focusServes('input', id);
      return;
    }
    const value = before[id];
    setEstimates(setEstimate(before, id, null));
    focusServes('save', id); // Forget has gone; not the field, which opens a phone's keyboard
    const label = `Your number removed: ${titleOf(id)}`;
    if (!opts.undoToast) return opts.announce?.(`${label}.`);
    opts.undoToast(label, {
      undo() {
        const shown = shownWith('estimatesKey');
        if (shown) return shown.restoreEstimate(id, value);
        if (!opts.persist) return;
        const back = undoEstimate(readEstimates(estimatesAt()), id, value);
        if (writeEstimates(back, estimatesAt())) emit(document, ESTIMATES_EVENT, { estimates: back });
      },
    });
  };
  const saveEstimate = (id, typed) => {
    if (!String(typed).trim()) return forgetEstimate(id);
    const portions = parseEstimate(typed);
    if (portions == null) {
      estimateError = { id, typed: String(typed) };
      render();
      focusServes('input', id);
      return;
    }
    if (estimateError?.id === id) estimateError = null;
    // What storage would hold: an id it cannot use is refused, and at the cap so is a new number. Numbers of
    // recipes no longer in the bank go first; only what is really kept is announced as saved.
    const current = currentEstimates();
    const kept = (from) => normalizeEstimates(setEstimate(from, id, portions));
    let next = kept(current);
    if (next[id] !== portions) next = kept(pruneEstimates(current, recipes.map((r) => r?.id)));
    if (next[id] !== portions) {
      const full = Object.hasOwn(kept({}), id); // the id itself can hold a number: it is the cap
      estimateError = { id, typed: String(typed), message: full ? ESTIMATE_FULL : ESTIMATE_REFUSED };
      render();
      focusServes('input', id);
      return;
    }
    setEstimates(next);
    focusServes('save', id);
    opts.announce?.(`${titleOf(id)}: feeds ${formatEstimate(portions)}, your number. The list is updated.`);
  };
  // ---- end undo ----

  // Start again: what was changed on this page and not kept is stored now; else what is stored is read again, also when
  // another tab started again and saved while this one was asking.
  const restart = (key) => {
    const record = damaged().find((r) => r.key === key);
    if (record && !startAgain(store, key, record.what, opts.confirm)) return;
    const mine = record && store.get(key, null) === null;
    if (key === opts.checkedKey) {
      if (mine && lost.has('ticks')) saveTicks(); else { ticks = storedTicks(); tell('ticks', true); }
      render();
      landOn('input[data-key]', '.rbf-pantry-edit summary');
    } else if (key === opts.pantryKey) { // purchase option
      if (mine && lost.has('pantry')) setPantry(pantry); else {
        // Another tab's pantry counts more than the one this list was given to begin with.
        pantry = mine || !opts.persist ? null : readPantry({ key: opts.pantryKey, storage: opts.storage });
        tell('pantry', true);
        render();
      }
      landOn('.rbf-pantry-edit summary');
    } else if (key === opts.estimatesKey) { // purchase option
      if (mine && lost.has('estimates')) setEstimates(estimates); else { estimates = null; tell('estimates', true); render(); }
      landOn('[data-serves-save]', 'input[data-key]', '.rbf-pantry-edit summary');
    }
  };

  const onClick = async (e) => {
    if (e.target.closest('[data-untick]')) {
      // Only the meals on this list: another tab's meal, or a cleared week whose Undo is open, keeps its ticks.
      const ids = plan.items.map(mealId);
      const now = currentTicks();
      // A stale click: the button is hidden with nothing ticked. A ticked line that the pantry hides does not count.
      const on = tickedKeys(plan, recipes, now);
      if (!(purchase ?? list).groups.some((g) => g.items.some((it) => on.has(it.key)))) return;
      ticks = untickMeals(now, ids);
      render();
      saveTicks();
      focusOn('input[data-key]'); // the button just pressed is hidden now
      offerUndoTicks(ticksOf(now, ids));
      return;
    }
    // ---- purchase option: Forget your number, pantry chips, reset and print ----
    const forget = e.target.closest('[data-serves-forget]');
    if (forget) {
      // On Safari a tap on a button leaves the focus in the field: what was typed there goes with the number.
      const id = forget.dataset.servesForget;
      sending(`serves-${id}`, () => forgetEstimate(id));
      return;
    }
    const remove = e.target.closest('[data-pantry-remove]');
    if (remove) {
      const key = remove.dataset.pantryRemove;
      const at = pantry.indexOf(key);
      changePantry(`Removed from the pantry: ${key}`, pantry.filter((k) => k !== key), key);
      const chips = pantryChips();
      if (chips.length) chips[Math.min(Math.max(at, 0), chips.length - 1)].focus();
      else focusOn('.rbf-pantry-edit summary'); // not the text field: that opens a phone's keyboard
      return;
    }
    if (e.target.closest('[data-pantry-reset]')) {
      changePantry('Pantry reset', DEFAULT_PANTRY);
      focusOn('[data-pantry-reset]');
      return;
    }
    if (e.target.closest('[data-print]')) {
      globalThis.print?.();
      return;
    }
    // ---- end purchase option ----
    const again = e.target.closest('[data-rb-restart]');
    if (again) {
      restart(again.dataset.rbRestart);
      return;
    }
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      const text = textNow(); // purchase option
      if (opts.copyButton) {
        emit(el, 'rb:shopping-copy', { text, copied: await opts.copyButton(copyBtn, text, 'Shopping list copied') });
        return;
      }
      const copied = await copyText(text);
      const fallback = el.querySelector('.rbf-copy-fallback');
      if (!copied && fallback) {
        fallback.hidden = false;
        const area = fallback.querySelector('textarea');
        area.value = text;
        area.focus();
        area.select();
      }
      const btn = el.querySelector('[data-copy]');
      if (copied && btn) {
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy list'; }, 2000);
      }
      emit(el, 'rb:shopping-copy', { text, copied });
    }
  };
  const onPlan = (e) => {
    if (!follow || !e.detail?.plan) return;
    plan = normalizePlan(e.detail.plan);
    render();
  };
  const onStorage = (e) => {
    if (e.key === opts.planKey && follow) {
      plan = readPlan({ key: opts.planKey, storage: opts.storage });
      render();
    } else if (e.key === opts.checkedKey && opts.persist) {
      ticks = storedTicks();
      render();
    } else if (opts.household && e.key === opts.householdKey && followHousehold) { // purchase option
      profile = null;
      render();
    } else if (opts.household && e.key === opts.pantryKey && opts.persist) { // purchase option
      pantry = readPantry({ key: opts.pantryKey, storage: opts.storage });
      render();
    } else if (opts.household && e.key === opts.estimatesKey && opts.persist) { // purchase option
      estimates = readEstimates(estimatesAt());
      render();
    }
  };
  // ---- purchase option: household changes and the pantry form ----
  const onHousehold = (e) => {
    if (!opts.household || !followHousehold || !e.detail?.profile) return;
    profile = normalizeProfile(e.detail.profile);
    render();
  };
  const onSubmit = (e) => {
    const servesForm = e.target.closest?.('[data-serves-form]');
    if (servesForm) {
      e.preventDefault();
      const id = servesForm.dataset.servesForm;
      sending(`serves-${id}`, () => saveEstimate(id, field(servesForm, 'serves')));
      return;
    }
    const form = e.target.closest?.('[data-pantry-form]');
    if (!form) return;
    e.preventDefault();
    const add = normalizePantry(form.elements.pantry?.value ?? '');
    if (!add.length) return;
    pantryOpen = true;
    sending('pantry', () => setPantry([...pantry, ...add]));
    el.querySelector('[data-pantry-form] input')?.focus();
  };
  el.addEventListener('submit', onSubmit);
  document.addEventListener(HOUSEHOLD_EVENT, onHousehold);
  // ---- end purchase option ----

  el.addEventListener('change', onChange);
  el.addEventListener('click', onClick);
  document.addEventListener(PLAN_EVENT, onPlan);
  window.addEventListener('storage', onStorage);
  live.add(self);
  render();

  return {
    getList: () => list,
    getText: () => textNow(), // purchase option: purchase text when it is shown
    getPurchase: () => purchase, // purchase option
    getPantry: () => (loadPurchaseState(), [...pantry]), // purchase option
    setPantry, // purchase option
    getEstimates: () => ({ ...(loadPurchaseState(), estimates) }), // purchase option
    setServesEstimate(recipeId, value) { // purchase option
      if (estimateError?.id === recipeId) estimateError = null; // what was typed in its field is overtaken
      setEstimates(setEstimate(currentEstimates(), recipeId, value));
    },
    update(next = {}) {
      // purchase option: storage events are only followed while it is on, so turning it on again reads the stored
      // household and pantry afresh (a profile or pantry passed in is kept).
      const turningOn = next.household && !opts.household;
      if (turningOn) estimateError = null; // the field starts afresh
      opts = { ...opts, ...next };
      if (turningOn) {
        if (followHousehold) profile = null;
        if (!opts.pantry && opts.persist) pantry = null; // the merged options: a pantry kept in memory stays
        if (opts.persist && !lost.has('estimates')) estimates = null; // numbers storage did not keep stay
      }
      if (next.recipes) recipes = next.recipes;
      if (next.plan) plan = normalizePlan(next.plan);
      // purchase option: a profile given here is kept (household events no longer replace it);
      // profile: null follows the stored household again.
      if (Object.hasOwn(next, 'profile')) {
        followHousehold = !next.profile;
        profile = next.profile ? normalizeProfile(next.profile) : null;
      }
      if (next.pantry) pantry = normalizePantry(next.pantry); // purchase option
      render();
    },
    destroy() {
      live.delete(self);
      el.removeEventListener('change', onChange);
      el.removeEventListener('click', onClick);
      el.removeEventListener('submit', onSubmit); // purchase option
      document.removeEventListener(PLAN_EVENT, onPlan);
      document.removeEventListener(HOUSEHOLD_EVENT, onHousehold); // purchase option
      window.removeEventListener('storage', onStorage);
      el.innerHTML = '';
    },
  };
}
