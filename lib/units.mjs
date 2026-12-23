// Units as words, for a screen reader: "2 tbsp" is drawn, "2 tablespoons" is read. DOM-free and tested.
import { esc } from './format.mjs';

/** The abbreviations and their words, one and many. Everything else is read as it is written. */
const UNITS = {
  tbsp: ['tablespoon', 'tablespoons'],
  tsp: ['teaspoon', 'teaspoons'],
  g: ['gram', 'grams'],
  kg: ['kilogram', 'kilograms'],
  ml: ['millilitre', 'millilitres'],
  l: ['litre', 'litres'],
  oz: ['ounce', 'ounces'],
  lb: ['pound', 'pounds'],
  cm: ['centimetre', 'centimetres'],
  min: ['minute', 'minutes'],
  h: ['hour', 'hours'],
};
const GLYPHS = {
  '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6,
  '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8,
};
const GLYPHS_IN = Object.keys(GLYPHS).join('');
const GLYPH = `[${GLYPHS_IN}]`;
// "1 1/2" and "1-½" (any dash) are one number, as in the timers and the scaling; of a range the last number counts.
// It never starts inside a number, but after a unit's slash it does ("100g/3.5oz").
const NUMBER = `(?<![\\d.,]|[\\d${GLYPHS_IN}][/⁄])(?:\\d+(?:\\s+|\\s*[-‐‑–—]\\s*)(?:\\d+[/⁄]\\d+|${GLYPH})|\\d+[/⁄]\\d+|\\d*${GLYPH}|\\d+(?:[.,]\\d+)*)`;
const END = '(?![\\p{L}\\d])(\\.(?=\\s+\\p{L}))?';
// That full stop belongs to the abbreviation ("2 tbsp. of oil"), unless a new sentence starts after it ("2 tbsp. Mix").
const stop = (dot, after) => (dot && /^\s+\p{Lu}/u.test(after) ? '.' : '');
// How much text before or after a unit is looked at: a whole step would make a long hostile one take minutes.
const NEAR = 60;
/** One letter is a unit only right after a number: "2 g", "500g", "14-oz", not "2 L-shaped". */
const AFTER_NUMBER = new RegExp(`(${NUMBER})(\\s*|-)(tbsps?|tsps?|kg|g|ml|l(?!-\\p{L})|oz|lbs?|cm|mins?|h)${END}`, 'giu');
/** "tbsp" and "tsp" are nothing else, so they are read as words after a word too: "2 heaped tbsp". */
const SPOON = new RegExp(`(?<![\\p{L}\\d])(tbsp|tsp)s?${END}`, 'giu');
const COUNT_BEFORE = new RegExp(`(${NUMBER})(?:\\s+\\p{L}+(?:-\\p{L}+)*){0,2}\\s+$`, 'iu');
const MANY_BEFORE = /(?<!\p{L})(?:few|couple|couple of|some|several|two|three|four|five|six)(?:\s+(?:\p{L}+-)?(?:heaped|level|big|small|large))?\s+$/iu;
const ONE_BEFORE = /(?<!\p{L})(?:an?|one|per|each|every|the)\s+$/iu;

const words = (unit) => UNITS[unit.toLowerCase()] ?? UNITS[unit.toLowerCase().replace(/s$/, '')];

/** "1 1/2" → 1.5, "1½" → 1.5, "1,000" → 1000, "1,000.5" → 1000.5, "1,5" → 1.5. */
function valueOf(text) {
  const parts = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? [text.replaceAll(',', '')] : text.replace(',', '.').match(/\d+[/⁄]\d+|\d+(?:\.\d+)?|[^\d\s]/g) ?? [];
  return parts.reduce((sum, p) => {
    const [a, b] = p.split(/[/⁄]/);
    return sum + (GLYPHS[p] ?? (b ? Number(a) / Number(b) : Number(a) || 0));
  }, 0);
}

/** `text` with the abbreviated units written out ("about 2 tbsp" → "about 2 tablespoons"); other text comes back unchanged. */
export function spokenUnits(text) {
  return String(text ?? '')
    .replace(AFTER_NUMBER, (m, n, gap, unit, dot, at, all) => {
      const [one, many] = words(unit);
      const said = gap === '-' ? `${n}-${one}` : `${n} ${valueOf(n) > 1 ? many : one}`; // "a 14-ounce can"
      return said + stop(dot, all.slice(at + m.length, at + m.length + NEAR));
    })
    .replace(SPOON, (m, unit, dot, at, all) => {
      const [one, many] = words(unit);
      const end = stop(dot, all.slice(at + m.length, at + m.length + NEAR));
      const before = all.slice(Math.max(0, at - NEAR), at);
      if (ONE_BEFORE.test(before)) return one + end;
      const n = COUNT_BEFORE.exec(before)?.[1];
      return (MANY_BEFORE.test(before) || (n && valueOf(n) > 1) ? many : one) + end;
    });
}

/**
 * Escaped HTML for a text that may hold units: the text as it is, and when a unit is in it, the words beside it for a
 * screen reader, which skips the drawn half. `hidden` is the class that takes the words off the screen.
 */
export function unitsHtml(text, hidden = 'sr-only') {
  const said = spokenUnits(text);
  return said === String(text ?? '') ? esc(text) : `<span aria-hidden="true">${esc(text)}</span><span class="${hidden}">${esc(said)}</span>`;
}
