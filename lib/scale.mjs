// Serving scaling. Pure functions, no DOM: shared by the browser (served at
// /lib/scale.mjs) and the tests.
//
// Only amounts that are plain numbers and units are scaled ("800g", "1.5dl", "2 tbsp",
// "½ cup (about 110 g)", "1/2–1", "1-1/2 cups", "Juice of 1/2 lime"). Everything else keeps the
// creator's exact words and is reported as not scaled, so the UI can say so:
//   - words ("a good amount", "a couple", "½ a garlic head", "1 and a half cups", "enough for 12 subs")
//   - rates ("2 per person", "20 g per roll"): they already follow the number of servings
//   - unstated amounts (null)
// Scaled counts, packages, spoons and cups read to the nearest quarter, with "about" ("3 cloves" × 0.65 → "about 2
// cloves"; quarters()). Under 0.2, and in weights and metric volumes, they stay exact.
// Every result carries the original text, so a scaled amount can always be shown
// next to what the creator actually said.

const UNICODE_FRACTIONS = {
  '½': [1, 2], '⅓': [1, 3], '⅔': [2, 3], '¼': [1, 4], '¾': [3, 4], '⅕': [1, 5], '⅖': [2, 5], '⅗': [3, 5], '⅘': [4, 5],
  '⅙': [1, 6], '⅚': [5, 6], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8],
};
const GLYPH = Object.fromEntries(Object.entries(UNICODE_FRACTIONS).map(([g, [n, d]]) => [`${n}/${d}`, g]));
const UF = `[${Object.keys(UNICODE_FRACTIONS).join('')}]`;

// One number, as the source of a regular expression, for this file and parseMeasure (lib/purchase.mjs): "1 1/2", "1-1/2",
// "1-½", "1½", "1 ½", "1/2", "½", "1.5", "1,5", "1,000", "1,000,000", "1,500.5", "12".
// "1-1/2" is how US recipes write 1 1/2, not the range 1 to 1/2, with any dash ("1–1/2"), as lib/format.mjs reads it for
// timers. "0-1/2" is a range: from nothing to a half.
export const NUM = `(?:\\d+\\s+\\d+\\/\\d+|[1-9]\\d*[-–—][1-9]\\d*\\/\\d+|[1-9]\\d*[-–—]${UF}|\\d+\\s?${UF}|\\d+\\/\\d+|${UF}|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?)`;
// A number written with thousands commas ("1,000", "1,000,000", "1,500.5"): its scaled value is written the same way.
const GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
// Commas go into a plain number only ("2000" → "2,000"). A result with a fraction ("1000½", "1000 1/2") keeps none,
// so it still reads back as one number.
const group = (text) => (/^\d{4,}(?:\.\d+)?$/.test(text) ? text.replace(/^\d+/, (d) => d.replace(/\B(?=(\d{3})+$)/g, ',')) : text);
// A number or a range of numbers ("2–3", "2-3", "2 to 3", "1/2–1").
// A number right after "/" is refused only when a digit comes before the slash (the "2" of "1/2"), so both
// halves of a dual unit written without spaces ("200g/7oz") are numbers. The same goes for a comma: the "000" of
// "1,000" is refused, the "800" of "each,800g" is a number.
const QTY = new RegExp(`(?<![\\w.]|\\d[,/])(${NUM})(?:(\\s*[-–—]\\s*|\\s+to\\s+)(${NUM}))?(?![\\d/])`, 'gu');

// One word that may come before the first number without making the amount "words": a hedge (group 1 or 2)
// or "juice of" (group 3).
const LEAD = /^(?:(approximately|approx\.?|about|around|roughly|nearly|almost|up\s+to|at\s+least|max\.?|min\.?|ca\.)\s+|([~≈])\s*|((?:the\s+)?(?:juice|zest)\s+of)\s+)/i;

/**
 * Split the words in front of the first number off an amount: "about 2 cups" → { lead: 'about ', rest: '2 cups',
 * approx: true }; "Juice of 1/2 lime" → lead 'Juice of ', approx false. `approx` is true when the creator hedged
 * ("about", "~", "max", "at least"). The one reader for scaleAmount and parseMeasure (lib/purchase.mjs), so both
 * read the same amounts.
 */
export function readLead(text) {
  const s = String(text);
  let at = 0;
  let approx = false;
  let m;
  while ((m = s.slice(at).match(LEAD))) {
    if (m[1] || m[2]) approx = true;
    at += m[0].length;
  }
  return { lead: s.slice(0, at), rest: s.slice(at), approx };
}
// A range that runs downwards ("3-2 cups", "1 - 1/2 cups") is a misreading, whatever the creator meant.
const runsDown = (m) => m[3] != null && parseNumber(m[3])?.value < parseNumber(m[1])?.value;
// What follows a number that is spoken, not measured: an article ("½ a garlic head") or "and" and words ("1 and a half").
const SPOKEN_AFTER = /^\s+(?:an?\b|and\s+(?=\p{L}))/iu;
// The same after the unit: "1 cup and a half", "2 cups and a quarter", "1 cup and one half". Two measures ("1 cup and
// 2 tbsp") are not speech.
const SPOKEN_REST = /\band\s+(?:an?|one|half|quarter|three)\b/i;

// No creator writes an amount this long (the longest in the bank has 38 characters). A hostile pack can: it stays as
// written, because the patterns here would take seconds on it.
const MAX_AMOUNT = 200;

/**
 * True when a number in the amount is speech ("½ a garlic head", "1 1/2 and a bit cups", "1 cup and a half"), so the
 * amount stays as written. Shared with lib/purchase.mjs.
 */
export function isSpoken(amount) {
  if (String(amount).length > MAX_AMOUNT) return true;
  const text = normalizeSlashes(amount);
  return SPOKEN_REST.test(text.replace(/\([^()]*\)/g, ' '))
    || [...text.matchAll(QTY)].some((m) => SPOKEN_AFTER.test(text.slice(m.index + m[0].length)));
}
// "each" is not here on purpose: "1 tsp each" (of salt and pepper) scales normally.
const PER = /\b(per|apiece)\b|\/\s*(person|serving|portion|head)\b/i;

// "fl" or "fluid" in front of "oz" or "ounces" ("12 fl oz", "8 fl. oz", "8 fluid ounces"): read as the "oz" after it,
// so the unit is a size like "oz". Only these whole words: "flour", "floret" or "flakes" are not units.
// Any case ("FL OZ", "Fluid Ounces"); the other letters of these patterns are listed in both cases already.
const FLUID = '(?:[Ff][Ll](?:\\.\\s*|\\s+)|[Ff][Ll][Uu][Ii][Dd]\\s+)(?=[Oo][Zz]\\b|[Oo][Uu][Nn][Cc][Ee][Ss]?\\b)';
// Between the two halves of a dual unit ("400g/14oz", "400 g / 14 oz", "14-ounce/400g", "12 fl oz/355 ml"): a unit,
// then a slash.
const DUAL_UNIT = new RegExp(`^\\s*-?\\s*(?:${FLUID})?[A-Za-z\\u00b5]+\\.?\\s*\\/\\s*$`);

