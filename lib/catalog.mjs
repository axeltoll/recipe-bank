// Read-only queries over recipes and queue entries: matching, counting, sorting and the plain-text
// exports (shopping list, analysis request). DOM-free; shared by the dashboard, feature modules and tests.
// Nothing here changes a recipe or invents data: a missing amount stays missing.

// Filtering itself (search, Has all / Has any, Without, tags, nutrition) lives in ./filter.mjs, the
// one implementation the dashboard, the feature modules and the tests share; the names below are
// the dashboard's names for it.

import { ingredientKeys } from './recipe.mjs';
import { plural } from './format.mjs';
import { videoKey } from './video.mjs';
import {
  searchText, matchesSearch, matchesIngredients, matchesFilter, keyCounts, tagCounts,
} from './filter.mjs';

export { ingredientKeys, searchText, keyCounts, tagCounts };

/** Total number of steps across all components. */
export const stepCount = (r) => (r.components ?? []).reduce((n, c) => n + (c.steps?.length ?? 0), 0);

/** Every word of `q` (separated by spaces or commas) must occur somewhere in the recipe's search text. Empty query matches. */
export const matchesQuery = (r, q) => matchesSearch(r, q);

/** mode 'all': the recipe has every selected key; 'any': at least one. No selection matches everything. */
export const matchesKeys = (r, keys, mode = 'all') => matchesIngredients(r, keys, mode);

/**
 * Recipes that pass the filter (lib/filter.mjs: q, keys, mode, without, tags, minProtein, maxCalories)
 * and every extra test (feature filters registered through rb.addFilter). Order is kept.
 * `extra` is a list of (recipe) => boolean.
 */
export function filterRecipes(recipes, filter = {}, extra = []) {
  return (recipes ?? []).filter((r) => matchesFilter(r, filter) && extra.every((test) => test(r)));
}

/** A new array: most recently analyzed first, then by title. */
export function sortRecipes(recipes) {
  return [...recipes].sort(
    (a, b) => String(b.analyzed ?? '').localeCompare(String(a.analyzed ?? '')) || String(a.title).localeCompare(String(b.title)),
  );
}

const MACROS = [
  ['calories', 'kcal', 'Calories'],
  ['protein_g', 'g', 'Protein'],
  ['carbs_g', 'g', 'Carbs'],
  ['fat_g', 'g', 'Fat'],
];

/** The macros a recipe states, in a fixed order: [{ id, value, unit, label }]. Empty when none are stated. */
export function macros(r) {
  const n = r?.nutrition;
  if (!n || typeof n !== 'object') return [];
  return MACROS.filter(([id]) => Number.isFinite(n[id])).map(([id, unit, label]) => ({ id, value: n[id], unit, label }));
}

/**
 * One-line macro summary for a card: calories and protein when stated, e.g.
 * { text: '517 kcal · 43 g protein', per: 'sub' }. null when neither is stated.
 */
export function cardMacros(r) {
  const parts = macros(r)
    .filter((m) => m.id === 'calories' || m.id === 'protein_g')
    .map((m) => (m.id === 'calories' ? `${m.value} kcal` : `${m.value} g protein`));
  if (!parts.length) return null;
  const per = typeof r.nutrition.per === 'string' && r.nutrition.per.trim() ? r.nutrition.per.trim() : null;
  return { text: parts.join(' · '), per };
}

/**
 * Ingredient keys to preview on a card: the ones that match the current selection first, then the rest,
 * cut to `limit`. Returns { shown: [{ key, hit }], more } where `more` counts the keys left out.
 */
export function previewKeys(r, selected = [], limit = 5) {
  const sel = new Set(selected);
  const keys = ingredientKeys(r);
  const ordered = [...keys.filter((k) => sel.has(k)), ...keys.filter((k) => !sel.has(k))];
  return {
    shown: ordered.slice(0, limit).map((key) => ({ key, hit: sel.has(key) })),
    more: Math.max(0, ordered.length - limit),
  };
}

/**
 * Every step of a recipe in cooking order, for cook mode:
 * [{ n, of, component, componentIndex, text, t }] where n counts from 1 across components and t may be null.
 */
export function flattenSteps(r) {
  const flat = [];
  (r.components ?? []).forEach((c, componentIndex) => {
    for (const s of c.steps ?? []) flat.push({ component: c.name, componentIndex, text: s.text, t: s.t ?? null });
  });
  return flat.map((s, i) => ({ n: i + 1, of: flat.length, ...s }));
}

const stepSays = (s) => JSON.stringify([s.component, s.text]);

/**
 * A name for each step of flattenSteps(), for what belongs to the step and not to its number: what the step says. Steps
 * that read the same are told apart by their place, which only counts while no step of the recipe changes, so that name
 * carries all of them. After an edit a name is either on the same step or on none.
 */
export function stepNames(r) {
  const says = flattenSteps(r).map(stepSays);
  return says.map((x, n) => (says.indexOf(x) === says.lastIndexOf(x) ? x : JSON.stringify([n, ...says])));
}

/** The place in flattenSteps() a cook has got to, in the form it is kept in: what every step before it said. */
export const saveStep = (steps, index) => steps.slice(0, index).map(stepSays);

/**
 * Where to go on in the recipe as it is now: after the steps that were done, as far as they are still the same ones in
 * the same order. From the first that differs a step can be new, so an edit can repeat a step but never skip one.
 * Anything that is not saveStep() output (the bare step number kept before) starts at the first step.
 */
export function resumeStep(steps, saved) {
  const done = Array.isArray(saved) ? saved : [];
  let n = 0;
  while (n < done.length && n < steps.length - 1 && done[n] === stepSays(steps[n])) n += 1;
  return n;
}

