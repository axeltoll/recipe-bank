// Week plan and combined shopping list. Pure functions, no DOM and no storage:
// shared by the browser (served at /lib/plan.mjs) and the tests.
//
// A plan is { version: 1, items: [{ recipe: '<recipe id>', day: 'mon' … 'sun' | null, id?: '<meal id>' }] }.
// The same recipe may be planned on several days (cook it twice); a (recipe, day)
// pair appears at most once. day null means "this week, any day". Every meal added since ticks went by meal has an
// id, which stays with it when it moves to another day; an older meal has none and counts as `<recipe>|<day>`.
//
// The shopping list merges ingredients by their filter `key` and keeps every amount
// in the creator's own words: amounts are listed per recipe, never added up.

import { stem } from './words.mjs';

export const PLAN_VERSION = 1;
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_LABELS = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};
export const ANY_DAY_LABEL = 'Any day';

const isDay = (d) => DAYS.includes(d);
const isId = (v) => typeof v === 'string' && v.trim().length > 0;
// A meal id made here, or the `<recipe>|<day>` an older meal is known by (moveInPlan writes that one into the meal).
const MADE_ID = /^[a-z0-9]{1,40}$/;
const OLD_ID = /^.{1,200}\|(?:mon|tue|wed|thu|fri|sat|sun|any)$/s;
const isMealId = (v) => typeof v === 'string' && (MADE_ID.test(v) || OLD_ID.test(v));

/** The id of a planned meal: its own, or `<recipe>|<day>` (`any` for no day) for a meal planned before ids. */
export function mealId(item) {
  return isMealId(item?.id) ? item.id : `${item?.recipe}|${item?.day ?? 'any'}`;
}

/** A new meal id: time and chance, lowercase letters and digits. */
export function newMealId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.slice(0, 40);
}

export function emptyPlan() {
  return { version: PLAN_VERSION, items: [] };
}

/**
 * Turn anything (a stored plan, a hand-edited value, garbage) into a valid plan.
 * Drops malformed items and duplicates; when `knownIds` is given, also drops items
 * whose recipe is no longer in the bank. Also accepts a bare array of recipe ids.
 */
export function normalizePlan(raw, knownIds = null) {
  const known = knownIds ? new Set(knownIds) : null;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  const items = [];
  const seen = new Set();
  for (const it of list) {
    const recipe = typeof it === 'string' ? it : it?.recipe;
    if (!isId(recipe)) continue;
    if (known && !known.has(recipe)) continue;
    const day = isDay(it?.day) ? it.day : null;
    const k = `${recipe}\u0000${day}`;
    if (seen.has(k)) continue;
    seen.add(k);
    items.push(isMealId(it?.id) ? { recipe, day, id: it.id } : { recipe, day });
  }
  return { version: PLAN_VERSION, items: sortItems(items) };
}

const dayRank = (d) => (d == null ? DAYS.length : DAYS.indexOf(d));
// Stable order: Monday first, "any day" last; insertion order within a day.
function sortItems(items) {
  return items
    .map((it, i) => [it, i])
    .sort((a, b) => dayRank(a[0].day) - dayRank(b[0].day) || a[1] - b[1])
    .map(([it]) => it);
}

/**
 * Add a recipe on a day (or any day) as a new meal with an id of its own. Adding the same pair twice is a no-op.
 * `makeId` makes the id (tests pass their own); one that is already in the plan is not used again.
 */
export function addToPlan(plan, recipeId, day = null, makeId = newMealId) {
  if (!isId(recipeId)) throw new TypeError('recipeId must be a non-empty string');
  if (day != null && !isDay(day)) throw new RangeError(`day must be one of ${DAYS.join(', ')} or null`);
  const p = normalizePlan(plan);
  if (p.items.some((it) => it.recipe === recipeId && it.day === day)) return p;
  const taken = new Set(p.items.map(mealId));
  let id = makeId();
  for (let n = 0; (!isMealId(id) || taken.has(id)) && n < 20; n++) id = newMealId();
  if (!isMealId(id) || taken.has(id)) throw new Error('could not make a meal id');
  return { version: PLAN_VERSION, items: sortItems([...p.items, { recipe: recipeId, day, id }]) };
}

/**
 * Remove a recipe from one day (day given, null = the "any day" slot)
 * or from the whole week (day omitted).
 */