// Units where decimals read better than fractions.
const METRIC = /^(g|gr|gram(?:me)?s?|kgs?|kilos?|kilogram(?:me)?s?|mg|milligram(?:me)?s?|ml|cl|dl|l|(?:milli|centi|deci)?lit(?:er|re)s?|oz|lbs?|pounds?)$/i;
// A measure, as opposed to a counted pack ("2 cans", "1 400g can"): spoons and cups too.
const MEASURE_UNIT = /^(?:tsp|tsps|teaspoons?|tbsp|tbsps?|tbs|tablespoons?|cups?)$/i;
const isMeasureUnit = (word) => METRIC.test(word ?? '') || MEASURE_UNIT.test(word ?? '');
// A length: the size of one piece ("1 2-inch piece", "1 5 cm piece"). Not "in", which is also a word.
export const LENGTH = /^(?:cm|mm|centimet(?:er|re)s?|millimet(?:er|re)s?|inch(?:es)?)$/i;
// Weight and volume, including "ounce" written out, and length. A hyphen may sit in front ("14-ounce", "2-inch").
export const isSizeUnit = (word) => METRIC.test(word ?? '') || /^ounces?$/i.test(word ?? '') || LENGTH.test(word ?? '');
// A pack size behind a count, read from just after its first number: the unit ("g" in "400g", "-ounce" in "14-ounce",
// " fl oz" in "12 fl oz") and any other halves of a dual unit ("g/14oz", " g / 14 oz", "-ounce/400g", "g/14-16oz").
// Every half must be a weight or volume. Returns the length of that text, 0 when it is not a size. The one reader for
// barePackSize and leadingPack, so every form of a pack size is read alike.
// The word after a number, past a hyphen and "fl" / "fluid" ("14-ounce", "12 fl oz"): the unit of a size.
const OWN_UNIT = new RegExp(`^\\s*-?\\s*(?:${FLUID})?([A-Za-zÀ-ÖØ-öø-ÿ]+)`);
const isAnyUnit = (word) => isSizeUnit(word) || isMeasureUnit(word);
const SIZE_UNIT_WORD = new RegExp(`^\\s*-?\\s*(?:${FLUID})?([A-Za-zÀ-ÖØ-öø-ÿ]+)\\b\\.?`);
// The number of a second half may be any number a recipe writes ("/14oz", "/14.5oz", "/14½oz", "/14 1/2 oz").
const DUAL_HALF = new RegExp(`^\\s*\\/\\s*${NUM}(?:\\s*[-–—]\\s*${NUM})?`, 'u');
// Which way a length goes: "1-inch-thick steaks", "5 cm long piece".
const LENGTH_TAIL = /^(?:[\s-]+(?:thick|long|wide|deep|high|tall|square|round))+\b/i;
function sizeUnitLength(text) {
  const m = text.match(SIZE_UNIT_WORD);
  if (!m || !isSizeUnit(m[1])) return 0;
  const tail = LENGTH.test(m[1]) ? text.slice(m[0].length).match(LENGTH_TAIL)?.[0] : '';
  return m[0].length + (tail?.length ?? 0);
}
function sizeTailLength(text) {
  let at = sizeUnitLength(text);
  let half;
  while (at && (half = text.slice(at).match(DUAL_HALF))) {
    const unit = sizeUnitLength(text.slice(at + half[0].length));
    if (!unit) break;
    at += half[0].length + unit;
  }
  return at;
}
// Count words that take an "s" (or other plural) after a number above one.
const PLURALS = {
  bag: 'bags', block: 'blocks', bottle: 'bottles', bulb: 'bulbs', bunch: 'bunches', can: 'cans', carton: 'cartons',
  clove: 'cloves', cup: 'cups', egg: 'eggs', handful: 'handfuls', head: 'heads', jar: 'jars', lemon: 'lemons',
  lime: 'limes', onion: 'onions', package: 'packages', packet: 'packets', pack: 'packs', piece: 'pieces',
  pinch: 'pinches', pot: 'pots', sheet: 'sheets', slice: 'slices', sprig: 'sprigs', stalk: 'stalks', stick: 'sticks',
  tin: 'tins', tortilla: 'tortillas', tub: 'tubs', wrap: 'wraps',
};
const SINGULARS = Object.fromEntries(Object.entries(PLURALS).map(([s, p]) => [p, s]));
// Count words that may agree one word after the count ("2 whole garlic bulbs", "1 garlic clove, minced"): containers
// and parts, not a food that is counted itself ("1 squeeze lemon" is a squeeze, not a lemon). "head" is left out:
// "2 floret heads" keeps its plural at ½ (test: a word that starts with fl is not a unit).
const COUNTED_FOODS = new Set(['egg', 'lemon', 'lime', 'onion', 'tortilla', 'wrap']);
const PART_WORDS = new Set(Object.entries(PLURALS).filter(([one]) => !COUNTED_FOODS.has(one) && one !== 'head').flat());
const ADJECTIVES = new Set(['large', 'medium', 'small', 'big', 'whole', 'heaped', 'level', 'heaping', 'rounded', 'generous', 'scant', 'extra']);
// A size word, also written with a hyphen ("x-large", "xx-large", "extra-large", "medium-large"): every part is a size
// word, and "x" or "xx" may come first.
const isSizeWord = (word) => word.replace(/\.$/, '').toLowerCase().split('-')
  .every((part, k, parts) => ADJECTIVES.has(part) || (k < parts.length - 1 && /^x{1,2}$/.test(part)));
