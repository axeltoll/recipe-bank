// The saved copy of the recipe list, for a weak signal (docs/design/DESIGN.md, States). DOM-free.
// The worker (public/sw.js) stamps every answer it stores with the `x-rb-saved` header. On the first load of a page,
// public/app.js asks the network and the saved copy and draws the copy when the network is silent for `ms`.
// reload() never races: it waits for the network, and keeps what is on screen when all it gets is the worker's empty
// stand-in or an older stored copy (keepOnScreen, nextLiveAt). The editor takes only the two marks, to refuse a stored copy.
// createSaves() keeps the recipes this browser saved after that copy was stored, so the copy never hides them.
import { plural } from './format.mjs';
import { validateRecipe } from './recipe.mjs';
import { videoKey } from './video.mjs';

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

/**
 * "Saved copy from 9 December.", "Saved copy from today, 14:05." or, when the time is unknown, "Saved copy." With
 * `since`, the number of recipes on screen that were saved after the copy: "…, with 1 recipe saved since."
 */
export function savedLine(iso, now = new Date(), since = 0) {
  const end = since > 0 ? `, with ${plural(since, 'recipe')} saved since.` : '.';
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return `Saved copy${end}`;
  if (at.toDateString() === now.toDateString()) return `Saved copy from today, ${two(at.getHours())}:${two(at.getMinutes())}${end}`;
  const year = at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`;
  return `Saved copy from ${at.getDate()} ${MONTHS[at.getMonth()]}${year}${end}`;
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

/** The time of a stamp in ms; null when it is unknown: 'unknown', or still to come (stored while the clock ran ahead). */
function stampTime(stamp, now) {
  const t = Date.parse(stamp);
  return Number.isNaN(t) || t > now ? null : t;
}

/** True when a stored copy's stamp is older than `at` (ms): a stamp of unknown time counts as older. */
function olderThan(stamp, at, now) {
  if (!stamp || at == null) return false;
  const t = stampTime(stamp, now);
  return t == null || t < at;
}

/**
 * A later load (reload(), after boot), as fetchData gives it with `standIn` and `stamps` (`{ recipes, queue }` each).
 * A part keeps what is on screen when its answer is the worker's empty stand-in (no network, no stored copy), or a
 * stored copy older than the screen's own data: `liveAt` (`{ recipes, queue }`, ms, from nextLiveAt) says when the
 * page last read that part live. So nothing on screen is emptied or rolled back by an old copy; a newer copy is drawn.
 * Kept recipes come from `shown`; a kept queue is left out (no `queue` key), so the page keeps its own, with any removal
 * still awaiting Undo. The result says which parts were kept (`kept`). Only kept recipes make the line a saved copy:
 * it gives the time of the screen's recipes, else 'unknown' ("Saved copy.").
 * When only the queue is kept, the line follows the recipes' own stamp, not the one of the queue that is not drawn.
 * `overtaken`: a load asked for later is on screen already. Then a live answer is held to the same rule, by the time it
 * was asked: it is drawn only where it is newer than the screen (the later load got an old copy).
 * An answer that keeps nothing is returned as it is.
 */
export function keepOnScreen(fresh, shown, liveAt = {}, overtaken = false, now = Date.now()) {
  const times = nextLiveAt(fresh, {}, now);
  const keeps = (part) => Boolean(fresh.standIn?.[part]) || olderThan(fresh.stamps?.[part], liveAt[part], now)
    || (overtaken && liveAt[part] != null && !(times[part] > liveAt[part]));
  const recipes = keeps('recipes');
  const queue = keeps('queue');
  if (!recipes && !queue) return fresh;
  const { queue: _, ...rest } = fresh;
  const screenAt = liveAt.recipes == null ? null : new Date(liveAt.recipes).toISOString();
  return {
    ...(queue ? rest : fresh),
    ...(recipes && { recipes: shown.recipes, invalid: shown.invalid }),
    // Only a kept recipes part makes the screen a saved copy: live recipes beside a kept queue are not labelled one.
    savedAt: recipes ? screenAt ?? 'unknown' : fresh.stamps?.recipes ?? null,
    kept: { recipes, queue },
  };
}

/**
 * When each part on screen was last read live, after `drawn` was drawn: `{ recipes, queue }` in ms, null when unknown.
 * A part read live takes the time it was asked (`askedAt`); a stored copy drawn takes its stamp (null when the stamp
 * is 'unknown' or still to come); a part kept on screen (keepOnScreen) keeps its time from `before`; anything else (a
 * copy without a stamp, an empty stand-in drawn before boot) is unknown.
 */
export function nextLiveAt(drawn, before = {}, now = Date.now()) {
  const part = (name) => {
    if (drawn.kept?.[name]) return before[name] ?? null;
    if (drawn.standIn?.[name]) return null;
    const stamp = drawn.stamps?.[name];
    if (stamp) return stampTime(stamp, now);
    return drawn.askedAt ?? null;
  };
  return { recipes: part('recipes'), queue: part('queue') };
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
  if (fresh?.savedAt || fresh?.fallback) return 'keep';
  const removed = without(shown?.queue, queue);
  const theirs = without(withAdded(fresh, shown?.queue, queue).queue, removed);
  return sameData({ ...fresh, queue: theirs }, { ...shown, queue }) ? 'hide' : 'offer';
}

/**
 * The queue to show after an answer was read: `theirs`, with the videos added on this page that the answer is too old
 * to have. `added` is a Map of id → `{ entry, at }` (`at`: when it was added, ms). `at` is the time the answer speaks for
 * (nextLiveAt), null when unknown, which counts as too old. An answer asked for after the add settles it: the video is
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

const SAVES_KEY = 'rb:confirmed-saves';
const SETTLED_KEY = 'rb:saves-settled';
const MAX_SAVES = 200; // one full pack (MAX_PACK_RECIPES in lib/pack.mjs)

/** The saves in `list` that can be trusted: a valid recipe and a time that is not still to come; the last one per id. */
function readSaves(list, now) {
  const byId = new Map();
  for (const save of Array.isArray(list) ? list : []) {
    const { at, recipe } = save ?? {};
    if (!Number.isFinite(at) || at > now || !recipe || typeof recipe !== 'object') continue;
    if (validateRecipe(recipe, recipe.id).length) continue;
    if (!(byId.get(recipe.id)?.at > at)) byId.set(recipe.id, { at, recipe });
  }
  return [...byId.values()].sort((a, b) => a.at - b.at).slice(-MAX_SAVES);
}

/** `data` with the saved recipes in it, each where the server lists it (by file name), as the server would answer now. */
function withSaves(data, saves) {
  const ids = new Set(saves.map(({ recipe }) => recipe.id));
  const files = new Set([...ids].map((id) => `${id}.json`));
  const videos = new Set(saves.map(({ recipe }) => videoKey(recipe.video)));
  const recipes = data.recipes.filter((r) => !ids.has(r.id));
  for (const { recipe } of saves) {
    const next = recipes.findIndex((r) => `${r.id}.json` > `${recipe.id}.json`);
    recipes.splice(next < 0 ? recipes.length : next, 0, recipe);
  }
  return {
    ...data,
    recipes,
    invalid: (data.invalid ?? []).filter((x) => !files.has(x.file)),
    // No `queue` key stays none: the page keeps its own (keepOnScreen).
    ...(data.queue && { queue: data.queue.filter((q) => !videos.has(videoKey(q.video))) }),
  };
}

/**
 * The recipes the server confirmed as saved, kept until an answer from after the save is drawn. Without a network the
 * worker gives the copy it stored before the save: `onto()` puts the recipe into it. In memory and in `store` (get, set
 * and remove, never throwing), so it survives a page load; what could not be stored stays in the memory of this page.
 * The time of the newest answer drawn is stored too: it settles the saves up to then in every tab. A save that is
 * missing in the store means nothing, it may not have fitted.
 *   confirm(recipe)  the server's answer to a save; a list of recipes for an import. Gives back a list of those that are recipes
 *   onto(data, before)  an answer, with `askedAt` or `stamps`, plus the saves made after it; `before` as in nextLiveAt, for
 *                    a part kept on screen. It forgets nothing: an answer may be offered and never drawn
 *   applied(at)      an answer from `at` is on screen (ms; null: unknown). The saves up to then are forgotten: from now on
 *                    the server's word counts, also when a recipe was deleted. A time still to come counts as unknown
 *   since(at, shown)  how many of the recipes in `shown` are saves newer than `at`, with the text that was saved
 */
export function createSaves({ store, now = Date.now }) {
  let memory = [];
  let settled = -Infinity; // the time of the newest answer that any page has drawn, as far as this one knows
  const newer = (at) => memory.filter((save) => at == null || at > now() || save.at > at);
  const write = () => {
    if (!memory.length) {
      store.remove(SAVES_KEY);
      return;
    }
    store.set(SAVES_KEY, memory);
    const texts = new Set(memory.map((save) => JSON.stringify(save)));
    const inStore = [store.get(SAVES_KEY, [])].flat();
    const good = inStore.filter((save) => texts.has(JSON.stringify(save)));
    // It did not fit, so the list from before is still there. What is good in it stays; an older text of a recipe goes.
    if (good.length === inStore.length) return;
    if (good.length) store.set(SAVES_KEY, good); // shorter, so it fits
    if (JSON.stringify(store.get(SAVES_KEY, [])) !== JSON.stringify(good)) store.remove(SAVES_KEY); // it takes nothing at all
  };
  const read = () => {
    const at = store.get(SETTLED_KEY, null);
    if (Number.isFinite(at)) settled = Math.max(settled, at);
    if (settled > now()) { // the clock was set back: it would settle the saves made from here on
      settled = -Infinity;
      store.remove(SETTLED_KEY);
    }
    const valid = (list) => readSaves(list, now()).filter((save) => save.at > settled);
    const kept = [store.get(SAVES_KEY, [])].flat();
    memory = valid([...memory, ...kept]);
    // What cannot be trusted now goes for good: a save from a clock that ran ahead would count once that time arrives.
    if (valid(kept).length < kept.length) write();
  };
  return {
    confirm(recipes) {
      const at = now();
      const saved = readSaves([recipes].flat().map((recipe) => ({ at, recipe })), at);
      if (!saved.length) return [];
      read();
      // Last in the list: it wins over a save of the same recipe in the same millisecond.
      memory = readSaves([...memory, ...saved], at);
      write();
      return saved.map((save) => save.recipe);
    },
    onto(data, before) {
      read();
      const saves = newer(nextLiveAt(data, before, now()).recipes);
      return saves.length ? withSaves(data, saves) : data;
    },
    applied(at) {
      read();
      if (at == null || at > now() || at <= settled) return;
      settled = at;
      const left = newer(at);
      if (left.length < memory.length) {
        memory = left;
        write();
      }
      store.set(SETTLED_KEY, at);
    },
    since(at, shown) {
      const texts = new Map(shown.map((recipe) => [recipe.id, recipe]));
      return newer(at).filter(({ recipe }) => JSON.stringify(texts.get(recipe.id)) === JSON.stringify(recipe)).length;
    },
  };
}
