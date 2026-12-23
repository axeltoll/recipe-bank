// Purchase amounts for your household. Pure functions, no DOM and no storage: shared by the
// browser (served at /lib/purchase.mjs) and the tests.
//
// purchaseList(plan, recipes, profile) turns a week plan into how much to buy. Per
// shopping-list line (one ingredient key, see lib/plan.mjs):
//   - every creator amount is scaled from what its recipe serves to the household's
//     servings per meal (lib/household.mjs), times the number of times it is planned;
//   - amounts in the same unit are added up. Exact metric relations are used (g and kg,
//     ml, cl, dl and l, oz and lb); nothing else is converted: grams and cups, spoons and
//     millilitres, "1 large" and "2" stay separate parts of the line;
//   - amounts that cannot be scaled keep the creator's words and are flagged: words
//     ("a good amount"), rates ("2 per person"), unstated amounts, numbers that cannot be
//     read, and every amount of a recipe whose `serves` is null or not a plain number.
// Every line keeps the creator amounts it came from, so the UI can always show them.

import { shoppingListForPlan, productName, sameProduct } from './plan.mjs';
import { unitStem, IRREGULAR as IRREGULAR_PLURALS } from './words.mjs';
import {
  parseNumber, formatDecimal, formatFraction, scaleAmount, parseServes, servingCount, normalizeSlashes, readLead, NUM, isSpoken, quarters, isSizeUnit, LENGTH,
  factorFor,
} from './scale.mjs';
import { normalizeProfile, servingsPerMeal, describeProfile } from './household.mjs';

/** Keys most kitchens always have. The UI lets the user change the list. */
export const DEFAULT_PANTRY = Object.freeze(['salt', 'black pepper', 'cooking oil']);

/** Why an amount is shown as written instead of scaled. */
export const FLAGS = Object.freeze({
  words: 'given in words, shown as written',
  unparsed: 'could not read the amount, shown as written',
  'per-unit': 'given per person or per item, shown as written',
  unstated: 'amount not given',
  'serves-unstated': 'servings not stated, shown as written',
  'serves-unclear': 'servings not a plain number, shown as written',
  'serves-items': 'recipe makes items, not servings, shown as written',
});

// What `serves` may count and still be servings: "4", "4 servings", "10 bowls". "12 nuggets",
// "9 rolls" or "7 burritos" count items, and how many items one person eats is not ours to guess.

// ---------- units ----------

