// The "Today" card on Home (today.mjs), in the home-top mount point (docs/design/MOUNT-POINTS.md).
// The card leads the page when the week plan has a meal for today (or for any day). "Start cooking" opens that
// recipe's page and then its cook mode: the page owns cook mode, so this module clicks the page's own button.
// It works in the read-only static copy too: it only reads the stored plan.
import { mount as realMount } from './today.mjs';

// The module is only replaced by the tests (there is no DOM in node:test).
export function install(rb, { mountToday = realMount } = {}) {
  let card = null;
  let cookAfter = null; // the recipe id whose page, once drawn, gets "Start cooking" pressed

  const drop = () => {
    card?.destroy();
    card = null;
  };

  rb.on('view', ({ name, id, root }) => {
    if (name === 'recipe') {
      const wanted = cookAfter;
      cookAfter = null;
      if (wanted && wanted === id) (root ?? document).querySelector?.('#cook-open')?.click();
    } else {
      cookAfter = null;
    }
    drop();
    if (name !== 'home') return;
    const slot = rb.mount('home-top');
    if (!slot) return;
    card = mountToday(slot, {
      recipes: rb.recipes(),
      onStart: (recipeId) => {
        cookAfter = recipeId;
        rb.navigate(`#/r/${encodeURIComponent(recipeId)}`);
      },
    });
  });
}
