// The line under the header that says the list on screen is a saved copy (lib/saved-copy.mjs, docs/design/DESIGN.md).
import { $, view } from './core.js';
import { savedLine, NEWER } from '/lib/saved-copy.mjs';

// The line is a status region that is always in the page, as #toast is: only its text changes, so a screen reader
// reads it out. Empty, it takes no room (styles.css, .saved-copy:empty).

/**
 * "Saved copy from 9 December." on every page, until the network answers or the reader reloads. `since`: how many recipes
 * in the list were saved after that copy.
 */
export function showSavedCopy(iso, since = 0) {
  const el = $('#saved-copy');
  if (!el) return;
  el.textContent = savedLine(iso, new Date(), since);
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
}

/** One sentence in the line for app updates, with a Dismiss button; '' clears it. */
export function showUpdateNote(text) {
  const el = $('#update-note');
  if (!el) return;
  if (!text) {
    el.replaceChildren();
    return;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-quiet';
  button.textContent = 'Dismiss';
  button.addEventListener('click', () => {
    el.replaceChildren();
    view?.focus({ preventScroll: true }); // the button that had the focus is gone
  });
  el.replaceChildren(text, ' ', button);
}

export function hideSavedCopy() {
  const el = $('#saved-copy');
  if (!el) return;
  el.replaceChildren();
}