// [canonical unit, base unit, size in base units, spellings]. Only exact relations.
const UNIT_TABLE = [
  ['g', 'g', 1, ['g', 'gr', 'gram', 'grams', 'gramme', 'grammes']],
  ['kg', 'g', 1000, ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes']],
  ['ml', 'ml', 1, ['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters']],
  ['cl', 'ml', 10, ['cl', 'centilitre', 'centilitres', 'centiliter', 'centiliters']],
  ['dl', 'ml', 100, ['dl', 'decilitre', 'decilitres', 'deciliter', 'deciliters']],
  ['l', 'ml', 1000, ['l', 'litre', 'litres', 'liter', 'liters']],
  ['oz', 'oz', 1, ['oz', 'ounce', 'ounces']],
  ['lb', 'oz', 16, ['lb', 'lbs', 'pound', 'pounds']],
  ['fl oz', 'fl oz', 1, ['fl oz', 'fluid ounce', 'fluid ounces']],
  ['tsp', 'tsp', 1, ['tsp', 'tsps', 'teaspoon', 'teaspoons']],
  ['tbsp', 'tbsp', 1, ['tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons']],
  ['cup', 'cup', 1, ['cup', 'cups']],
];
const UNITS = new Map();
for (const [unit, base, size, spellings] of UNIT_TABLE) for (const s of spellings) UNITS.set(s, { unit, base, size });
const BY_UNIT = new Map(UNIT_TABLE.map(([unit, base, size]) => [unit, { unit, base, size }]));
// Weights and volumes read better as decimals ("520 g", "1.6 kg"); spoons, cups and counts as fractions.
const DECIMAL_BASES = new Set(['g', 'ml', 'oz', 'fl oz']);

const ADJECTIVES = new Set(['large', 'medium', 'small', 'big', 'whole', 'heaped', 'level', 'heaping', 'rounded', 'generous', 'scant']);
// A word like these after the number means the amount is a phrase, not a measure.
const STOP = new Set(['a', 'an', 'the', 'of', 'or', 'and', 'to', 'for', 'per', 'plus', 'with', 'each', 'x', 'in', 'on']);
const ARTICLES = new Set(['a', 'an', 'the']);
// Singular -> plural for the words search lists as irregular (lib/words.mjs): knife -> knives, chili -> chilies.
const IRREGULAR = Object.fromEntries([...IRREGULAR_PLURALS].map(([many, one]) => [one, many]));
// The singular of a counted unit or a pantry word is search's rule (unitStem() in lib/words.mjs, which lets an
// abbreviation like "pcs" become pc): one plural rule for the app. "generous" and the other adjectives stay as they are.
const singular = (word) => (ADJECTIVES.has(word) ? word : unitStem(word));

function plural(word) {
  if (ADJECTIVES.has(word)) return word;
  if (Object.hasOwn(IRREGULAR, word)) return IRREGULAR[word];
  if (!/[aeiouy]/.test(word.normalize('NFD'))) return word; // an abbreviation: pc, pkt, qt ("pâté" has vowels)
  if (/(?:ch|sh|x|s|zz|tz)$/.test(word)) return `${word}es`;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

/** The unit of a measure from the words after the number (already lowercased, without brackets). */
function unitFor(words) {
  if (!words.length) return { unit: '', base: '', size: 1, one: '', many: '' };
  const known = UNITS.get(words.join(' '));
  if (known) return { ...known, one: known.unit, many: known.unit === 'cup' ? 'cups' : known.unit };
  // A counted thing: "can", "large onion", "whole garlic bulbs". Only the last word agrees with the number.
  const head = words.slice(0, -1);
  const last = words[words.length - 1];
  const lastUnit = UNITS.get(last);
  const one = lastUnit ? lastUnit.unit : singular(last);
  // The creator's own plural when the amount gave one ("2 chilies", "2 mangoes"); else the rule's.
  const many = lastUnit ? (lastUnit.unit === 'cup' ? 'cups' : lastUnit.unit) : (one !== last ? last : plural(one));
  const unit = [...head, one].join(' ');
  return { unit, base: unit, size: 1, one: unit, many: [...head, many].join(' ') };
}

// ---------- reading an amount ----------

const UF = '½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞';
const MEASURE = new RegExp(`^(${NUM})(?:\\s*(?:[-–—]|to\\b)\\s*(${NUM}))?(?![\\d/])\\s*([\\s\\S]*)$`, 'u');
const STARTS_WITH_NUMBER = new RegExp(`^(?:\\d|[${UF}])`, 'u');
const WORD = /^[a-zà-öø-ÿ][a-zà-öø-ÿ-]*$/u;

/** Drop "about", "~", "max", "juice of" … from the front (readLead in lib/scale.mjs, shared with scaleAmount). */
function stripLead(text) {
  const { rest, approx } = readLead(normalizeSlashes(text).trim());
  return { rest, approx };
}

/**
 * Read one creator amount as a quantity and a unit, or null when it is not a single plain measure.
 *   "800g" → { lo: 800, hi: 800, unit: 'g', base: 'g', size: 1, approx: false, one: 'g', many: 'g' }
 *   "about 1 cup" → approx; "2–3 cloves" → lo 2, hi 3, unit 'clove'; "1 large" → unit 'large';
 *   "½ cup (about 110 g)" → the cup (text in brackets is ignored); "Juice of 1/2 lime" → ½ lime;
 *   "2 tbsp of oil" → 2 tbsp (the words after "of" name the ingredient).
 * Null for words, rates, two measures ("200g / 2dl"), pack sizes ("2 x 400g") and broken numbers.
 * `size` is how many base units one unit is (kg → 1000 g); count words have size 1.
 */
export function parseMeasure(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const { rest, approx } = stripLead(text);
  const m = rest.match(MEASURE);
  if (!m) return null;
  const a = parseNumber(m[1]);
  const b = m[2] != null ? parseNumber(m[2]) : null;
  if (!a || (m[2] != null && !b)) return null;
  const lo = a.value;
  const hi = b ? b.value : a.value;
  if (!(lo > 0) || !(hi >= lo)) return null;
  const words = m[3].replace(/\([^()]*\)/g, ' ').replace(/\./g, '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length && words[words.length - 1] === 'each') words.pop(); // "1 tsp each" (of salt and of pepper)
  // "2 tbsp of oil", "3 cloves of garlic": what follows "of" names the ingredient, the unit is before it.
  // The name must be plain words. Anything else ("of oil + 1 tbsp", "of salt or 2 tsp", "of 400g tomatoes",
  // a bare "of") may hold a second amount, so the whole amount is not read.
  const of = words.indexOf('of');
  if (of > 0) {
    const name = words.splice(of);
    name.shift();
    // "of the" with nothing after the article names nothing either.
    if (name.every((w) => ARTICLES.has(w)) || name.some((w) => !WORD.test(w) || (STOP.has(w) && !ARTICLES.has(w)))) return null;
  }
  if (words.length > 3 || words.some((w) => !WORD.test(w) || STOP.has(w))) return null;
  return { lo, hi, approx, ...unitFor(words) };
}

/**
 * The base unit a unit name adds up in, and its size: 'kg' → { base: 'g', size: 1000 },
 * 'dl' → { base: 'ml', size: 100 }, 'cans' → { base: 'can', size: 1 }, '' or 'each' → { base: '', size: 1 }.
 * Null when the text is not a unit. lib/prices.mjs uses it so a price per kg meets an amount in grams.
 */
export function unitKey(unit) {
  if (unit != null && typeof unit !== 'string') return null;
  const m = parseMeasure(`1 ${unit ?? ''}`);
  return m ? { base: m.base, size: m.size } : null;
}

// ---------- formatting ----------

const range = (lo, hi, f) => {
  const a = f(lo);
  const b = f(hi);
  return a === b ? a : `${a}–${b}`;
};

// Counts you buy whole: a bare number ("7") or a package or item word ("can", "bag", "egg"). Grams, millilitres,
// pounds, cups and spoons are poured out, not bought by the piece, so they never get a "buy N" hint.
const BUY_WHOLE = new Set(['can', 'tin', 'jar', 'packet', 'bag', 'block', 'pot', 'carton', 'bottle', 'tortilla', 'wrap', 'bun', 'egg']);
const isWhole = (x) => Math.abs(x - Math.round(x)) < 1e-9;

// The number a total reads as: formatFraction rounds to the nearest half, third, quarter or eighth within 0.02. The
// hint follows what is shown, or "about 1 can (buy 2)" would contradict itself.
const shown = (x) => parseNumber(formatFraction(x))?.value ?? x;

/**
 * " (buy 4)" for a total such as 3¼ or ½ can, after all meals are added up and rounded for display; '' when it reads as
 * a whole number or is not bought by the piece. N is the shown upper value rounded up.
 */
function buyHint(t) {
  if (!BUY_WHOLE.has(t.base.split(' ').pop()) && t.base !== '') return '';
  const [lo, hi] = [shown(t.lo), shown(t.hi)];
  if (isWhole(lo) && isWhole(hi)) return '';
  return ` (buy ${Math.ceil(hi - 1e-9)})`;
}

/**
 * How an added-up total reads: "1.6 kg", "about 2 cups", "2–3 cloves", "1½", "about ½ can (buy 1)". A total with a
 * scaled amount in it is rounded here, for display only (quarters() in lib/scale.mjs); t.lo and t.hi stay exact.
 */
function formatTotal(t) {
  let text;
  let approx = t.approx;
  let hint = '';
  if (DECIMAL_BASES.has(t.base)) {
    // Show it in the largest unit a creator used that the total reaches; grams and millilitres move up at 1000.
    const used = [...t.units].map((u) => BY_UNIT.get(u)).filter(Boolean).sort((x, y) => y.size - x.size);
    let pick = used.find((u) => t.lo / u.size >= 1 - 1e-9) ?? used[used.length - 1] ?? BY_UNIT.get(t.base);
    if (t.base === 'g' && pick.size < 1000 && t.lo >= 1000) pick = BY_UNIT.get('kg');
    if (t.base === 'ml' && pick.size < 1000 && t.lo >= 1000) pick = BY_UNIT.get('l');
    text = `${range(t.lo, t.hi, (x) => formatDecimal(x / pick.size))} ${pick.unit}`;
  } else {
    // A size outside the table above ("500 mg", "7 cm") is not a count: exact, as on the recipe page.
    const unit = t.base.split(' ').pop();
    const size = isSizeUnit(unit);
    const read = t.scaled && !size ? quarters(t.lo, t.hi, t.base) : { lo: t.lo, hi: t.hi, about: false };
    const write = size && !LENGTH.test(unit) ? formatDecimal : formatFraction;
    approx ||= read.about;
    const top = write(read.hi);
    const label = read.hi <= 1 + 1e-9 || Number(top) === 1 ? t.one : t.many;
    const qty = range(read.lo, read.hi, (x) => write(x));
    text = label ? `${qty} ${label}` : qty;
    hint = buyHint({ base: t.base, lo: read.lo, hi: read.hi });
  }
  return `${approx ? 'about ' : ''}${text}${hint}`;
}

const timesText = (amount, times) => (times > 1 ? `${amount} (cooking it ${times} times)` : amount);

// ---------- pantry ----------

/**
 * A clean pantry list: lowercase keys, trimmed, no duplicates, at most 100 of at most 60 characters.
 * Takes an array or a text with commas, semicolons or new lines ("salt, black pepper").
 */
export function normalizePantry(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\n]/) : [];
  const out = [];
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const k = v.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!k || k.length > 60 || out.includes(k)) continue;
    out.push(k);
    if (out.length >= 100) break;
  }
  return out;
}