// One word that may hold hyphens, for isSizeWord.
const HYPHEN_WORD = /^(\s*)([A-Za-zÀ-ÖØ-öø-ÿ]+(?:-[A-Za-zÀ-ÖØ-öø-ÿ]+)*\.?)/;
// A bracket after one of these is the size of one container ("2 cans (400g)"), not a second measure.
const CONTAINERS = new Set([
  'bag', 'bags', 'block', 'blocks', 'bottle', 'bottles', 'can', 'cans', 'carton', 'cartons',
  'jar', 'jars', 'pack', 'package', 'packages', 'packet', 'packets', 'packs', 'pot', 'pots', 'tin', 'tins', 'tub', 'tubs',
]);
// "2 x 400g (14 oz)", "2 x 14-ounce (400g)", "2 x 12 fl oz (355 ml)", "2 x 400g large (14 oz)": the parenthesis is the
// pack's other unit. "2 x 400g tins (about 3 cups)" is not.
const PACK_UNIT = new RegExp(`^\\s*-?\\s*(?:${FLUID})?[A-Za-z\\u00b5]+\\.?`);
function packParen(span) {
  const unit = span.match(PACK_UNIT);
  if (!unit) return false;
  const rest = span.slice(unit[0].length);
  return /^\s*\(\s*[~≈]?\s*$/.test(rest.slice(sizeWordsLength(rest)));
}

// The fraction slash (U+2044) and the division slash (U+2215) are read as "/", so one, U+2044, two and "cup"
// is half a cup, not two numbers.
const SLASHES = /[\u2044\u2215]/g;
export const normalizeSlashes = (text) => String(text).replace(SLASHES, '/');

/** Parse one number token ("1 1/2", "1½", "½", "1,5", "1,000", "3") to { value, style, comma }. */
export function parseNumber(token) {
  const t = normalizeSlashes(token).trim();
  let m;
  if ((m = t.match(new RegExp(`^(?:(\\d+)\\s?|([1-9]\\d*)[-–—])(${UF})$`, 'u')))) {
    const [n, d] = UNICODE_FRACTIONS[m[3]];
    return { value: Number(m[1] ?? m[2]) + n / d, style: 'unicode', comma: false };
  }
  if ((m = t.match(new RegExp(`^(${UF})$`, 'u')))) {
    const [n, d] = UNICODE_FRACTIONS[m[1]];
    return { value: n / d, style: 'unicode', comma: false };
  }
  if ((m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/))) {
    if (Number(m[3]) === 0) return null;
    return { value: Number(m[1]) + Number(m[2]) / Number(m[3]), style: 'fraction', comma: false };
  }
  if ((m = t.match(/^(\d+)[-–—](\d+)\/(\d+)$/))) {
    // "1-1/2" is 1 1/2, with any dash. Only with a whole number and a proper fraction: "1-3/2", "0-1/2" and "1-0/2" are no number.
    if (!Number(m[1]) || !Number(m[2]) || Number(m[2]) >= Number(m[3])) return null;
    return { value: Number(m[1]) + Number(m[2]) / Number(m[3]), style: 'fraction', comma: false };
  }
  if ((m = t.match(/^(\d+)\/(\d+)$/))) {
    if (Number(m[2]) === 0) return null;
    return { value: Number(m[1]) / Number(m[2]), style: 'fraction', comma: false };
  }
  if ((m = t.match(/^\d{1,3}(?:,\d{3})+(\.\d+)?$/))) {
    return { value: Number(t.replace(/,/g, '')), style: m[1] ? 'decimal' : 'int', comma: false };
  }
  if ((m = t.match(/^(\d+)([.,])(\d+)$/))) return { value: Number(`${m[1]}.${m[3]}`), style: 'decimal', comma: m[2] === ',' };
  if (/^\d+$/.test(t)) return { value: Number(t), style: 'int', comma: false };
  return null;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

// Round half up on the number as it is written, not on its binary value: 1.005 is stored as 1.00499…,
// so x.toFixed(2) gives "1.00", but a total of 1005 g must read 1.01 kg. Shifting the decimal point in
// the text ("1.005e2" is 100.5) rounds the written digits.
function roundDecimal(x, dp) {
  const text = String(x);
  if (!Number.isFinite(x) || /e/i.test(text)) return Number(x.toFixed(dp));
  return Number(`${Math.round(Number(`${text}e${dp}`))}e-${dp}`);
}

/** Decimal with sensible precision: 0 dp from 100, 1 dp from 10, else 2 dp; trailing zeros trimmed. */
export function formatDecimal(x, { comma = false } = {}) {
  const dp = x >= 100 ? 0 : x >= 10 ? 1 : 2;
  let s = String(roundDecimal(x, dp));
  if (s === '0' && x > 0) s = String(Number(x.toPrecision(1)));
  return comma ? s.replace('.', ',') : s;
}

// Halves, thirds and quarters (parts 3 and 4): the fractions a scaled count may keep without "about".
const isExactly = (x, ...parts) => parts.some((d) => Math.abs(x * d - Math.round(x * d)) < 1e-6);

/**
 * How a scaled count, package, spoon or cup is shown: { lo, hi, about }. A number that is exact in halves, thirds or
 * quarters stays, and so do eighths under one cup or spoon (`unit`): "about ½ cup" for ⅜ would be a third too much. Any
 * other goes to the nearest quarter, and `about` is true. Under 0.2 the exact number stays: a quarter could be three
 * times too much. Both ends of a range are treated alike. The one rounding rule for scaleAmount (recipe page, cook mode)
 * and the household totals (lib/purchase.mjs); weights and metric volumes do not go through it, and sums keep the exact
 * values.
 */
export function quarters(lo, hi = lo, unit = '') {
  const fine = (x) => isExactly(x, 3, 4) || (x < 1 && isExactly(x, 8) && MEASURE_UNIT.test(unit));
  if (fine(lo) && fine(hi)) return { lo, hi, about: false };
  const tiny = (x) => x < 0.2 - 1e-9;
  if ((lo > 0 && tiny(lo)) || tiny(hi)) return { lo, hi, about: false };
  const near = (x) => Math.round(x * 4 + 1e-9) / 4;
  return { lo: near(lo), hi: near(hi), about: true };
}

/**
 * Number as a kitchen fraction when one is close (halves, thirds, quarters, eighths):
 * 1.5 → "1½" (or "1 1/2" with ascii), 0.25 → "¼", 2 → "2". Falls back to a decimal.
 */
export function formatFraction(x, { ascii = false } = {}) {
  const whole = Math.floor(x + 1e-9);
  const frac = x - whole;
  if (frac < 1e-9) return String(whole);
  for (const d of [2, 3, 4, 8]) {
    const n = Math.round(frac * d);
    if (Math.abs(frac - n / d) > 0.02) continue;
    if (n === 0) return whole ? String(whole) : formatDecimal(x);
    if (n === d) return String(whole + 1);
    const g = gcd(n, d);
    const key = `${n / g}/${d / g}`;
    if (ascii || !GLYPH[key]) return whole ? `${whole} ${key}` : key;
    return `${whole || ''}${GLYPH[key]}`;
  }
  return formatDecimal(x);
}

// Both ends of a range are written the same way, so a whole number takes the other end's style: "1/2–1" → "1/4–1/2",
// not "1/4–½"; "1–1 1/2" → "1/2–3/4", not "½–3/4"; "1–1,5 dl" → "0,5–0,75 dl", not "0.5–0,75 dl". A decimal on
// either end makes both decimals, and a decimal comma on either end gives both the comma.
function rangeStyles(a, b) {
  if (a.style === 'decimal' || b.style === 'decimal') {
    const comma = a.comma || b.comma;
    const decimal = (p) => (p.style === 'int' || p.style === 'decimal' ? { ...p, style: 'decimal', comma } : p);
    return [decimal(a), decimal(b)];
  }
  if (a.style === 'int' && b.style !== 'int') return [{ ...a, style: b.style }, b];
  if (b.style === 'int' && a.style !== 'int') return [a, { ...b, style: a.style }];
  return [a, b];
}

// `grouped`: the creator wrote the number with thousands commas, so the result gets them too.
function formatScaled(value, parsed, unit, grouped = false) {
  if (grouped) return group(formatScaled(value, parsed, unit));
  if (parsed.style === 'unicode') return formatFraction(value);
  if (parsed.style === 'fraction') return formatFraction(value, { ascii: true });
  const isWhole = Math.abs(value - Math.round(value)) < 1e-9;
  if (isWhole) return String(Math.round(value));
  if (parsed.style === 'decimal' || METRIC.test(unit ?? '')) return formatDecimal(value, { comma: parsed.comma });
  return formatFraction(value);
}

// A count, spoon or cup after quarters(), in the creator's own way of writing numbers. Decimals keep every digit
// ("16.25", "0.375"); a third has no short decimal, so it is a fraction.
function formatCount(value, parsed, grouped) {
  if (parsed.style === 'decimal' && isExactly(value, 8)) {
    const text = String(Math.round(value * 8) / 8);
    if (grouped) return group(text);
    return parsed.comma ? text.replace('.', ',') : text;
  }
  const third = parsed.style === 'decimal' && isExactly(value, 3);
  return formatScaled(value, third ? { ...parsed, style: 'unicode' } : parsed, null, grouped);
}

// The creator already said "about" just before the number, or "or so" at the end.
const HEDGE_BEFORE = /(?:\b(?:approximately|approx\.?|about|around|roughly|nearly|almost|ca\.)\s+|[~≈]\s*)$/i;
const HEDGE_AFTER = /\b(?:or\s+so|approximately|approx\.?|roughly)\s*$/i;

// The word after a number: "g" in "800g", "cup" in "1 cup", "onion" in "1 large onion".
// Latin letters only: × and ÷ sit inside À-ÿ, so that range is split around them.
const NEXT_WORD = /^(\s*)([A-Za-zÀ-ÖØ-öø-ÿ]+\.?)/;

/** Fix "1 cups" / "2 cup" after scaling: pluralise or singularise known count words.
 *  A bracket or a size token may sit between the count and its word ("2 (400g) cans",
 *  "1 400g can", "1 (14 oz) can"), so skip those before looking at the word. The size's
 *  number is its own token, which leaves the unit and a closing parenthesis ("g) cans", "-ounce can"). */
function agree(rest, value) {
  const skipped = leadingPack(rest);
  if (skipped) return skipped + agree(rest.slice(skipped.length), value);
  const offset = sizeWordsLength(rest);
  const m = rest.slice(offset).match(NEXT_WORD);
  if (!m) return rest;
  // A full stop after the word stays where it is ("2 cans." → "1 can.").
  let word = m[2].replace(/\.$/, '');
  let lower = word.toLowerCase();
  let at = offset + m[1].length;
  // One word that is not a count word or a unit may come first ("garlic bulbs") when a container or part follows it
  // and ends the amount (AMOUNT_ENDS).
  if (!PLURALS[lower] && !SINGULARS[lower] && !isMeasureUnit(lower) && !isSizeUnit(lower) && word === m[2]) {
    const after = rest.slice(offset + m[0].length);
    const n = after.match(NEXT_WORD);
    const part = n?.[2].replace(/\.$/, '');
    if (!n || !PART_WORDS.has(part.toLowerCase()) || !AMOUNT_ENDS.test(after.slice(n[1].length + part.length))) return rest;
    word = part;
    lower = part.toLowerCase();
    at = offset + m[0].length + n[1].length;
  }
  let next = null;
  if (value > 1 && PLURALS[lower]) next = PLURALS[lower];
  else if (value <= 1 && SINGULARS[lower]) next = SINGULARS[lower];
  if (!next) return rest;
  // A word in capitals stays in capitals ("CANS"); a capital first letter stays one ("Cans").
  if (word === word.toUpperCase()) next = next.toUpperCase();
  else if (word[0] !== lower[0]) next = next[0].toUpperCase() + next.slice(1);
  return rest.slice(0, at) + next + rest.slice(at + word.length);
}

// How much of `text` the size words at its start take up: "whole large. tins" → "whole large. ". Several may sit
// before the word that agrees with the count, and one may end in a period. Shared by agree and leadingPack.
function sizeWordsLength(text) {
  let at = 0;
  let word;
  while ((word = text.slice(at).match(HYPHEN_WORD)) && isSizeWord(word[2])) at += word[0].length;
  return at;
}

// The words after a bracket that holds one container's size or a total ("1 bag (500g each) …", "2 (800g total) …"):
// a container, after any size words, agrees with `count` (the count that opens the amount) only when it ends the
// amount (end of text, or a comma, semicolon or full stop: "tins, drained") or "of" follows it ("large cans",
// "cans of tomatoes"). Anything else is the food and stays as written ("tortilla chips", "block chocolate", "tin foil").
// What may follow a word that ends the amount: nothing, a comma, semicolon or full stop, or "of".
const AMOUNT_ENDS = /^(?:\s*(?:$|[,;.])|\s+of\b)/i;
function agreeAfterBracket(after, count) {
  if (count == null) return after;
  const offset = sizeWordsLength(after);
  const m = after.slice(offset).match(NEXT_WORD);
  if (!m || !CONTAINERS.has(m[2].replace(/\.$/, '').toLowerCase())) return after;
  if (!AMOUNT_ENDS.test(after.slice(offset + m[0].length))) return after;
  return agree(after, count);
}

// What sits between a count and the word that agrees with it: a whole bracket, a size
// ("400g", "14-ounce", "14 oz", "12 fl oz", "400g/14oz"), or the unit left after that size's number was its own token.
function leadingPack(rest) {
  const bracket = rest.match(/^\s*\([^)]*\)/);
  if (bracket) return bracket[0];
  const num = rest.match(/^\s*\d+(?:[.,]\d+)?(?=\s*-|\s)/);
  const sized = num ? sizeTailLength(rest.slice(num[0].length)) : 0;
  if (sized) return rest.slice(0, num[0].length + sized);
  const unit = sizeTailLength(rest);
  if (!unit) return '';
  // The size closes a bracket ("2 (400g) cans").
  const close = rest.slice(unit).match(/^\s*\)/);
  if (close) return rest.slice(0, unit + close[0].length);
  // Size words may sit between the size and the container ("400g large tins"), and so may a bracket ("400g (drained) can",
  // "400g large (14 oz) can").
  // All of that is skipped, so the word agrees ("1 400g large (drained) can" doubled is "… cans").
  const { word, at } = wordAfterSize(rest.slice(unit));
  return Object.hasOwn(PLURALS, word) || Object.hasOwn(SINGULARS, word) ? rest.slice(0, unit + at) : '';
}

