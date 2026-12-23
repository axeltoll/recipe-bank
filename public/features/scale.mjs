// Serving scaling for one recipe. Self-contained; see INTEGRATION.md.
//
//   import { mount } from '/features/scale.mjs';
//   mount(document.querySelector('#scale'), { recipe });
//
// When the recipe's `serves` is a plain number ("4", "10 bowls") it shows − / + servings;
// otherwise a ×½ ×1 ×2 ×3 choice. Fires 'rb:scale-change' { factor, recipe } with the scaled recipe.
// Scaled amounts are marked and keep the creator's original next to them; amounts in words stay as they are.

import { scaleRecipe, parseServes, formatFactor, formatFraction } from '../../lib/scale.mjs';
import { esc, ensureStylesheet, emit } from './shared.mjs';

export const SCALE_EVENT = 'rb:scale-change';
const DEFAULT_FACTORS = [0.5, 1, 2, 3];

/**
 * One ingredient amount as HTML, marked by how it was scaled. Use it in your own ingredient
 * list with an ingredient from scaleRecipe(): `amountHtml(ing, factor)`.
 */
const textChanged = (ing) => ing.scaled && ing.amount !== ing.originalAmount;

export function amountHtml(ing, factor = 1) {
  if (ing.amount == null) return '<span class="rbf-amt rbf-unstated">amount not given</span>';
  // scaleAmount can report scaled when rounding prints the same text ("1 cup" × 6.1/6).
  // The library flag stays, so a purchase list can still add it; the row itself did not change.
  if (textChanged(ing)) {
    return `<span class="rbf-amt rbf-scaled" title="Scaled ${esc(formatFactor(factor))} from the creator’s “${esc(ing.originalAmount)}”">`
      + `<span class="rbf-badge" aria-hidden="true">${esc(formatFactor(factor))}</span> ${esc(ing.amount)}</span>`
      + `<span class="rbf-orig">creator: ${esc(ing.originalAmount)}</span>`;
  }
  if (factor !== 1 && (ing.scaleReason === 'words' || ing.scaleReason === 'per-unit')) {
    const why = ing.scaleReason === 'per-unit' ? 'already per person or per item' : 'given in words';
    return `<span class="rbf-amt rbf-kept" title="Not scaled: ${why}">${esc(ing.amount)}</span><span class="rbf-orig">not scaled (${why})</span>`;
  }
  return `<span class="rbf-amt">${esc(ing.amount)}</span>`;
}

// Words that say how big each one is, not what it is. parseServes gives the one word after the count ("large" of
// "1 large batch"), so the label reads on to the noun.
const SIZE_WORD = /^(?:extra|generous|large|small|big|hearty|medium|good|decent|full|regular|modest|light|smaller|larger|bigger|heaped)$/i;

function unitLabel(serves, unit) {
  if (!unit) return 'servings';
  // The text parseServes read: without brackets, and after the count ("Large pot makes 4 large servings").
  const text = serves.replace(/\([^)]*\)/g, ' ');
  let label = unit;
  let rest = text.slice(text.indexOf(unit, text.search(/\p{N}/u)) + unit.length);
  let word = unit;
  while (SIZE_WORD.test(word)) {
    const next = rest.match(/^\s+(\p{L}[\p{L}-]*)/u);
    if (!next || /^(?:or|and)$/i.test(next[1])) break;
    word = next[1];
    label += ` ${word}`;
    rest = rest.slice(next[0].length);
  }
  return label;
}

// Why "Fewer" is gray, in the words of the label: "Already at 1 serving", "Already at 1 large batch". A plural that
// can't be made singular by dropping its s ("sandwiches", "people") is left out: "Already at 1".
function fewestReason(serves, { count, unit }, target) {
  const at = formatFraction(target) === '1' ? 'at' : 'below'; // a household of one small child eats 0.6 servings
  const label = unitLabel(serves, unit);
  const one = label.replace(/(?<=[^es])s$/i, '');
  return `Already ${at} 1${one !== label || count === 1 ? ` ${one}` : ''}`;
}

