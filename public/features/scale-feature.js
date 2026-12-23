// Serving scaling on the recipe page (scale.mjs) through the recipe-scaling mount and the .ing-amt hooks
// (docs/design/MOUNT-POINTS.md). The control sits above the ingredient list; scaled amounts replace the text of
// .ing-amt-text and, when the text changes, are marked data-scaled="true". Amounts in words and rates keep the
// creator's words, and while the factor is not 1 they also show amountHtml's "not scaled" label; data-amount is never
// changed.
// With a saved household profile there is one more button: scale to the household's servings per meal. A recipe without a
// plain serving count uses the number the reader typed for it under the shopping list ("feeds 7 (your number)"); without
// one, a line says where to type it.
import { mount as mountScale } from './scale.mjs';
import { spokenUnits } from '../../lib/units.mjs';
import { readEstimates } from './shopping-list.mjs';
import { YOURS_SOURCE, formatEstimate, householdFactor } from '../../lib/purchase.mjs';
import { householdTarget } from './household-target.js';
import { formatServings } from '../../lib/household.mjs';

/** Show a scaled recipe's amounts in the page's ingredient list, or (scaled = null) restore the creator's words. */
export function applyAmounts(root, scaled) {
  const factor = scaled?.scale?.factor;
  const marking = typeof factor === 'number' && factor !== 1;
  for (const span of root.querySelectorAll('.ing-amt[data-ci][data-ii]')) {
    const ing = scaled?.components?.[Number(span.dataset.ci)]?.ingredients?.[Number(span.dataset.ii)];
    const text = span.querySelector('.ing-amt-text');
    if (!text) continue;
    const show = (amount) => {
      text.textContent = amount;
      const said = span.querySelector('.ing-amt-said'); // the same amount for a screen reader
      if (said) said.textContent = spokenUnits(amount);
    };
    // scaleAmount reports scaled when rounding prints the same text ("1 cup" × 6.1/6). The flag stays
    // for the purchase list; the page marks a row only when the amount the reader sees has changed.
    if (ing?.scaled && ing.amount !== ing.originalAmount) {
      show(ing.amount);
      span.dataset.scaled = 'true';
    } else if (span.dataset.scaled) {
      show(span.dataset.amount || 'amount not given');
      delete span.dataset.scaled;
    }
    // The same words amountHtml uses, so a kept amount is marked wherever the list is the page's or cook mode's.
    const why = marking && (ing?.scaleReason === 'words' || ing?.scaleReason === 'per-unit')
      ? (ing.scaleReason === 'per-unit' ? 'already per person or per item' : 'given in words')
      : '';
    const note = span.querySelector('[data-not-scaled]');
    if (why) {
      const el = note ?? (span.ownerDocument ?? root.ownerDocument ?? document).createElement('span');
      el.className = 'rbf-orig';
      el.dataset.notScaled = '';
      el.textContent = `not scaled (${why})`;
      if (!note) span.append(el);
    } else if (note) {
      note.remove();
    }
  }
}

export function install(rb) {
  let scaler = null;
  let pageRoot = null;
  let cookRoot = null;

  const paint = (root) => {
    if (!root || !scaler) return;
    applyAmounts(root, scaler.getFactor() === 1 ? null : scaler.getRecipe());
  };

  rb.on('view', ({ name, recipe, root }) => {
    scaler?.destroy();
    scaler = null;
    pageRoot = null;
    cookRoot = null;
    if (name !== 'recipe' || !recipe) return;
    const slot = rb.mount('recipe-scaling');
    if (!slot) return;
    pageRoot = root;
    const target = householdTarget();
    // Null for "about 12 nuggets" (items) and for no count at all, unless the reader typed how many it feeds.
    const household = target ? householdFactor(recipe, target.servings, readEstimates()) : null;
    const servings = target ? formatServings(target.servings) : '';
    slot.innerHTML = `<div data-scale></div>${household
      ? `<p class="scale-household">Your household eats about ${rb.esc(servings)} per meal.${household.estimate ? ` This recipe feeds ${rb.esc(formatEstimate(household.estimate))} ${rb.esc(YOURS_SOURCE)}.` : ''}
          <button type="button" class="btn btn-quiet" data-scale-household>Scale to ${rb.esc(formatServings(target.servings, null))}</button></p>`
      : target
        ? `<p class="scale-household"><span>To scale this to your household, put it in your week and type how many it feeds on the <a href="#/plan">Plan page</a>, under For your household.</span></p>`
        : ''}`;
    scaler = mountScale(slot.querySelector('[data-scale]'), {
      recipe,
      list: false, // the page's own ingredient list shows the amounts
      explainDisabled: rb.explainDisabled,
      onChange: () => {
        paint(pageRoot);
        paint(cookRoot);
      },
    });
    slot.querySelector('[data-scale-household]')?.addEventListener('click', () => scaler?.setFactor(household.factor));
  });

  rb.on('cook', ({ open, root }) => {
    cookRoot = open ? root : null;
    if (open) paint(root);
  });
}