export function removeFromPlan(plan, recipeId, day) {
  const p = normalizePlan(plan);
  const all = day === undefined;
  return { version: PLAN_VERSION, items: p.items.filter((it) => !(it.recipe === recipeId && (all || it.day === (day ?? null)))) };
}

/**
 * Move a planned recipe to another day. Merges if it is already planned there. The meal keeps its id (a meal without
 * one is given `<recipe>|<old day>` first), so what was bought for it stays bought.
 */
export function moveInPlan(plan, recipeId, fromDay, toDay) {
  if (toDay != null && !isDay(toDay)) throw new RangeError(`day must be one of ${DAYS.join(', ')} or null`);
  const p = normalizePlan(plan);
  const from = fromDay ?? null;
  const to = toDay ?? null;
  const meal = p.items.find((it) => it.recipe === recipeId && it.day === from);
  if (!meal) return p;
  if (from === to) return p;
  const rest = removeFromPlan(p, recipeId, from);
  if (rest.items.some((it) => it.recipe === recipeId && it.day === to)) return rest;
  return { version: PLAN_VERSION, items: sortItems([...rest.items, { recipe: recipeId, day: to, id: mealId(meal) }]) };
}

/**
 * Undo one change to a list without losing what happened since. `before` and `after` are the list around the change,
 * `now` is the list as it is today. What the change took out is back in its old place and what it put in is gone;
 * everything added, moved or removed since stays as it is.
 */
export function undoListChange(now, before, after, keyOf = (x) => x) {
  const keys = (list) => new Set(list.map(keyOf));
  const [inNow, inBefore, inAfter] = [now, before, after].map(keys);
  return [
    ...before.filter((x) => inNow.has(keyOf(x)) || !inAfter.has(keyOf(x))),
    ...now.filter((x) => !inBefore.has(keyOf(x)) && !inAfter.has(keyOf(x))),
  ];
}

/** undoListChange for plans: the meals a change removed are back on their day, in their old order. */
export function undoPlanChange(plan, before, after) {
  const items = [plan, before, after].map((p) => normalizePlan(p).items);
  const keyOf = (it) => `${it.recipe}\u0000${it.day}`;
  // A meal that was put back keeps its old id, unless the same recipe on the same day was planned again since:
  // that is the meal as it is now, with the id it has now (what was bought for the old one is not bought for it).
  const nowByKey = new Map(items[0].map((it) => [keyOf(it), it]));
  const back = undoListChange(...items, keyOf).map((it) => nowByKey.get(keyOf(it)) ?? it);
  return { version: PLAN_VERSION, items: sortItems(back) };
}

/** True when the recipe is planned on any day. */
export function isPlanned(plan, recipeId) {
  return normalizePlan(plan).items.some((it) => it.recipe === recipeId);
}

/** { mon: [ids], …, sun: [ids], any: [ids] } in plan order. */
export function planByDay(plan) {
  const out = Object.fromEntries([...DAYS, 'any'].map((d) => [d, []]));
  for (const it of normalizePlan(plan).items) out[it.day ?? 'any'].push(it.recipe);
  return out;
}

/** Resolve plan items to recipe objects: [{ recipe, day }], skipping ids not in `recipes`. */
export function planRecipes(plan, recipes) {
  const byId = new Map((recipes ?? []).map((r) => [r.id, r]));
  return normalizePlan(plan).items.filter((it) => byId.has(it.recipe)).map((it) => ({ recipe: byId.get(it.recipe), day: it.day }));
}

// ---------- ticks ----------
//
// A tick on the shopping list says "bought for these planned meals": { '<ingredient key>': ['<meal id>', …] }.
// A key shows as ticked while every planned meal that needs it is in its list (and at least one meal needs it), so
// a meal planned later that needs the key opens it again, wherever and whenever it was planned, with no list on
// the page and no one to untick anything. A recipe edit that adds the ingredient does the same; an amount that
// changes, a meal that moves to another day, or one that is removed does not.

const keyOf = (ing) => String(ing?.key ?? '').trim().toLowerCase();