/** The control and (optionally) the scaled ingredient list as HTML. Pure: used by mount() and the tests. */
export function renderScale(recipe, factor = 1, { list = true, factors = DEFAULT_FACTORS, title = 'Scale amounts' } = {}) {
  const serves = parseServes(recipe.serves);
  const scaled = scaleRecipe(recipe, factor);
  const s = scaled.scale;
  const changed = scaled.components.reduce(
    (n, c) => n + c.ingredients.filter((i) => textChanged(i)).length,
    0,
  );
  let control;
  if (serves) {
    const target = serves.count * factor;
    control = `
      <span class="rbf-label">Makes</span>
      <span class="rbf-set">
      <button type="button" class="rbf-btn rbf-step" data-step="-1" aria-label="Fewer"${target <= 1 ? ' disabled' : ''}>−</button>
      <output class="rbf-target" data-target aria-live="polite">${esc(formatFraction(target))}</output>
      <span class="rbf-unit">${esc(unitLabel(recipe.serves, serves.unit))}</span>
      <button type="button" class="rbf-btn rbf-step" data-step="1" aria-label="More">+</button>
      </span>`;
  } else {
    control = `
      <span class="rbf-label">Amounts</span>
      <span class="rbf-set rbf-set-wrap">${factors.map((f) => `<button type="button" class="rbf-btn rbf-factor" data-factor="${f}" aria-pressed="${f === factor}">${esc(formatFactor(f))}</button>`).join('')}</span>`;
  }
  const note = factor === 1
    ? (serves ? 'Amounts as the creator gave them.' : 'Amounts as the creator gave them. This recipe doesn’t give a plain serving count, so scale it by a factor.')
    : `Scaled ${esc(formatFactor(factor))}: ${changed} ${changed === 1 ? 'amount' : 'amounts'} changed`
      + (s.kept ? `, ${s.kept} kept in the creator’s words` : '')
      + (s.unstated ? `, ${s.unstated} not given` : '')
      + '. Check anything marked “not scaled” yourself.';
  const comps = scaled.components.filter((c) => c.ingredients.length);
  return `
    <section class="rbf rbf-scale" aria-label="${esc(title)}" data-factor="${factor}">
      <div class="rbf-scale-ctl" role="group" aria-label="${esc(title)}">
        ${control}
        ${factor !== 1 ? '<button type="button" class="rbf-btn rbf-btn-quiet" data-reset>Original amounts</button>' : ''}
      </div>
      <p class="rbf-scale-note">${note}</p>
      ${list ? comps.map((c) => `
        ${comps.length > 1 ? `<h3>${esc(c.name)}</h3>` : ''}
        <ul class="rbf-scale-list">
          ${c.ingredients.map((i) => `<li><span class="rbf-item">${esc(i.item)}</span><span class="rbf-amts">${amountHtml(i, factor)}</span></li>`).join('')}
        </ul>`).join('') : ''}
    </section>`;
}

/**
 * Mount the scaler into `el`.
 * options: recipe (required), factor (default 1), list (default true: show the scaled ingredients),
 *          factors (choices when serves isn't a plain number), title, css (default true), onChange(factor, scaledRecipe),
 *          explainDisabled(btn, reason) (rb.explainDisabled: "Fewer" says why it is gray; without it, it is `disabled`).
 * Returns { getFactor, setFactor, getRecipe, update, destroy }.
 */