// The word after a size's unit, past size words and one bracket among them ("large (14 oz) cans" → "cans"), in lower
// case, whether a bracket was passed, and where the word starts (`at`, before its spaces). Shared by leadingPack and
// barePackSize.
function wordAfterSize(after) {
  let at = sizeWordsLength(after);
  const bracket = after.slice(at).match(/^\s*\([^()]*\)(?=\s|$)/);
  if (bracket) at += bracket[0].length + sizeWordsLength(after.slice(at + bracket[0].length));
  const word = after.slice(at).match(NEXT_WORD);
  return { bracket: bracket != null, word: word?.[2]?.replace(/\.$/, '').toLowerCase() ?? '', at };
}

// A unit, then the "x" before a count ("g x ", " fl oz x ", "-ounce × ").
const COUNT_FOLLOWS = new RegExp(`^\\s*-?\\s*(?:${FLUID})?[A-Za-zÀ-ÖØ-öø-ÿ]+\\.?\\s*[xX×]\\s*$`);
const STARTS_WITH_NUMBER = new RegExp(`^(?:\\d|${UF})`, 'u');
// A bracket that counts containers: "2 x 400 g", "2 x ½ cup" (count first) or "400g x 2", "14-ounce x 2", "½ cup x 2"
// (count last).
const RECOUNT_BEFORE = new RegExp(`^\\s*(\\d+)\\s*[xX×]\\s*(?:\\d|${UF})`, 'u');
const RECOUNT_AFTER = new RegExp(`(?:\\d|${UF})\\s*(?:-?\\s*[A-Za-zÀ-ÖØ-öø-ÿ]+\\.?\\s+)?[xX×]\\s*(\\d+)\\s*$`, 'u');