/** Stored ticks (or anything) as { key: [meal ids] }: bad keys, bad ids and empty lists are dropped. */
export function normalizeTicks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = new Map();
  for (const [k, list] of Object.entries(raw)) {
    const key = k.trim().toLowerCase();
    if (!key || !Array.isArray(list)) continue;
    const ids = [...new Set([...(out.get(key) ?? []), ...list.filter(isMealId)])]; // two spellings of one key are joined
    if (ids.length) out.set(key, ids);
  }
  return Object.fromEntries(out);
}

/** The planned meals as { id, keys: Set of the ingredient keys the recipe needs }; meals whose recipe is unknown are left out. */
function mealNeeds(plan, recipes) {
  const byId = new Map((recipes ?? []).map((r) => [r?.id, r]));
  return normalizePlan(plan).items.filter((it) => Array.isArray(byId.get(it.recipe)?.components)).map((it) => ({
    id: mealId(it),
    keys: new Set(byId.get(it.recipe).components.flatMap((c) => (c.ingredients ?? []).map(keyOf)).filter(Boolean)),
  }));
}

/** The ids of the planned meals that need the ingredient `key`. */
export function mealIdsNeeding(plan, recipes, key) {
  const k = String(key ?? '').trim().toLowerCase();
  return mealNeeds(plan, recipes).filter((m) => m.keys.has(k)).map((m) => m.id);
}

/** The keys that show as ticked: every planned meal that needs the key is in its list, and one at least needs it. */
export function tickedKeys(plan, recipes, ticks) {
  const t = normalizeTicks(ticks);
  const meals = mealNeeds(plan, recipes);
  const out = new Set();
  for (const key of Object.keys(t)) {
    const needing = meals.filter((m) => m.keys.has(key));
    const bought = new Set(t[key]);
    if (needing.length && needing.every((m) => bought.has(m.id))) out.add(key);
  }
  return out;
}

/**
 * Tick or untick one key. Ticking records the meals that need it now (`ids`) next to the ones already in its list;
 * without `on` the key's whole list goes. A list on the page unticks with untickMeals, for its own meals only.
 */
export function setTick(ticks, key, on, ids = []) {
  const k = String(key ?? '').trim().toLowerCase();
  const t = normalizeTicks(ticks);
  if (!k) return t;
  if (!on) {
    delete t[k];
    return t;
  }
  return normalizeTicks({ ...t, [k]: [...(Object.hasOwn(t, k) ? t[k] : []), ...ids] });
}

/**
 * Untick only for the meals `ids`, in the list of one key or, without `key`, in every list. What was bought for other
 * meals stays: the stored week next to a list with a fixed plan, another tab's meal, a cleared week.
 */
export function untickMeals(ticks, ids, key = null) {
  const gone = new Set(ids);
  const k = key == null ? null : String(key).trim().toLowerCase();
  return normalizeTicks(Object.fromEntries(Object.entries(normalizeTicks(ticks))
    .map(([name, list]) => [name, k == null || name === k ? list.filter((id) => !gone.has(id)) : list])));
}

/** The ticks of the meals `ids` alone: what untickMeals(ticks, ids) takes away, for its Undo. */
export function ticksOf(ticks, ids) {
  const own = new Set(ids);
  return normalizeTicks(Object.fromEntries(Object.entries(normalizeTicks(ticks)).map(([k, list]) => [k, list.filter((id) => own.has(id))])));
}

/** How many meal ids that are neither planned nor seen in this visit the stored ticks may hold. */
export const SPARE_MEALS = 200;

/**
 * Leave out old meal ids, so the stored ticks do not grow for ever; a key left with none goes. The ids in `keep` (the
 * plan, and the meals seen in this visit) stay, and the newest `spare` of the others: one may be a meal another tab
 * has just planned, or one of a cleared week whose Undo is still open. A made id starts with its time, so text order
 * is age; `<recipe>|<day>` has no time and counts as the oldest.
 */
export function pruneTicks(ticks, keep, spare = 0) {
  const kept = new Set(keep);
  const old = (id) => (id.includes('|') ? 0 : 1);
  const others = [...new Set(Object.values(normalizeTicks(ticks)).flat())].filter((id) => !kept.has(id))
    .sort((a, b) => old(a) - old(b) || (a < b ? -1 : 1));
  for (const id of others.slice(Math.max(0, others.length - spare))) kept.add(id);
  return normalizeTicks(Object.fromEntries(Object.entries(normalizeTicks(ticks)).map(([k, ids]) => [k, ids.filter((id) => kept.has(id))])));
}