/** Plain-text shopping list for one recipe. Amounts are the creator's words; an unstated amount is left out. */
export function shoppingList(r) {
  const lines = [`${r.title}`];
  const parts = (r.components ?? []).filter((c) => c.ingredients?.length);
  for (const c of parts) {
    if ((r.components ?? []).length > 1) lines.push('', `${c.name}:`);
    for (const i of c.ingredients) lines.push(`- ${i.item}${i.amount ? `: ${i.amount}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * A copy of the recipe with the amounts the page shows: `shown` maps "<ci>.<ii>" to the text a feature put in
 * .ing-amt-text (serving scaling). The file is not changed, and an unstated amount never gets one.
 */
export function withShownAmounts(r, shown) {
  if (!shown?.size) return r;
  return {
    ...r,
    components: (r.components ?? []).map((c, ci) => ({
      ...c,
      ingredients: (c.ingredients ?? []).map((i, ii) => {
        const text = shown.get(`${ci}.${ii}`);
        return i.amount == null || typeof text !== 'string' || !text.trim() ? i : { ...i, amount: text.trim() };
      }),
    })),
  };
}

/** Each ingredient's "<ci>.<ii>" and what its row says: part, item, amount and note. In page order. */
const ingredientRows = (r) => (r.components ?? []).flatMap((c, ci) => (c.ingredients ?? []).map((i, ii) =>
  ({ key: `${ci}.${ii}`, says: JSON.stringify([c.name, i.item, i.amount ?? null, i.note || null]) })));

/**
 * Ticked ingredients ("<ci>.<ii>" keys) in the form they are kept in. A place in the list means nothing once the
 * recipe is edited, so what every row said goes with it: { rows, ticked: places in rows }. readTicks() reads it.
 */
export function saveTicks(r, keys) {
  const rows = ingredientRows(r);
  return {
    rows: rows.map((x) => x.says),
    ticked: [...keys].map((key) => rows.findIndex((x) => x.key === key)).filter((n) => n >= 0),
  };
}

/**
 * The Set of "<ci>.<ii>" keys ticked in `r` as it is now. While every row reads as it did, the ticks stay where they
 * were. After an edit a tick goes with its row, when exactly one row said that then and exactly one does now; any
 * other tick is dropped, because a missing tick costs a look and a wrong one an ingredient. Anything that is not
 * saveTicks() output (the bare list of places kept before) reads as nothing ticked.
 */
export function readTicks(r, saved) {
  const then = Array.isArray(saved?.rows) ? saved.rows : [];
  const rows = ingredientRows(r);
  const now = rows.map((x) => x.says);
  const unedited = then.length === now.length && now.every((says, n) => says === then[n]);
  const once = (list, says) => list.filter((x) => x === says).length === 1;
  const keys = new Set();
  for (const n of Array.isArray(saved?.ticked) ? saved.ticked : []) {
    const at = unedited ? n : once(then, then[n]) && once(now, then[n]) ? now.indexOf(then[n]) : -1;
    const key = rows[at]?.key;
    if (key) keys.add(key);
  }
  return keys;
}

/** The message that asks an analysis agent to write up a queued video. */
export function analysisRequest(x) {
  return [
    `Recipe Bank: analyze this video → ${x.video.url}`,
    // A web page was opted in by hand; say so, so the opt-in survives the handoff (docs/PLATFORMS.md).
    x.video.platform === 'web' ? 'Source: a web page (platform "web"); check that it holds a recipe video.' : null,
    x.note ? `Note: ${x.note}` : null,
    `Write recipes/<slug>.json (contract: CLAUDE.md) and run npm run validate.`,
  ].filter(Boolean).join('\n');
}

const QUEUE_STATES = {
  queued: { label: 'Queued', tone: 'info', stage: 0 },
  analyzing: { label: 'Being analysed', tone: 'info', stage: 1 },
  done: { label: 'Recipe ready', tone: 'ok', stage: 2 },
  failed: { label: 'Could not be analysed', tone: 'danger', stage: 1 },
};

/** Label, colour tone and progress stage (0 queued, 1 analysis, 2 ready) for a queue status. Unknown reads as queued. */
export const queueState = (status) => QUEUE_STATES[status] ?? QUEUE_STATES.queued;

/**
 * Queue entries still waiting (everything except `done`), for the queue list. With `{ failed: false }` a failed
 * entry is left out too: the videos still to be analyzed, for the "in the queue" count. An unknown status reads as
 * queued (queueState), so it counts.
 */
export const waiting = (queue, { failed = true } = {}) =>
  (queue ?? []).filter((x) => x.status !== 'done' && (failed || x.status !== 'failed'));

/** The recipe written from the same video as a queue entry, or undefined. */
export function recipeForVideo(recipes, video) {
  const key = videoKey(video);
  return key ? recipes.find((r) => videoKey(r.video) === key) : undefined;
}

/** The first reason a recipe file could not be read, on one short line. `x` is an entry of the API's `invalid`. */
export function brokenReason(x) {
  const said = String(x?.errors?.[0] ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').replace(/^(\S+) is required$/, '$1 is missing');
  if (!said) return 'the reason is not known';
  return said.length > 160 ? `${said.slice(0, 159)}…` : said;
}

/** "1 recipe file could not be read: soup.json (title is missing)." At most `limit` files are named; '' for none. */
export function brokenFilesLine(invalid, limit = 3) {
  const total = invalid?.length ?? 0;
  if (!total) return '';
  const named = invalid.slice(0, limit).map((x) => `${x.file} (${brokenReason(x)})`).join(', ');
  const rest = total > limit ? ` and ${total - limit} more. Run npm run validate for the full list.` : '.';
  return `${plural(total, 'recipe file')} could not be read: ${named}${rest}`;
}