const TOTAL = /\b(?:total|altogether|combined|in all)\b/i;

// What the part of a bracket that holds `index` says, when the bracket has more than one part: true for the size of
// each one, false for a total, null when it says neither. "(400g each, 800g total)" has a part of each kind. Every
// semicolon splits, and so does every comma except one with a digit on both sides ("1,000", "1,5"), which belongs to
// the number: "(400g each,800g total)" has two parts too.
function clauseSays(text, index) {
  const open = text.lastIndexOf('(', index);
  const close = text.indexOf(')', index);
  const inside = text.slice(open + 1, close === -1 ? text.length : close);
  const at = index - open - 1;
  let start = 0;
  let end = inside.length;
  for (const m of inside.matchAll(/(?<!\d),|,(?!\d)|;/g)) {
    if (m.index < at) start = m.index + 1;
    else { end = m.index; break; }
  }
  const clause = inside.slice(start, end);
  if (/\beach\b/i.test(clause)) return true;
  if (TOTAL.test(clause)) return false;
  return null;
}

// The number at `index` sits in a bracket. Freeze it only when the bracket is one container's size:
// its part says "each", it opens straight after the count ("2 (400g)", "2-3 (200g)"), or a container word
// sits just before it or just after it ("1 large (28 oz) can"). A total ("800g total", "in all") and a
// cup or spoon with no weight beside it after the container ("2 jars (about 2 cups)") are the whole
// amount, so they scale. A bracket after an "x" pack ("2 x 400g tins (about 3 cups)") is the whole amount too.
// "each" in another part of the bracket keeps that part only: the other parts are read as if it were not there
// ("2 (2 cups, 400g each, 800g total)" scales its cups beside the total). `ownPart` false skips the part that holds
// `index`, which gives the verdict for a part that says neither.
// A bracket straight after a size ("1 lb (450g) can", "400g (14 oz) can", "8 fl oz (240 ml) can") goes with that size
// (`afterSize`): it scales when the size scaled ('scaled') and stays, whatever its unit, when the size is a pack size
// that stays ('pack': "1 400g (about 2 cups) can").
// `count` is the count before the bracket when it is a plain whole number ("2 tins"), else null.
function bracketIsPack(text, prevEnd, index, count = null, ownPart = true, afterSize = null) {
  const open = text.lastIndexOf('(', index);
  if (open < prevEnd) return false;
  const close = text.indexOf(')', index);
  const inside = text.slice(open + 1, close === -1 ? text.length : close);
  const says = ownPart ? clauseSays(text, index) : null;
  if (says != null) return says;
  if (TOTAL.test(inside)) return false;
  // The size's unit, and any size words after it, are all that sit before the bracket ("g (", "fl oz (", "g large (").
  const between = text.slice(prevEnd, open);
  const before = SIZE_UNIT_WORD.test(between) && isSizeUnit(between.match(SIZE_UNIT_WORD)[1]) ? between : between.slice(sizeWordsLength(between));
  const unitBefore = before.match(SIZE_UNIT_WORD);
  const sizeOnly = unitBefore && isSizeUnit(unitBefore[1]) && (() => {
    const rest = before.slice(unitBefore[0].length);
    return /^\s*$/.test(rest.slice(sizeWordsLength(rest)));
  })();
  if (afterSize && sizeOnly) return afterSize === 'pack';
  // "2 tins (2 x 400 g)", "2 tins (400g x 2)": the bracket counts the same containers again, so its count
  // scales and its size stays (the "x" rules in scaleAmount do that number by number). A different count
  // is what one container holds ("1 pack (2 x 200g)") and stays.
  // The size may be a Unicode fraction ("1 pack (2 x ½ cup)"), read like "2 x 1/2 cup".
  const recount = inside.match(RECOUNT_BEFORE) ?? inside.match(RECOUNT_AFTER);
  // Only a plain whole count can be counted again: "1/2 pack", "1-2 packs" or "1.5 packs" never match.
  if (recount && count != null && Number(recount[1]) === count) return false;
  // Straight after the count, the bracket is the size of each one, whatever its unit ("2 (1 cup) jars").
  if (/^\s*$/.test(text.slice(prevEnd, open))) return true;
  // A cup or spoon on its own is the whole amount ("2 jars (about 2 cups)"). Next to a weight or volume
  // it is the same pack written twice ("1 can (14 oz / 1¾ cups)"), and in a contents note with another
  // count it is what one container holds ("1 pack (2 x 1 cup)"), so the rules below decide.
  const words = inside.split(/[^A-Za-zÀ-ÖØ-öø-ÿ]+/);
  if (!recount && words.some((w) => MEASURE_UNIT.test(w)) && !words.some((w) => isSizeUnit(w))) return false;
  const word = text.slice(0, open).match(/([A-Za-zÀ-ÖØ-öø-ÿ]+)\s*$/)?.[1]?.toLowerCase() ?? '';
  // "1 large (28 oz) can": the container is the word after the bracket, not the adjective before it.
  const after = close === -1 ? '' : text.slice(close + 1).match(/^\s*([A-Za-zÀ-ÖØ-öø-ÿ]+)/)?.[1]?.toLowerCase() ?? '';
  if (!CONTAINERS.has(word) && !CONTAINERS.has(after)) return false;
  // The "x" of a size word ("x-large") is not one.
  return !/(?:^|[^A-Za-zÀ-ÖØ-öø-ÿ])[xX×](?!-?[A-Za-zÀ-ÖØ-öø-ÿ])/.test(text.slice(0, open));
}

// How far a pack size reaches when a bracket and then a container follow it: the size's unit text (and its other dual
// halves), size words, the bracket and size words, up to the container ("g (about 2 cups) cans" → "g (about 2 cups)").
// 0 when no container follows a bracket (after a length: no word). `rest` is the text after the size's first number.
function packBracketLength(rest) {
  const size = sizeTailLength(rest);
  if (!size) return 0;
  const next = wordAfterSize(rest.slice(size));
  // A length is the size of one piece, so any word may follow ("2-inch (5 cm) piece").
  const isLength = LENGTH.test(rest.match(SIZE_UNIT_WORD)?.[1] ?? '');
  return next.bracket && (CONTAINERS.has(next.word) || (isLength && next.word)) ? size + next.at : 0;
}

// "1 400g can", "1 14-ounce can", "1 large 800g tin": a count, optional adjectives, then a weight
// or volume and a word. The second number is the size of one pack, so it stays. "200g 50g flour"
// is two measures (the first word is a unit), so both numbers scale. A bracket may sit between the size and the word
// (after size words or before them) only when a container follows it ("1 400g (14 oz) can", "1 400g large (14 oz)
// can"): "1 400g (14 oz) chicken", "1 400g large (14 oz) chicken" and "1 200g (finely chopped) onion" are measures and
// scale. `rest` is the text after the size's number.
function barePackSize(gap, rest, prevWasMeasure) {
  if (prevWasMeasure) return false;
  const fillers = gap.trim().split(/\s+/).filter(Boolean);
  if (!fillers.every(isSizeWord)) return false;
  const size = sizeTailLength(rest);
  if (!size) return false;
  const after = rest.slice(size);
  if (wordAfterSize(after).bracket) return packBracketLength(rest) > 0;
  return /^\s+[A-Za-zÀ-ÖØ-öø-ÿ]/.test(after);
}