/** Put ticks back (Undo of "Untick all"): the lists of `before` joined to `now`, so what was ticked since stays. */
export function mergeTicks(now, before) {
  const [a, b] = [normalizeTicks(now), normalizeTicks(before)];
  const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : []);
  return normalizeTicks(Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, [...own(b, k), ...own(a, k)]])));
}

// ---------- aisles ----------

export const AISLES = [
  { id: 'produce', label: 'Fruit and veg' },
  { id: 'meat', label: 'Meat and fish' },
  { id: 'dairy', label: 'Dairy and eggs' },
  { id: 'bakery', label: 'Bread and wraps' },
  { id: 'dry', label: 'Pasta, rice and baking' },
  { id: 'sauces', label: 'Oils, sauces and tins' },
  { id: 'spices', label: 'Spices and seasoning' },
  { id: 'drinks', label: 'Drinks' },
  { id: 'other', label: 'Other' },
  { id: 'staples', label: 'Check the cupboard' },
];

// Keys used in recipes/ today, by aisle. Unknown keys fall back to word rules below.
const AISLE_KEYS = {
  produce: [
    'asparagus', 'banana', 'basil', 'bean sprouts', 'cabbage', 'carrot', 'cauliflower', 'chilli', 'chives', 'coriander', 'cucumber', 'dill',
    'orange pepper', 'red pepper', 'sweet potato', 'yellow pepper',
    'garlic', 'ginger', 'green bean', 'jalapeno', 'lemon', 'lettuce', 'lime', 'mint', 'onion', 'parsley', 'pomegranate', 'potato',
    'raspberry', 'red cabbage', 'red onion', 'rocket', 'shallot', 'slaw', 'spring onion', 'thai basil', 'thyme', 'tomato',
  ],
  meat: ['bacon', 'beef', 'chicken', 'ham', 'imitation crab', 'lamb', 'minced beef', 'pork', 'tuna'],
  dairy: [
    'butter', 'cheese', 'cottage cheese', 'cream cheese', 'egg', 'feta', 'greek yoghurt', 'heavy cream', 'mozzarella',
    'parmesan', 'sour cream', 'swiss cheese', 'yoghurt',
  ],
  bakery: ['baguette', 'bread', 'burger bun', 'flatbread', 'poppadom', 'tortilla', 'wonton wrapper'],
  dry: ['almond flour', 'brown sugar', 'cashew', 'cornflakes', 'cornflour', 'dark chocolate', 'flour', 'nori', 'pasta', 'rice', 'rice noodles',
    'sesame seeds', 'vanilla'],
  sauces: [
    'apple cider vinegar', 'beef stock', 'black vinegar', 'bone broth', 'chicken bouillon', 'chicken stock', 'chilli oil', 'coconut milk',
    'curry sauce', 'dark soy sauce', 'evaporated milk', 'fish sauce', 'gochujang', 'green peppercorn', 'hoisin', 'honey', 'hot honey', 'hot sauce',
    'ketchup', 'maple syrup', 'mayonnaise', 'mustard', 'olive oil', 'oyster sauce', 'peanut butter', 'pesto', 'pho soup base', 'pickles', 'queso',
    'red curry paste', 'refried beans', 'rice wine vinegar', 'sesame oil', 'soy sauce', 'sriracha', 'sun-dried tomato', 'sweet chilli sauce',
    'sweetened condensed milk', 'taco sauce', 'tinned tomato', 'tomato paste', 'veal stock', 'worcestershire sauce',
  ],
  spices: [
    'cajun seasoning', 'cayenne', 'chilli flakes', 'chilli powder', 'cinnamon', 'cumin', 'dried dill', 'dried parsley', 'garam masala',
    'garlic powder', 'gochugaru', 'italian seasoning', 'msg', 'onion powder', 'paprika', 'pho spices', 'seasoning', 'smoked paprika', 'sumac',
    'taco seasoning', 'tandoori masala', 'turmeric',
    'white pepper',
  ],
  drinks: ['beer', 'brandy', 'coffee', 'soju', 'white wine'],
  // Things most kitchens already have. Still listed, so nothing is silently dropped.
  staples: ['black pepper', 'cooking oil', 'cooking spray', 'ice', 'salt', 'sugar', 'water'],
};
const KEY_AISLE = new Map(Object.entries(AISLE_KEYS).flatMap(([aisle, keys]) => keys.map((k) => [k, aisle])));