// A person types "eggs" or "onions"; the keys are "egg" and "onion" (and "pickles"). Both sides are compared with
// their last word in the singular.
const pantryMatch = (key) => key.replace(/\S+$/, (word) => singular(word));

// ---------- the purchase list ----------

function recipeFlag(serves) {
  if (serves == null || (typeof serves === 'string' && !serves.trim())) return 'serves-unstated';
  return 'serves-unclear';
}

/** One creator amount → what to buy for it. */
function purchaseSource(line, info) {
  const times = line.times ?? 1;
  const factor = info?.factor ?? null;
  const base = {
    recipeId: line.recipeId,
    title: line.title,
    component: line.component,
    item: line.item,
    original: line.amount ?? null,
    basis: line.basis,
    note: line.note ?? null,
    times,
    factor,
    estimate: false,
  };
  const kept = (status) => ({ ...base, status, amount: line.amount == null ? null : timesText(line.amount, times), measure: null });
  if (line.amount == null) return kept('unstated');
  if (factor == null) return kept(info?.flag ?? 'serves-unstated');
  const mult = factor * times;
  // Probe with ×2 at ×1, so "a good amount" is still recognised as words when nothing needs scaling.
  const probe = scaleAmount(line.amount, mult === 1 ? 2 : mult);
  if (probe.reason === 'per-unit') return kept('per-unit');
  if (probe.reason !== 'scaled') {
    const { rest } = stripLead(line.amount);
    // "½ a garlic head" and "1 and a half cups" are speech; "1/0 cup" or "5%" is a number we could not read.
    return kept(STARTS_WITH_NUMBER.test(rest) && !isSpoken(line.amount) ? 'unparsed' : 'words');
  }
  const measure = parseMeasure(line.amount);
  // Scaled from the reader's own serving number: marked wherever it shows ("your number").
  const estimate = info?.estimate === true;
  return { ...base, status: measure ? 'added' : 'scaled', amount: mult === 1 ? line.amount : probe.amount, measure, estimate };
}