/**
 * Scale one amount string by `factor` (a positive number).
 * Returns { amount, original, scaled, reason }; `amount` is the text to show and
 * `original` the creator's text. reason is one of:
 *   'scaled'     the numbers in the amount were scaled
 *   'same'       the factor is 1: nothing to do
 *   'unstated'   no amount given (null or empty)
 *   'words'      the creator gave words, not plain numbers: kept exactly
 *   'per-unit'   a rate such as "2 per person": kept exactly
 */
export function scaleAmount(amount, factor) {
  if (!(typeof factor === 'number' && Number.isFinite(factor) && factor > 0)) {
    throw new RangeError('factor must be a positive number');
  }
  const original = typeof amount === 'string' && amount.trim() ? amount : null;
  const keep = (reason) => ({ amount: original, original, scaled: false, reason });
  if (original == null) return keep('unstated');
  if (factor === 1) return keep('same');
  if (original.length > MAX_AMOUNT) return keep('words');
  const text = normalizeSlashes(original);
  if (PER.test(text)) return keep('per-unit');
  if (!STARTS_WITH_NUMBER.test(readLead(text).rest)) return keep('words');

  const matches = [...text.matchAll(QTY)];
  if (!matches.length) return keep('words');
  // "½ a garlic head", "1 an onion", "1 and a half cups": a number used with an article, or with "and" and words, is
  // speech, not a measure, and so is "1 cup and a half". "1 and 1/2 cups" is two numbers and scales.
  if (isSpoken(text) || matches.some(runsDown)) return keep('words');

  let out = '';
  let last = 0;
  let packSize = false;
  let prevWasMeasure = false;
  // The previous number was a weight or volume that scaled ('scaled': "1 lb" in "1 lb (450g) can") or a pack size that
  // stays ('pack': "400g" in "1 400g (14 oz) can"); null otherwise. A bracket straight after it goes with it.
  let prevSize = null;
  let formatted = false;
  let countShown = null;
  // The scaled count that opens the amount ("2" in "2 (400g each) cans", "2 cans (…)"), when it has no size or
  // measure unit. Only this count agrees with a container after a total or each bracket.
  let leadCount = null;
  let leadWritten = null; // that count as written, when it is a plain whole number
  let prevCountedPack = false;
  // The verdict for the parts of the bracket now open that say neither "each" nor a total: { open, pack }.
  let bracketPack = null;
  // The words after the `)` of the bracket that holds `index`, decided once for the bracket, whichever of its clauses
  // owns the `)`. A bracket with a total or "each", or one that counts the lead count's containers again
  // ("2 (400g x 2) cans"), gives the count that opens the amount to what follows it: through agreeAfterBracket after
  // a total or behind a container ("1 bag (500g each) …"), else to the word straight after it ("2 (400g each) eggs").
  // Null for any other bracket, which the caller handles as before.
  const wordsAfterBracket = (index, after) => {
    if (leadCount == null) return null;
    const open = text.lastIndexOf('(', index);
    if (open === -1 || open < text.lastIndexOf(')', index)) return null;
    const close = text.indexOf(')', index);
    const inside = text.slice(open + 1, close === -1 ? text.length : close);
    const total = TOTAL.test(inside);
    const recount = inside.match(RECOUNT_BEFORE) ?? inside.match(RECOUNT_AFTER);
    if (!total && !/\beach\b/i.test(inside) && !(recount && Number(recount[1]) === leadWritten)) return null;
    const before = text.slice(0, open).match(/([A-Za-zÀ-ÖØ-öø-ÿ]+)\s*$/)?.[1]?.toLowerCase() ?? '';
    return total || CONTAINERS.has(before) ? agreeAfterBracket(after, leadCount) : agree(after, leadCount);
  };
  // A number before this index was already written out with its pack ("2 x 400g (about 2 cups) cans").
  let skipTo = -1;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.index < skipTo) continue;
    const end = m.index + m[0].length;
    const nextStart = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const span = text.slice(end, nextStart); // the text between this number and the next
    out += text.slice(last, m.index);
    last = end;
    const a = parseNumber(m[1]);
    const b = m[3] != null ? parseNumber(m[3]) : null;
    const unit = span.match(NEXT_WORD)?.[2]?.replace(/\.$/, '');
    // The unit of a size, which a hyphen may join to its number ("14-ounce").
    // "fl oz" and "fluid ounces" are read as their "oz" and "ounces".
    // Size words may come first ("1 generous lb", "3/4 heaped tsp"): the unit after them is the number's own.
    const past = span.slice(sizeWordsLength(span));
    const firstWord = span.match(OWN_UNIT)?.[1];
    const pastWord = past.match(OWN_UNIT)?.[1];
    const ownUnit = !isAnyUnit(firstWord) && isAnyUnit(pastWord) ? pastWord : firstWord;
    // A total in an "x" pack's bracket ("2 x 400g (800g total) cans") is the whole amount, so it scales wherever it sits
    // in the bracket; the bracket's other parts stay with the pack ("2 x 400g (800g total, 2 cups) cans").
    const openAt = text.lastIndexOf('(', m.index);
    const packTotal = packSize && openAt > text.lastIndexOf(')', m.index) && clauseSays(text, m.index) === false;
    if (packTotal) packSize = false;
    // A pack size written before its count ("400g x 2", "1 can x 3"): the count after the "x" is what scales.
    // Both halves of a dual unit ("400g/14oz x 2", "400-450g/14oz x 2", a range in either half) are that one size,
    // so look past the "/" halves for the "x". Either half may be hyphenated ("14-ounce/400g x 2", "400g/14-ounce x 2").
    const spanAfter = (k) => text.slice(matches[k].index + matches[k][0].length, k + 1 < matches.length ? matches[k + 1].index : text.length);
    let j = i;
    while (j + 1 < matches.length && DUAL_UNIT.test(spanAfter(j))) j++;
    const countFollows = COUNT_FOLLOWS.test(spanAfter(j)) && j + 1 < matches.length
      && matches[j + 1][3] == null && /^\d+$/.test(matches[j + 1][1]);
    // A counted pack keeps the size of one container: "1 400g can", "2 (400g) cans", "2-3 (200g) fillets",
    // "2 cans (400g each)". Any other bracket is the measure's own equivalent and scales
    // ("3 eggs (about 150 g)", "2 tbsp (30 ml)", "2 x 400g tins (about 3 cups)").
    let countedPack = false;
    let bare = false; // this number is a pack size behind a count ("400g" in "1 400g can")
    if (i > 0 && !packSize) {
      const prev = matches[i - 1];
      const prevEnd = prev.index + prev[0].length;
      const gap = text.slice(prevEnd, m.index);
      const open = text.lastIndexOf('(', m.index);
      const closeBefore = text.lastIndexOf(')', m.index);
      // "14 oz / 400 g": the bracket opened before the previous number, so this number
      // is the same pack. Reuse the bracket's verdict instead of asking again, unless this part of the bracket says
      // otherwise ("400g each, 800g total"). The previous number's own part may have said "each" ("400g each,
      // 2 cups, 800g total"), so a part that says neither takes the verdict for the bracket without that part.
      if (open !== -1 && open > closeBefore && text.lastIndexOf('(', prev.index) === open) {
        countedPack = clauseSays(text, m.index) ?? (bracketPack?.open === open ? bracketPack.pack : prevCountedPack);
      } else if (gap.includes('(')) {
        const count = prev[3] == null && /^\d+$/.test(prev[1]) ? Number(prev[1]) : null;
        countedPack = bracketIsPack(text, prevEnd, m.index, count, true, prevSize);
        bracketPack = { open, pack: bracketIsPack(text, prevEnd, m.index, count, false, prevSize) };
      } else if (barePackSize(gap, text.slice(end), prevWasMeasure)) {
        // "1 400g can", "1 400g/14oz can", "1 12 fl oz (355 ml) can": barePackSize reads every half of a dual unit.
        countedPack = true;
        bare = true;
      } else if (prevCountedPack && DUAL_UNIT.test(gap)) {
        // "1 400g/14oz can": the other unit of a pack size kept above is the same pack, and a bracket after it goes with
        // that pack ("1 400g/14oz (about 2 cups) can").
        countedPack = true;
        bare = prevSize === 'pack';
      }
      // A length behind a count is the size of one piece, wherever it stands ("2 steaks, 1 inch thick").
      if (leadCount != null && LENGTH.test(ownUnit ?? '')) countedPack = true;
    }
    if (packTotal) bracketPack = { open: openAt, pack: true };
    // Percentages ("5% fat"), pack sizes (the 400 in "2 x 400g", "400g x 2" and "2 (400g) cans") and broken
    // numbers ("1/0", and a range that goes down) stay as written.
    if (packSize || countedPack || countFollows || /^\s*%/.test(span) || !a || (m[3] != null && !(b?.value >= a.value))) {
      out += m[0];
      // An "x" pack size with a bracket and then a container ("2 x 400g (about 2 cups) cans"): as for a pack size
      // behind a count, the size and the whole bracket stay, whatever the bracket holds, and the container agrees.
      // A bracket with a total keeps the "x" rules below, so the total scales ("2 x 400g (2 cups, 800g total) cans").
      let reach = packSize && countShown != null ? packBracketLength(text.slice(end)) : 0;
      if (reach && TOTAL.test(text.slice(end, end + reach))) reach = 0;
      if (reach) {
        const stop = matches.find((n) => n.index >= end + reach)?.index ?? text.length;
        out += text.slice(end, end + reach) + agree(text.slice(end + reach, stop), countShown);
        last = skipTo = stop;
        packSize = false;
        prevCountedPack = true;
        prevSize = 'pack';
        continue;
      }
      // The count word follows the pack ("2 (400g) cans", "1 400g can"), so it agrees with the count.
      // A number kept inside a bracket must not lend that count to the words still inside it
      // ("1 jar (about 2 cups)"): copy through the closing bracket, then agree what follows. When a container
      // comes before the bracket, the count is that container's, so agreeAfterBracket decides
      // ("1 bag (500g each) tortilla chips" stays).
      if (countedPack && countShown != null) {
        const open = text.lastIndexOf('(', m.index);
        const closeBefore = text.lastIndexOf(')', m.index);
        if (open > closeBefore) {
          const closeAt = span.indexOf(')');
          const after = closeAt === -1 ? '' : span.slice(closeAt + 1);
          const before = text.slice(0, open).match(/([A-Za-zÀ-ÖØ-öø-ÿ]+)\s*$/)?.[1]?.toLowerCase() ?? '';
          const agreed = wordsAfterBracket(m.index, after)
            ?? (CONTAINERS.has(before) ? agreeAfterBracket(after, leadCount) : agree(after, countShown));
          out += closeAt === -1 ? span : span.slice(0, closeAt + 1) + agreed;
        } else {
          out += agree(span, countShown);
        }
        last = nextStart;
      }
      // "2 x 400g/14oz" and "2 x 400g (14 oz)": the other unit is the same pack, so it stays too.
      // A later equivalent ("tins (about 3 cups)") is a different measure and scales below.
      const wasPackSize = packSize;
      packSize = packSize && i + 1 < matches.length && (DUAL_UNIT.test(span) || packParen(span));
      // "2 x 400g tins" at ½ is "1 x 400g tin": after the last size of an "x" pack, the container word
      // agrees with the count. Only a size unit is skipped first, so "2 x 1 cup" keeps its cup.
      if (wasPackSize && !packSize && countShown != null) {
        const size = leadingPack(span);
        if (size && !size.trimStart().startsWith('(')) {
          out += size + agree(span.slice(size.length), countShown);
          last = nextStart;
        }
      }
      // A kept number that owns the `)` ("2 (800g total, 5% fat) cans"): the words after it are decided for the
      // bracket too.
      const keptClose = span.indexOf(')');
      if (last !== nextStart && keptClose !== -1) {
        const agreed = wordsAfterBracket(m.index, span.slice(keptClose + 1));
        if (agreed != null) {
          out += span.slice(0, keptClose + 1) + agreed;
          last = nextStart;
        }
      }
      prevCountedPack = countedPack;
      prevSize = bare ? 'pack' : null;
      continue;
    }
    // Size words may follow the "x" ("2 x large 800g tins"), and the "x" may be a capital ("2 X 400g").
    const afterX = span.match(/^\s*[xX×]/) ? span.slice(span.match(/^\s*[xX×]/)[0].length) : null;
    packSize = afterX != null && /^\s*$/.test(afterX.slice(sizeWordsLength(afterX))) && i + 1 < matches.length;
    prevCountedPack = false;
    prevWasMeasure = isMeasureUnit(unit);
    prevSize = isSizeUnit(ownUnit) ? 'scaled' : null;
    const [styleA, styleB] = b ? rangeStyles(a, b) : [a];
    const exact = { lo: a.value * factor, hi: (b ?? a).value * factor, about: false };
    const counted = past.match(NEXT_WORD)?.[2]?.replace(/\.$/, '');
    const count = isSizeUnit(ownUnit) ? null : quarters(exact.lo, exact.hi, counted ?? ''); // null: a weight, volume or length
    const sizeUnit = /^ounces?$/i.test(ownUnit ?? '') ? 'oz' : ownUnit ?? unit; // written out, it is as exact as "oz"
    const { lo, hi, about } = count ?? exact;
    const write = (value, style, written) => (count
      ? formatCount(value, style, GROUPED.test(written))
      : formatScaled(value, style, sizeUnit, GROUPED.test(written)));
    let scaled = write(lo, styleA, m[1]);
    let topText = scaled;
    if (b && !(count && lo === hi)) {
      topText = write(hi, styleB, m[3]);
      scaled += m[2] + topText;
    }
    if (about && !HEDGE_BEFORE.test(text.slice(0, m.index)) && !HEDGE_AFTER.test(text)) scaled = `about ${scaled}`;
    // Keep the count word in agreement: "1 can" → "2 cans", "1½ cups" → "¾ cup". It agrees with the number as
    // written, which may be rounded: 1.02 cups is shown as "about 1", so it is "about 1 cup".
    formatted = true;
    const shown = parseNumber(topText)?.value ?? hi;
    // A weight or volume is not a count: "400g can" doubled is "800g can", so the word after it stays as written.
    const agreeOwn = (part) => (isSizeUnit(ownUnit) ? part : agree(part, shown));
    // A total inside a bracket that follows a count ("2 (400g each, 800g total) cans") is not the count, and a later
    // part of the bracket keeps that count. Whichever clause owns the `)`, the words after it are decided once for
    // the bracket (wordsAfterBracket): "2 (800g total, 2 cups) cans" and "2 (2 cups, 800g total) cans" agree alike.
    out += scaled;
    const closeAt = span.indexOf(')');
    const isTotal = countShown != null && text.lastIndexOf('(', m.index) > text.lastIndexOf(')', m.index)
      && clauseSays(text, m.index) === false;
    if (!isTotal) {
      // A size is not a count either ("400g (400g total) can"), so it gives no count to agree with.
      if (!isSizeUnit(ownUnit)) countShown = shown;
      if (i === 0 && !isSizeUnit(ownUnit) && !isMeasureUnit(ownUnit)) {
        leadCount = shown;
        leadWritten = m[3] == null && /^\d+$/.test(m[1]) ? Number(m[1]) : null;
      }
    }
    const agreed = closeAt === -1 ? null : wordsAfterBracket(m.index, span.slice(closeAt + 1));
    if (agreed != null) out += agreeOwn(span.slice(0, closeAt + 1)) + agreed;
    else if (isTotal && closeAt !== -1) out += agreeOwn(span.slice(0, closeAt + 1)) + span.slice(closeAt + 1);
    else out += agreeOwn(span);
    last = nextStart;
  }
  out += text.slice(last);
  // Rounding can print the same text ("about 1 cup" × 6.1/6). A number was still scaled; only text with
  // no usable number ("a good amount", "5%") stays words.
  if (!formatted) return keep('words');
  // Same text after rounding: show the creator's own characters ("1⁄2 cup" with the fraction slash), not the
  // normalised "1/2 cup", so the row does not read as changed.
  return { amount: out === text ? original : out, original, scaled: true, reason: 'scaled' };
}