// Word rules for keys that are not in the table, checked in order.
const AISLE_RULES = [
  // The last word says what these are, whatever food comes before it ("egg noodles", "chicken seasoning").
  ['dry', /\b(noodles?|flour)$/],
  ['spices', /\b(seasoning|granules|cayenne pepper)$/],
  ['sauces', /\b(stock|broth|bouillon|sauce|paste|vinegar|oil|syrup|ketchup|mayo|jam|tinned|canned)\b/],
  ['dairy', /\b(cheese|yoghurt|yogurt|cream|milk|eggs?)\b/],
  ['meat', /\b(chicken|beef|pork|lamb|turkey|ham|bacon|sausages?|mince|salmon|tuna|fish|prawns?|shrimp|cod|chorizo)\b/],
  ['spices', /\b(powder|seasoning|masala|spice|flakes|ground)\b/],
  ['bakery', /\b(bread|buns?|rolls?|wraps?|tortillas?|pittas?|pitas?|bagels?|naan)\b/],
  ['dry', /\b(rice|pasta|noodles?|flour|oats|lentils?|nuts?|chocolate|sugar|cereal)\b/],
  ['drinks', /\b(wine|beer|juice|coffee|tea|rum|vodka|whisky|whiskey|gin|sake|cider)\b/],
  ['produce', /\b(apples?|berr(y|ies)|peppers?|cabbage|lettuce|herbs?|leaves|mushrooms?|beans?|peas|squash|spinach|kale|courgette|zucchini|aubergine|eggplant|avocado|lemon|lime|orange|onion|garlic)\b/],
];

/** Aisle id for an ingredient key. `overrides` ({ key: aisleId }) wins over the built-in table. */
export function aisleOf(key, overrides = null) {
  const k = String(key ?? '').trim().toLowerCase();
  if (overrides && Object.hasOwn(overrides, k) && AISLES.some((a) => a.id === overrides[k])) return overrides[k];
  if (KEY_AISLE.has(k)) return KEY_AISLE.get(k);
  for (const [aisle, re] of AISLE_RULES) if (re.test(k)) return aisle;
  return 'other';
}

// ---------- shopping list ----------

/**
 * One combined shopping list for several recipes.
 *
 * `entries` is an array of recipe objects, or of { recipe, day } (what planRecipes returns).
 * A recipe that appears more than once is cooked that many times: its lines get `times`.
 *
 * Returns {
 *   recipes: [{ id, title, times, days }],
 *   groups:  [{ aisle, label, items: [{
 *     key, aisle, recipes: <distinct recipe count>, unstated: <true when no line has an amount>,
 *     lines: [{ recipeId, title, component, item, amount, basis, note, times }]
 *   }] }],
 *   itemCount, lineCount
 * }
 * Groups follow AISLES order and are omitted when empty; items are sorted by key.
 */
export function shoppingList(entries, { aisles = null } = {}) {
  const uses = new Map(); // recipe id -> { recipe, times, days }
  for (const e of entries ?? []) {
    const recipe = e?.components ? e : e?.recipe;
    if (!recipe?.id || !Array.isArray(recipe.components)) continue;
    const u = uses.get(recipe.id) ?? { recipe, times: 0, days: [] };
    u.times += 1;
    const day = e?.components ? null : e?.day ?? null;
    if (!u.days.includes(day)) u.days.push(day);
    uses.set(recipe.id, u);
  }

  const items = new Map(); // key -> item
  for (const { recipe, times } of uses.values()) {
    for (const c of recipe.components) {
      for (const ing of c.ingredients ?? []) {
        const key = String(ing.key ?? '').trim().toLowerCase();
        if (!key) continue;
        let it = items.get(key);
        if (!it) {
          it = { key, aisle: aisleOf(key, aisles), lines: [] };
          items.set(key, it);
        }
        it.lines.push({
          recipeId: recipe.id,
          title: recipe.title,
          component: c.name,
          item: ing.item,
          amount: ing.basis === 'unstated' ? null : ing.amount ?? null,
          basis: ing.basis,
          note: ing.note ?? null,
          times,
        });
      }
    }
  }

  for (const it of items.values()) {
    it.recipes = new Set(it.lines.map((l) => l.recipeId)).size;
    it.unstated = it.lines.every((l) => l.amount == null);
  }

  const groups = AISLES.map(({ id, label }) => ({
    aisle: id,
    label,
    items: [...items.values()].filter((it) => it.aisle === id).sort((a, b) => a.key.localeCompare(b.key)),
  })).filter((g) => g.items.length);

  return {
    recipes: [...uses.values()].map(({ recipe, times, days }) => ({
      id: recipe.id,
      title: recipe.title,
      times,
      days: days.sort((a, b) => dayRank(a) - dayRank(b)),
    })),
    groups,
    itemCount: items.size,
    lineCount: [...items.values()].reduce((n, it) => n + it.lines.length, 0),
  };
}