/**
 * The products behind one line, in the order they first appear: [{ name, product, amount, partly, estimate }].
 * `product` is what productName says ('' when the item adds nothing to the key), `name` is what to call it
 * in a list (the product, else the first item as written), `amount` is what to buy of it (null when no source
 * of it has an amount), `partly` is true when only some of its sources have one. Products that differ only in case, accents or a plural are one ("Chicken breasts",
 * "chicken breast"), and so are all the items that add nothing to the key ("Onion", "Onions" under `onion`).
 */
function productsOf(it, info, whole) {
  const all = [];
  for (const l of it.lines) {
    const product = productName(l.item, it.key);
    let group = all.find((g) => (product ? g.product && sameProduct(g.product, product) : !g.product));
    if (!group) {
      group = { name: product || String(l.item ?? '').trim() || it.key, product, lines: [] };
      all.push(group);
    }
    group.lines.push(l);
  }
  return all.map(({ name, product, lines }) => {
    if (all.length === 1) {
      const sources = it.lines.map((l) => purchaseSource(l, info.get(l.recipeId)));
      return {
        name, product, amount: whole,
        partly: whole != null && sources.some((s) => s.status === 'unstated'),
        estimate: sources.some((s) => s.estimate),
      };
    }
    const own = purchaseItem({ ...it, lines }, info, false);
    // Some of this product's amounts are given and some not: its line says so, not only the key's header.
    return { name, product, amount: own.amount, partly: own.amount != null && own.flags.includes('unstated'), estimate: own.estimate };
  });
}