/** Scale one ingredient; adds `scaled` (boolean), `originalAmount` and `scaleReason`. */
export function scaleIngredient(ing, factor) {
  const amount = ing.basis === 'unstated' ? null : ing.amount;
  const r = scaleAmount(amount, factor);
  return { ...ing, amount: r.amount, scaled: r.scaled, originalAmount: r.original, scaleReason: r.reason };
}

/**
 * A copy of the recipe with every ingredient scaled, plus
 * `scale: { factor, scaled, kept, unstated }`: how many amounts changed, how many kept the
 * creator's words (words or per-unit rates) and how many had no amount to begin with.
 * Steps, nutrition (per serving / per item) and everything else keep their values. The result is a deep copy
 * (recipes are plain JSON data), so changing it never changes the input.
 */
export function scaleRecipe(recipe, factor) {
  const scale = { factor, scaled: 0, kept: 0, unstated: 0 };
  const copy = structuredClone(recipe);
  const components = (copy.components ?? []).map((c) => ({
    ...c,
    ingredients: (c.ingredients ?? []).map((ing) => {
      const s = scaleIngredient(ing, factor);
      if (s.scaled) scale.scaled++;
      else if (s.scaleReason === 'words' || s.scaleReason === 'per-unit') scale.kept++;
      else if (s.scaleReason === 'unstated') scale.unstated++;
      return s;
    }),
  }));
  return { ...copy, components, scale };
}