/** Shopping list for a plan: resolves the plan against `recipes` first. */
export function shoppingListForPlan(plan, recipes, opts) {
  return shoppingList(planRecipes(plan, recipes), opts);
}

/**
 * How one shopping-list line reads, in the creator's words:
 * "800g", "amount not given", "1 can (cooking it 2 times)".
 */
export function lineAmount(line) {
  const amount = line.amount ?? 'amount not given';
  return line.times > 1 ? `${amount} (cooking it ${line.times} times)` : amount;
}

// One form of a word, without accents and case, in the singular of search (stem in lib/words.mjs): "chillies" is
// chilli, "cheeses" cheese, "pies" pie, "berries" berry, "leaves" leaf. So the lists call two words one product
// exactly when search calls them one word. Only for comparing words: nothing is shown in this form.
const singular = (word) => stem(word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
const wordsIn = (text) => String(text ?? '').match(/[\p{L}\p{N}]+/gu) ?? [];
const sameWord = (a, b) => singular(a) === singular(b);

/**
 * The product an ingredient line names, for the copied lists: the item exactly as the creator wrote it
 * ("Chicken breasts", "Boneless chicken thighs, cut into cubes"), or '' when it has no word the shopping key
 * lacks ("Garlic" under `garlic`, "Onions" under `onion`, "Chillies" under `chilli`: case, accents and a plural
 * do not count, by the same rule as search).
 */
export function productName(item, key) {
  const text = String(item ?? '').trim();
  const known = wordsIn(key);
  return wordsIn(text).some((w) => !known.some((k) => sameWord(w, k))) ? text : '';
}

/** True when two product names differ only in case, accents or a plural: "Chicken breasts" and "chicken breast". */
export function sameProduct(a, b) {
  const x = wordsIn(a);
  const y = wordsIn(b);
  return x.length === y.length && x.every((w, i) => sameWord(w, y[i]));
}

/**
 * Plain-text version for the clipboard. Lines from the same recipe are kept apart,
 * so "2 tbsp" from one recipe and "a little" from another stay readable.
 * A line whose item says more than its key names the product first: "Chicken breasts: 600g, Alpha".
 * Pass `checked` (a Set of keys) to leave out what is already in the basket.
 */
export function shoppingListText(list, { title = 'Shopping list', checked = null, sources = true } = {}) {
  const out = [title];
  if (list.recipes.length) {
    out.push(`For: ${list.recipes.map((r) => (r.times > 1 ? `${r.title} (×${r.times})` : r.title)).join('; ')}`);
  }
  for (const g of list.groups) {
    const items = g.items.filter((it) => !checked?.has(it.key));
    if (!items.length) continue;
    out.push('', `${g.label}:`);
    for (const it of items) {
      if (!sources) {
        out.push(`- ${it.key}`);
        continue;
      }
      const names = it.lines.map((l) => productName(l.item, it.key));
      const parts = it.lines.map((l, i) => `${names[i] ? `${names[i]}: ` : ''}${lineAmount(l)}, ${l.title}${it.recipes === 1 && it.lines.length > 1 ? ` (${l.component})` : ''}`);
      out.push(it.lines.length === 1 && !names[0] ? `- ${it.key}: ${parts[0]}` : `- ${it.key}:\n${parts.map((p) => `    ${p}`).join('\n')}`);
    }
  }
  return out.join('\n');
}