function purchaseItem(it, info, withProducts = true) {
  const sources = it.lines.map((l) => purchaseSource(l, info.get(l.recipeId)));
  const totals = new Map();
  const texts = [];
  sources.forEach((s, i) => {
    if (s.status === 'added') {
      const m = s.measure;
      const mult = s.factor * s.times;
      let t = totals.get(m.base);
      if (!t) {
        t = { base: m.base, lo: 0, hi: 0, approx: false, scaled: false, units: new Set(), one: m.one, many: m.many, sources: [] };
        totals.set(m.base, t);
      }
      t.lo += m.lo * m.size * mult;
      t.hi += m.hi * m.size * mult;
      t.approx ||= m.approx;
      t.scaled ||= Math.abs(mult - 1) > 1e-9;
      t.units.add(m.unit);
      t.sources.push(i);
    } else if (s.amount != null) {
      texts.push({ kind: 'text', unit: null, text: s.amount, flag: Object.hasOwn(FLAGS, s.status) ? s.status : null, sources: [i] });
    }
  });
  const parts = [
    ...[...totals.values()].map((t) => ({
      kind: 'total', unit: t.base, lo: t.lo, hi: t.hi, approx: t.approx, text: formatTotal(t), sources: t.sources,
    })),
    ...texts,
  ];
  const flags = [...new Set(sources.map((s) => s.status).filter((s) => Object.hasOwn(FLAGS, s)))];
  const amount = parts.length ? parts.map((p) => p.text).join(' + ') : null;
  return {
    key: it.key,
    aisle: it.aisle,
    recipes: it.recipes,
    amount,
    estimate: sources.some((s) => s.estimate),
    products: withProducts ? productsOf(it, info, amount) : [],
    parts,
    sources: sources.map(({ measure, ...s }) => ({
      ...s,
      measure: measure ? { lo: measure.lo, hi: measure.hi, unit: measure.unit, approx: measure.approx } : null,
    })),
    flags,
    flagged: flags.length > 0,
  };
}

/**
 * Purchase amounts for a week plan and a household profile.
 *
 * plan: a week plan (lib/plan.mjs); recipes: the recipe objects; profile: a household profile
 * (lib/household.mjs; normalised, so a missing profile means the default two adults).
 * Options: pantry (keys to leave out, default none: the UI passes DEFAULT_PANTRY or the user's list);
 *          aisles (aisle overrides, as for shoppingList);
 *          servesOverride ({ recipeId: servings }: the user's own answer for a recipe whose `serves`
 *          is missing or counts items, see parseEstimate; never filled in automatically, and ignored for a
 *          recipe that states a plain serving count: the creator's number always wins).
 * A recipe is scaled only when `serves` is a plain number of servings ("4", "4 servings", "10 bowls").
 *
 * Returns {
 *   servings, household, people, meals,
 *   recipes: [{ id, title, times, days, serves, servesCount, factor, flag, estimate }],  (estimate: true when servesCount is the user's own)
 *   groups:  [{ aisle, label, items: [{
 *     key, aisle, recipes, amount: 'text to buy' | null, flags: [flag], flagged,
 *     estimate: true when part of the amount was scaled with the reader's own number (servesOverride),
 *     products: [{ name, product, amount: 'text to buy' | null, partly, estimate }]  (one per product: `product` is what
 *              productName(item, key) says, '' when the item adds nothing to the key; `name` is `product` or the
 *              item as written; `amount` is for that product alone, null when none of its sources has one;
 *              `partly` is true when it has an amount and some of its sources give none; `estimate` when part of it
 *              was scaled with the reader's own number),
 *     parts:   [{ kind: 'total', unit: base unit, lo, hi, approx, text, sources: [index] }
 *              | { kind: 'text', unit: null, text, flag, sources: [index] }],
 *     sources: [{ recipeId, title, component, item, original, basis, note, times, factor, status, amount, measure,
 *                 estimate }]  (estimate: this amount was scaled with the reader's own number)
 *   }] }],
 *   leftOut: [keys from the pantry that the plan uses], itemCount, flaggedCount
 * }
 * `factor` is the household's servings per meal divided by what the recipe serves (null when `serves`
 * isn't a plain number); each source is scaled by factor × times. Source `status` is 'added' (part of a
 * total), 'scaled' (scaled but kept apart, e.g. "200g / 2dl") or one of the FLAGS keys.
 * Totals are in base units (g, ml, oz, or the unit itself).
 */