export function mount(el, options = {}) {
  let opts = { factor: 1, list: true, factors: DEFAULT_FACTORS, css: true, ...options };
  if (opts.css) ensureStylesheet(new URL('./scale.css', import.meta.url).href);
  let recipe = opts.recipe;
  let factor = validFactor(opts.factor) ? opts.factor : 1;

  const whyFewest = () => {
    const serves = parseServes(recipe.serves);
    return fewestReason(recipe.serves, serves, serves.count * factor);
  };
  const render = () => {
    el.innerHTML = renderScale(recipe, factor, opts);
    const fewer = opts.explainDisabled && el.querySelector('[data-step="-1"]');
    if (fewer?.disabled) {
      fewer.disabled = false;
      opts.explainDisabled(fewer, whyFewest());
    }
  };
  /**
   * After a change of factor: the controls stay and take the new values. A redraw would replace the live count, which
   * is then not announced, and the focused button, which is then read out again.
   */
  const repaint = () => {
    const ctl = el.querySelector('.rbf-scale-ctl');
    if (!ctl) return render();
    const draft = (el.ownerDocument ?? document).createElement('template');
    draft.innerHTML = renderScale(recipe, factor, opts);
    const next = draft.content.querySelector('.rbf-scale');
    const section = ctl.parentElement;
    section.dataset.factor = factor;
    const count = ctl.querySelector('[data-target]');
    if (count) {
      count.textContent = next.querySelector('[data-target]').textContent;
      const fewer = ctl.querySelector('[data-step="-1"]');
      const lowest = next.querySelector('[data-step="-1"]').disabled;
      if (opts.explainDisabled) opts.explainDisabled(fewer, lowest ? whyFewest() : null);
      else fewer.disabled = lowest;
    }
    for (const b of ctl.querySelectorAll('button[data-factor]')) b.setAttribute('aria-pressed', String(Number(b.dataset.factor) === factor));
    const reset = ctl.querySelector('[data-reset]');
    const nextReset = next.querySelector('[data-reset]');
    if (reset && !nextReset) {
      // It is about to go: its focus moves on to a control that stays.
      if (document.activeElement === reset) (ctl.querySelector('[data-step="1"]') ?? ctl.querySelector('button[data-factor="1"]'))?.focus();
      reset.remove();
    } else if (!reset && nextReset) ctl.append(nextReset);
    // The note and the list take no focus and are not live: drawn again.
    for (const old of [...section.children].slice(1)) old.remove();
    section.append(...[...next.children].slice(1));
  };
  const set = (next) => {
    if (!validFactor(next) || next === factor) return;
    factor = next;
    repaint();
    const scaled = scaleRecipe(recipe, factor);
    opts.onChange?.(factor, scaled);
    emit(el, SCALE_EVENT, { factor, recipe: scaled });
  };

  const onClick = (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      const serves = parseServes(recipe.serves);
      if (!serves) return;
      // Step from the target as shown (a household target of 2.6 goes to 3.6 or 1.6), not from a
      // rounded one; the rounding only absorbs float noise.
      const target = Math.max(1, Math.round((serves.count * factor + Number(step.dataset.step)) * 1e6) / 1e6);
      set(target / serves.count);
      // Safari gives a clicked button no focus.
      el.querySelector(`[data-step="${step.dataset.step}"]`)?.focus();
      return;
    }
    // Reset first: the section itself carries data-factor, so a factor lookup would find it before the button.
    if (e.target.closest('[data-reset]')) return set(1);
    const f = e.target.closest('button[data-factor]');
    if (f) return set(Number(f.dataset.factor));
  };

  el.addEventListener('click', onClick);
  render();

  return {
    getFactor: () => factor,
    setFactor: (f) => set(f),
    getRecipe: () => scaleRecipe(recipe, factor),
    update(next = {}) {
      opts = { ...opts, ...next };
      if (next.recipe) {
        recipe = next.recipe;
        factor = 1;
      }
      if (validFactor(next.factor)) factor = next.factor;
      render();
    },
    destroy() {
      el.removeEventListener('click', onClick);
      el.innerHTML = '';
    },
  };
}

function validFactor(f) {
  return typeof f === 'number' && Number.isFinite(f) && f > 0;
}
