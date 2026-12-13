// The line under the header that says the list on screen is a saved copy (lib/saved-copy.mjs, docs/design/DESIGN.md).
import { $ } from './core.js';
import { savedLine, NEWER } from '/lib/saved-copy.mjs';

/** "Saved copy from 9 December." on every page, until the network answers or the reader reloads. */
export function showSavedCopy(iso) {
  const el = $('#saved-copy');
  if (!el) return;
  el.textContent = savedLine(iso);
  el.hidden = false;
}

/** "Newer recipes have arrived." with a Show button. Nothing is redrawn until the reader presses it. */
export function offerNewer(onShow) {
  const el = $('#saved-copy');
  if (!el) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-quiet';
  button.textContent = 'Show';
  button.addEventListener('click', () => {
    hideSavedCopy();
    onShow();
  });
  el.replaceChildren(NEWER, ' ', button);
  el.hidden = false;
}

export function hideSavedCopy() {
  const el = $('#saved-copy');
  if (!el) return;
  el.hidden = true;
  el.replaceChildren();
}