export function purchaseList(plan, recipes, profile, { pantry = [], aisles = null, servesOverride = null } = {}) {
  const p = normalizeProfile(profile);
  const servings = servingsPerMeal(p);
  const list = shoppingListForPlan(plan, recipes, { aisles });
  const byId = new Map((recipes ?? []).filter((r) => r?.id).map((r) => [r.id, r]));

  const info = new Map();
  for (const r of list.recipes) {
    const serves = byId.get(r.id)?.serves ?? null;
    const given = servesOverride && Object.hasOwn(servesOverride, r.id) ? parseEstimate(servesOverride[r.id]) : null;
    const stated = servingCount(serves);
    let count = null;
    let flag = null;
    let estimate = false;
    // The creator's number always wins; an estimate only fills in where the recipe states no plain serving count.
    if (stated != null) count = stated;
    else if (given != null) {
      count = given;
      estimate = true;
    } else flag = parseServes(serves) ? 'serves-items' : recipeFlag(serves);
    info.set(r.id, {
      ...r,
      serves,
      servesCount: count,
      factor: count ? servings / count : null,
      flag,
      estimate,
    });
  }

  const skip = new Set(normalizePantry(pantry).map(pantryMatch));
  const leftOut = [];
  const groups = [];
  for (const g of list.groups) {
    const items = [];
    for (const it of g.items) {
      if (skip.has(pantryMatch(it.key))) leftOut.push(it.key);
      else items.push(purchaseItem(it, info));
    }
    if (items.length) groups.push({ aisle: g.aisle, label: g.label, items });
  }
  const all = groups.flatMap((g) => g.items);
  return {
    servings,
    household: describeProfile(p),
    people: Object.values(p.people).reduce((n, v) => n + v, 0),
    meals: list.recipes.reduce((n, r) => n + r.times, 0),
    recipes: [...info.values()],
    groups,
    leftOut: leftOut.sort((a, b) => a.localeCompare(b)),
    itemCount: all.length,
    flaggedCount: all.filter((it) => it.flagged).length,
  };
}

/** How an amount scaled with the reader's own number is marked: on its source line, and on an item that includes one. */
export const YOURS_SOURCE = '(your number)';
export const YOURS_ITEM = '(uses your number)';

/** "(feeds 7, your number)": how a recipe scaled with the user's own serving count is labelled. */
export const feedsLabel = (n) => `(feeds ${formatEstimate(n)}, your number)`;

/** "For 2 adults, 1 child aged 6-10 (2.6 servings per meal)". */
export function householdLine(purchase) {
  const s = purchase.servings;
  return `For ${purchase.household} (${String(s)} serving${s === 1 ? '' : 's'} per meal)`;
}

/**
 * Plain-text purchase list for the clipboard or a printout, grouped by aisle.
 * `checked` (a Set of keys) leaves out what is already in the basket; `sources: true` adds each creator amount.
 */
