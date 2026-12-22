// Week plan and the combined shopping list (week-plan.mjs, shopping-list.mjs).
//   #/plan                 the week on one side, the shopping list for it on the other; with a household profile,
//                          a choice above the list between the creator's amounts and the amounts to buy (PURCHASE.md)
//   card-actions slot      "Add to week" on every recipe card
//   recipe-actions slot    "Add to week" on the recipe page
// Both modules keep their own storage and follow each other through the rb:plan-change event.
import { mount as realMountWeek, addRecipeToWeek, readPlan } from './week-plan.mjs';
import { mount as realMountShop } from './shopping-list.mjs';
import { householdTarget } from './household-target.js';
import { formatServings } from '../../lib/household.mjs';

const ROUTE = 'plan';
// Which amounts the shopping list shows when a household is set up: 'creator' (the default) or 'household'.
const AMOUNTS_KEY = 'rb:plan-amounts';

// The shopping list says a saved "feeds 7, your number" through this page's own status line, outside the list's mount
// point: the list redraws all of its markup, and a live region that is drawn again is not read out (DESIGN.md). The
// line is emptied and the words go in 50 ms later, as ui/press.js announce() does, so the same words are said again.
function sayIn(line) {
  let timer = null;
  return (words) => {
    if (!line) return;
    clearTimeout(timer);
    line.textContent = '';
    timer = setTimeout(() => { line.textContent = words; }, 50);
  };
}

// The modules are only replaced by the tests (there is no DOM in node:test).
export function install(rb, { mountWeek = realMountWeek, mountShop = realMountShop } = {}) {
  let parts = [];
  // A convenience: a store that fails (or holds something else) means the creator's amounts, and a lost write is fine.
  const storedHousehold = () => {
    try {
      return rb.store.get(AMOUNTS_KEY, 'creator') === 'household';
    } catch {
      return false;
    }
  };
  const storeChoice = (household) => {
    try {
      rb.store.set(AMOUNTS_KEY, household ? 'household' : 'creator');
    } catch { /* storage unavailable */ }
  };
  const unmount = () => {
    for (const p of parts) p.destroy();
    parts = [];
  };

  // "Add to week" puts the recipe on the "any day" slot. The toast says what the stored plan now holds:
  // nothing new when it was already there, and a warning when the browser did not keep it.
  const add = (id) => {
    const r = rb.recipe(id);
    if (!r) return;
    const planned = () => readPlan().items.some((it) => it.recipe === id && it.day === null);
    if (planned()) {
      rb.toast(`Already in this week: ${r.title}`);
      return;
    }
    addRecipeToWeek(id);
    rb.toast(planned() ? `Added to this week: ${r.title}` : 'Could not add it: this browser is not saving the week plan');
  };

  rb.addRoute(ROUTE, {
    label: 'Week plan',
    title: 'Week plan',
    layout: 'list',
    render(root) {
      unmount();
      const target = householdTarget();
      let household = Boolean(target) && storedHousehold();
      root.innerHTML = `
        <div class="feature-page">
          <header class="feature-head">
            <h1>This week</h1>
            <p>Plan recipes for the days of the week; the shopping list puts the same ingredients together and keeps
              every amount in the creator's own words${target ? ', or works out how much to buy for your household' : ''}.</p>
            ${target
              ? `<p class="feature-note">Your household: ${rb.esc(target.description)}, about ${rb.esc(formatServings(target.servings, 'adult-equivalent serving'))}
                  per meal. <a href="#/household">Change</a></p>`
              : '<p class="feature-note">Tip: set up your <a href="#/household">household</a> to see how many servings a meal needs and how much to buy.</p>'}
          </header>
          <div class="feature-cols">
            <div data-part="week"></div>
            <div data-part="shop">
              ${target
                ? `<div class="segmented plan-amounts" role="group" aria-label="Amounts in the shopping list" data-amounts-choice>
                    <button type="button" data-amounts="creator" aria-pressed="${!household}">Creator's amounts</button>
                    <button type="button" data-amounts="household" aria-pressed="${household}">For your household</button>
                  </div>`
                : ''}
              <p class="sr-only" role="status" data-shop-said></p>
              <div data-part="list"></div>
            </div>
          </div>
        </div>`;
      const recipes = rb.recipes();
      // One at a time, so a part that fails to mount still leaves the ones before it to unmount().
      parts.push(mountWeek(root.querySelector('[data-part="week"]'), { recipes, undoToast: rb.undoToast }));
      const shop = mountShop(root.querySelector('[data-part="list"]'), { recipes, household, copyButton: rb.copyButton, undoToast: rb.undoToast, announce: sayIn(root.querySelector('[data-shop-said]')) });
      parts.push(shop);

      // The two-way choice: the module's purchase option on or off, remembered for the next visit.
      const choice = root.querySelector('[data-amounts-choice]');
      if (!choice) return;
      const onChoice = (e) => {
        const btn = e.target.closest?.('[data-amounts]');
        const next = btn?.dataset.amounts === 'household';
        if (!btn || next === household) return;
        household = next;
        for (const b of choice.querySelectorAll('[data-amounts]')) b.setAttribute('aria-pressed', String(b === btn));
        storeChoice(household);
        shop.update({ household });
      };
      choice.addEventListener('click', onChoice);
      parts.push({ destroy: () => choice.removeEventListener('click', onChoice) });
    },
  });

  rb.on('view', ({ name, recipe }) => {
    if (name !== ROUTE) unmount();
    if (name === 'recipe' && recipe) {
      const slot = rb.mount('recipe-actions');
      slot?.insertAdjacentHTML('beforeend',
        `<button type="button" class="btn" data-plan-add="${rb.esc(recipe.id)}">${rb.icon('week')}<span class="label-wide">Add to week</span></button>`);
    }
  });

  rb.on('grid', ({ root }) => {
    // On a card the button is the icon alone (the card is small); its name carries the recipe's title. The titles are
    // in a Map: rb.recipe() goes through the bank, and this runs for every card on every letter of a search.
    const titles = new Map(rb.recipes().map((r) => [r.id, r.title]));
    for (const slot of rb.mounts('card-actions', root)) {
      const title = titles.get(slot.dataset.recipeId);
      slot.insertAdjacentHTML('beforeend',
        `<button type="button" class="btn btn-quiet" data-plan-add="${rb.esc(slot.dataset.recipeId)}">${rb.icon('week')}<span class="sr-only">Add to week${title ? `: ${rb.esc(title)}` : ''}</span></button>`);
    }
  });

  // One delegated listener for every "Add to week" button the two slots render.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-plan-add]');
    if (btn) add(btn.dataset.planAdd);
  });
}
