// The saved copy of the recipe list, for a weak signal (docs/design/DESIGN.md, States). DOM-free.
// The worker (public/sw.js) stamps every answer it stores with the `x-rb-saved` header. On the first load of a page,
// public/app.js asks the network and the saved copy and draws the copy when the network is silent for `ms`.
// Once a list is on screen, only the server's own answer replaces it (drawAction). reload() never races, it waits for the
// network. The editor takes only the two marks, to refuse a stored copy.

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
 * error instead. The queue's stand-in alone is fine (an empty queue). Later loads use `drawAction`.
 */
export function refuseStandIn(recipes) {
  if (recipes.has(FALLBACK)) throw new Error('no network and no saved copy');
}

/** True when the server itself gave both lists: neither is a stored copy or the worker's empty stand-in (answerMarks). */
export const isLive = (answer) => !answer?.savedAt && !answer?.fallback;

/** When the server gave the recipes of an answer (ISO text): their stamp, else when they were asked for (`askedAt`, ms). */
export const readAt = (answer) => answer.savedAt ?? new Date(answer.askedAt).toISOString();

/**
 * What the page does with the answer to load number `mine`. `drawn` is the number of the latest load on screen, 0 for
 * none yet. A recipe that was saved counts as a load too: the screen has it, and what was asked for before it has not.
 *   'drop'  asked for before what is on screen: it changes nothing
 *   'draw'  the server's own answer, or the first one of the page, whatever it is
 *   'keep'  a stored copy or an empty stand-in: what is on screen stays, under the saved-copy line
 * So nothing on screen is emptied or rolled back, and no clock is asked which of two is newer.
 */
export function drawAction(mine, drawn, answer) {
  if (mine < drawn) return 'drop';
  return !drawn || isLive(answer) ? 'draw' : 'keep';
}

/**
 * What the line does when the network's answer arrives after a saved copy was drawn: 'keep' when that answer is itself
 * stamped (the worker had no signal either and gave the stored copy again: nothing is newer) or is the worker's empty
 * stand-in (no signal and no copy: offering it would let Show empty the list), 'hide' when it holds the same content
 * as what is on screen, else 'offer' ("Newer recipes have arrived.").
 * `shown` is the copy that was drawn, `queue` the queue on screen now. What the reader added or removed in between is
 * not in the answer, which was asked for before: it does not count as a difference.
 */
export function lateAction(fresh, shown, queue = shown?.queue ?? []) {
  if (!isLive(fresh)) return 'keep';
  const removed = without(shown?.queue, queue);
  const theirs = without(withAdded(fresh, shown?.queue, queue).queue, removed);
  return sameData({ ...fresh, queue: theirs }, { ...shown, queue }) ? 'hide' : 'offer';
}

/**
 * The queue to show after an answer was read: `theirs`, with the videos added on this page that the answer is too old
 * to have. `added` is a Map of id → `{ entry, at }` (`at`: when it was added, ms). `at` is when the answer was asked for,
 * null for a stored copy, which counts as too old. An answer asked for after the add settles it: the video is
 * in it, or was analyzed or removed since, so it is taken out of `added`.
 */
export function keepAdded(theirs, added, at) {
  const ids = new Set(theirs.map((q) => q.id));
  const kept = [];
  for (const [id, one] of added) {
    if (at != null && at > one.at) added.delete(id); // the same millisecond proves nothing
    else if (!ids.has(id)) kept.push(one.entry);
  }
  return [...theirs, ...kept];
}

/** The entries of `list` whose id is not in `other`. */
function without(list, other) {
  const ids = new Set((other ?? []).map((q) => q.id));
  return (list ?? []).filter((q) => !ids.has(q.id));
}

/**
 * The network's late answer as it may be drawn: with the entries the reader added since the saved copy was drawn, which
 * are on screen (`queue`) but not in the copy's queue (`drawn`). The answer was asked for before they were added, so it
 * can lack them. An entry removed since is left in: the page hides it (state.queue) and its Undo still needs it.
 */
export function withAdded(fresh, drawn, queue) {
  const theirs = fresh?.queue ?? [];
  return { ...fresh, queue: [...theirs, ...without(without(queue, drawn), theirs)] };
}