export function purchaseListText(purchase, { title = 'Purchase list', checked = null, sources = false } = {}) {
  const out = [title, householdLine(purchase)];
  if (purchase.recipes.length) {
    const meal = (r) => `${r.title}${r.times > 1 ? ` (×${r.times})` : ''}${r.estimate ? ` ${feedsLabel(r.servesCount)}` : ''}`;
    out.push(`Meals: ${purchase.recipes.map(meal).join('; ')}`);
  }
  for (const g of purchase.groups) {
    const items = g.items.filter((it) => !checked?.has(it.key));
    if (!items.length) continue;
    out.push('', `${g.label}:`);
    for (const it of items) {
      const check = `${it.estimate ? ` ${YOURS_ITEM}` : ''}${it.flagged ? ` (check: ${it.flags.map((f) => FLAGS[f]).join('; ')})` : ''}`;
      const products = it.products ?? [];
      if (sources) {
        out.push(`- ${it.key}: ${it.amount ?? 'amount not given'}${check}`);
        for (const s of it.sources) {
          const product = productName(s.item, it.key);
          out.push(`    ${product ? `${product}: ` : ''}${timesText(s.original ?? 'amount not given', s.times)}, ${s.title}${s.estimate ? ` ${YOURS_SOURCE}` : ''}`);
        }
      } else if (products.length > 1 && products.some((p) => p.amount != null)) {
        out.push(`- ${it.key}: ${it.amount ?? 'amount not given'}${check}`);
        for (const p of products) if (p.amount != null) out.push(`    ${p.name}: ${p.amount}${p.estimate ? ` ${YOURS_SOURCE}` : ''}${p.partly ? ' + amount not given' : ''}`);
        const none = products.filter((p) => p.amount == null).map((p) => p.name);
        if (none.length) out.push(`    amount not given: ${none.join('; ')}`);
      } else {
        // Several products (one of them may be the plain item): every one is named, so none is missed.
        const named = products.length > 1 ? products.map((p) => p.name) : products.map((p) => p.product).filter(Boolean);
        out.push(`- ${it.key}: ${it.amount ?? 'amount not given'}${named.length ? ` (${named.join('; ')})` : ''}${check}`);
      }
    }
  }
  if (purchase.leftOut.length) out.push('', `Left out, you have these: ${purchase.leftOut.join(', ')}`);
  return out.join('\n');
}

/**
 * A rough cost for the planned meals from what shops actually cost so far: the food budget's
 * recorded spend per meal (summary() in lib/budget.mjs) × the planned meals, and that per person
 * (head count, as the budget counts it). Null when the budget has no per-meal figure yet.
 * Returns { currency, perMealMinor, meals, totalMinor, perPersonMinor }.
 */
export function planCostEstimate(purchase, budgetSummary) {
  const perMeal = budgetSummary?.perMealMinor;
  if (!Number.isSafeInteger(perMeal) || perMeal < 0 || !(purchase?.meals > 0)) return null;
  const totalMinor = perMeal * purchase.meals;
  if (!Number.isSafeInteger(totalMinor)) return null;
  const people = purchase.people > 0 ? purchase.people : null;
  return {
    currency: budgetSummary.currency ?? null,
    perMealMinor: perMeal,
    meals: purchase.meals,
    totalMinor,
    perPersonMinor: people ? Math.round(totalMinor / people) : null,
  };
}

// ---------- your number: how many adult portions a recipe feeds ----------
//
// A recipe whose `serves` gives no plain number ("7 burritos", "about 12 nuggets", nothing) cannot be scaled: how
// many items one person eats is not ours to guess. The owner may type it ("feeds 7"). It is kept per recipe in this
// browser only (`rb:serves-estimates`, { "<recipe id>": 7 }), never in a recipe file, a pack or a link, and goes to
// purchaseList as servesOverride. A recipe that states a plain serving count ignores it.

/** Most portions an estimate may say. */
export const MAX_ESTIMATE = 100;
/** At most this many recipes keep an estimate. */
export const MAX_ESTIMATES = 500;
const RECIPE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNSAFE_ID = new Set(['__proto__', 'constructor', 'prototype']);
const safeId = (id) => typeof id === 'string' && id.length <= 120 && RECIPE_ID.test(id) && !UNSAFE_ID.has(id);

/** Does this recipe need the owner's number before its amounts can be scaled? (No plain serving count.) */
export const needsServesEstimate = (recipe) => Boolean(recipe) && servingCount(recipe.serves ?? null) == null;