/**
 * How many the recipe makes, when `serves` says so plainly: "4" → { count: 4, unit: null },
 * "10 bowls" → { count: 10, unit: 'bowls' }, "about 12 nuggets" → { count: 12, unit: 'nuggets' }.
 * Returns null for rates ("2 thighs per person"), "not stated", and anything with two
 * different numbers ("2 large or 4 smaller sandwiches"). Text in brackets is ignored.
 */
export function parseServes(serves) {
  const read = readServes(serves);
  return read && { count: read.count, unit: read.unit };
}

// parseServes plus `after`: the text after the unit word, so servingCount reads on from the count, not from the start.
function readServes(serves) {
  if (typeof serves !== 'string') return null;
  const s = serves.replace(/\([^)]*\)/g, ' ').trim();
  if (!s || PER.test(s)) return null;
  const found = [...s.matchAll(QTY)];
  if (!found.length || found.some((m) => m[3] != null)) return null;
  const values = [...new Set(found.map((m) => parseNumber(m[1])?.value))];
  if (values.length !== 1 || !(values[0] > 0)) return null;
  const first = found[0];
  const rest = s.slice(first.index + first[0].length);
  const word = rest.match(/^\s*(?:×\s*)?(\p{L}[\p{L}-]*)/u); // "1 × loaf" makes a loaf
  const unit = word?.[1] ?? null;
  return { count: values[0], unit: unit && !/^(or|and|to|in|on)$/i.test(unit) ? unit : null, after: rest.slice(word?.[0].length ?? 0) };
}

/** Words that make a `serves` count a number of servings rather than a number of items. */
export const SERVING_UNITS = /^(?:servings?|portions?|people|persons?|bowls?|plates?|meals?)$/i;

/** Words that only say how big a serving is: "4 generous servings", "2 large portions". */
const SERVING_SIZES = /^(?:generous|large|small|big|hearty|medium|good|decent|full|regular|modest|light|smaller|larger|bigger)$/i;

/**
 * The number of servings `serves` states, or null: "4", "4 servings", "4 generous servings", "10 bowls" → a number;
 * "about 12 nuggets", "9 rolls", "4 large burritos" and anything parseServes can't read → null. A count of items is
 * not a count of servings, so it never scales to a household.
 */
export function servingCount(serves) {
  const s = readServes(serves);
  if (!s) return null;
  let unit = s.unit;
  // A size word is not the unit: look at the word after it ("generous servings", but "large burritos").
  // Only the words after the count count: "Large pot makes 4 large servings" is 4 servings.
  if (unit && SERVING_SIZES.test(unit)) unit = s.after.match(/^\s+(\p{L}[\p{L}-]*)/u)?.[1] ?? '';
  return unit == null || SERVING_UNITS.test(unit) ? s.count : null;
}

/**
 * Factor to go from the servings a recipe makes to `target` servings, or null when `serves` is not a serving count
 * (servingCount: "4", "4 servings", but not "9 rolls" or "2 thighs per person").
 */
export function factorFor(recipe, target) {
  const count = servingCount(recipe?.serves);
  const t = Number(target);
  if (count == null || !Number.isFinite(t) || t <= 0) return null;
  return t / count;
}

/** "×2", "×½", "×1.25": how a factor reads on a badge. */
export function formatFactor(factor) {
  return `×${formatFraction(factor)}`;
}
