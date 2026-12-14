// The saved copy of the recipe list, for a weak signal (docs/design/DESIGN.md, States). DOM-free.
// The worker (public/sw.js) stamps every answer it stores with the `x-rb-saved` header. On the first load of a page,
// public/app.js asks the network and the saved copy and draws the copy when the network is silent for `ms`.
// reload() and the editor never use this: they always wait for the network.

/** The header the worker puts on an answer it stored. An answer that carries it is a saved copy. */
export const STAMP = 'x-rb-saved';
/** The header on the worker's empty stand-in, given when it has neither the network nor a stored copy. */
export const FALLBACK = 'x-rb-fallback';
/** How long the first load waits for the network before it draws the saved copy. */
export const WAIT_MS = 3000;
export const NEWER = 'Newer recipes have arrived.';

/**
 * Race the network against the clock. Resolves with `{ value, copy, later }`:
 *   fast network      { value, copy: null, later: null }
 *   slow, copy exists { value: <copy's value>, copy: <what saved() gave, minus value>, later: <the network's promise> }
 * `later` goes on: it resolves with the network's value, or rejects. With no copy the first load keeps waiting
 * for the network, as it does without offline use, and rejects when the network does.
 * `ask()` fetches from the network; `saved()` resolves `{ value, at }` or null (at = ISO time of the copy, or null).
 */
export function firstAnswer({ ask, saved, ms = WAIT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const network = Promise.resolve().then(ask);
    network.then((value) => {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      resolve({ value, copy: null, later: null });
    }, (error) => {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      reject(error);
    });
    timer = setTimer(async () => {
      if (settled) return;
      let copy = null;
      try {
        copy = await saved();
      } catch { /* no readable copy: go on waiting */ }
      if (settled || !copy) return;
      settled = true;
      resolve({ value: copy.value, copy: { at: copy.at ?? null }, later: network });
    }, ms);
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n) => String(n).padStart(2, '0');

/** "Saved copy from 9 December.", "Saved copy from today, 14:05." or, when the time is unknown, "Saved copy." */
export function savedLine(iso, now = new Date()) {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return 'Saved copy.';
  if (at.toDateString() === now.toDateString()) return `Saved copy from today, ${two(at.getHours())}:${two(at.getMinutes())}.`;
  const year = at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`;
  return `Saved copy from ${at.getDate()} ${MONTHS[at.getMonth()]}${year}.`;
}

/** True when two answers hold the same recipes, invalid files and queue. */
export function sameData(a, b) {
  const key = (d) => JSON.stringify([d?.recipes ?? [], d?.invalid ?? [], d?.queue ?? []]);
  return key(a) === key(b);
}

/**
 * What the headers of the recipes and queue answers say: `savedAt`, the stamp of either (the recipes one first) or null,
 * and `fallback`, true when either is the worker's empty stand-in. One stored answer makes the whole a saved copy.
 * Takes two `Headers`.
 */
export function answerMarks(recipes, queue) {
  return {
    savedAt: recipes.get(STAMP) ?? queue.get(STAMP),
    fallback: recipes.has(FALLBACK) || queue.has(FALLBACK),
  };
}

/**
 * For a page that has not drawn its recipes yet: throws when the recipes answer (its `Headers`) is the worker's empty
 * stand-in. With neither the network nor a saved copy, an empty bank would be a wrong answer: the page shows its load
 * error instead. The queue's stand-in alone is fine (an empty queue). Later loads use `keepOnScreen`.
 */
export function refuseStandIn(recipes) {
  if (recipes.has(FALLBACK)) throw new Error('no network and no saved copy');
}

/**
 * A later load (reload(), after boot), as fetchData gives it with `standIn: { recipes, queue }`: an answer that is the
 * worker's empty stand-in (no network, no stored copy) keeps what is on screen, so the bank is never emptied. Recipes
 * come from `shown`; a kept queue is left out (no `queue` key), so the page keeps its own, with any removal still
 * awaiting Undo. `savedAt` becomes 'unknown' when neither answer had a stamp, so the line says "Saved copy.". An answer
 * with no stand-in is returned as it is.
 */
export function keepOnScreen(fresh, shown) {
  const { recipes = false, queue = false } = fresh.standIn ?? {};
  if (!recipes && !queue) return fresh;
  const { queue: _, ...rest } = fresh;
  return {
    ...(queue ? rest : fresh),
    ...(recipes && { recipes: shown.recipes, invalid: shown.invalid }),
    // Only a kept recipes part makes the screen a saved copy: live recipes beside a kept queue are not labelled one.
    savedAt: recipes ? fresh.savedAt ?? 'unknown' : fresh.savedAt,
  };
}

/**
 * What the line does when the network's answer arrives after a saved copy was drawn: 'keep' when that answer is itself
 * stamped (the worker had no signal either and gave the stored copy again: nothing is newer) or is the worker's empty
 * stand-in (no signal and no copy: offering it would let Show empty the list), 'hide' when it holds the same content
 * as what is on screen, else 'offer' ("Newer recipes have arrived.").
 */
export function lateAction(fresh, shown) {
  if (fresh?.savedAt || fresh?.fallback) return 'keep';
  return sameData(fresh, shown) ? 'hide' : 'offer';
}