/**
 * A typed number of portions, or null: "4", "2.5", "2,5", " 3 " give 4, 2.5, 2.5, 3; "", "0", "-1", "lots",
 * "1e3", "101", "4 people" give null. Above 0, at most MAX_ESTIMATE, rounded to two decimals.
 */
export function parseEstimate(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 && value <= MAX_ESTIMATE ? Math.round(value * 100) / 100 || null : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // "2,5" is two and a half; "1,000" looks like a thousand, which is no number of portions.
  if (/,\d{3}$/.test(text)) return null;
  const dotted = text.replace(',', '.');
  if (!/^\d{1,3}(?:\.\d+)?$/.test(dotted)) return null;
  return parseEstimate(Number(dotted));
}

/** "7", "2.5": how an estimate is written back. */
export const formatEstimate = (n) => String(Math.round(Number(n) * 100) / 100);

/** Stored estimates, checked: { recipeId: portions } with safe ids and valid numbers only (storage is untrusted). */
export function normalizeEstimates(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const [id, value] of Object.entries(raw)) {
    if (n >= MAX_ESTIMATES) break;
    const portions = parseEstimate(value);
    if (!safeId(id) || portions == null) continue;
    out[id] = portions;
    n++;
  }
  return out;
}

/**
 * A copy of `estimates` with the recipe's number set (a number or typed text) or, for empty or invalid text, removed.
 * With MAX_ESTIMATES numbers a new recipe's is not added.
 */
export function setEstimate(estimates, recipeId, value) {
  const next = normalizeEstimates(estimates);
  if (!safeId(recipeId)) return next;
  const portions = parseEstimate(value);
  if (portions == null) delete next[recipeId];
  // At the cap a new number is refused here. Adding it and cutting afterwards could cut a kept one: an id of digits
  // ("123") is listed before all others.
  else if (Object.hasOwn(next, recipeId) || Object.keys(next).length < MAX_ESTIMATES) next[recipeId] = portions;
  return next;
}

/**
 * Undo of a removed number: `value` goes back for the recipe, unless a number was typed for it since (that one
 * stays). Returns a new object.
 */
export function undoEstimate(estimates, recipeId, value) {
  const now = normalizeEstimates(estimates);
  return Object.hasOwn(now, recipeId) ? now : setEstimate(now, recipeId, value);
}

/**
 * How the recipe page scales a recipe to `servings` portions: { factor, estimate }, or null when nothing says how many
 * it feeds. As in the purchase list, the creator's plain serving count always wins (estimate null); without one the
 * reader's own number is used, and `estimate` is that number.
 */
export function householdFactor(recipe, servings, estimates) {
  const stated = factorFor(recipe, servings);
  if (stated) return { factor: stated, estimate: null };
  const own = normalizeEstimates(estimates);
  if (!needsServesEstimate(recipe) || !Object.hasOwn(own, recipe.id) || !(servings > 0)) return null;
  return { factor: servings / own[recipe.id], estimate: own[recipe.id] };
}

/** How many of a recipe's amounts a serving number would scale: { scalable, total } (every ingredient line counts). */
export function scalableAmounts(recipe) {
  let scalable = 0;
  let total = 0;
  for (const c of Array.isArray(recipe?.components) ? recipe.components : []) {
    for (const i of Array.isArray(c?.ingredients) ? c.ingredients : []) {
      total++;
      if (scaleAmount(i?.amount ?? null, 2).reason === 'scaled') scalable++;
    }
  }
  return { scalable, total };
}

/**
 * True when a number would scale little of the recipe: fewer than 4 amounts and fewer than half of them. The form
 * still asks, and says "Most amounts are not given, so this changes little."
 */
export function estimateChangesLittle(recipe) {
  const { scalable, total } = scalableAmounts(recipe);
  return scalable < 4 && scalable * 2 < total;
}

/** Only the numbers of recipes in `recipeIds` (the bank): what is left once numbers of deleted recipes are dropped. */
export function pruneEstimates(estimates, recipeIds) {
  const known = new Set(recipeIds ?? []);
  return Object.fromEntries(Object.entries(normalizeEstimates(estimates)).filter(([id]) => known.has(id)));
}
