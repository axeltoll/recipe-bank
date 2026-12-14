// Word forms for search, shared by lib/filter.mjs (and so by the dashboard, served at /lib/words.mjs) and the tests.
// Pure functions, no DOM. Search compares whole words in one singular form on both sides, so "eggs" finds "egg" and
// "egg" finds "eggs"; it never looks for the singular inside a word (no "pea" in "peanut", no "oat" in "coated").

const IRREGULAR = new Map([
  ['leaves', 'leaf'], ['loaves', 'loaf'], ['halves', 'half'],
  ['potatoes', 'potato'], ['tomatoes', 'tomato'],
  ['chillies', 'chilli'], ['chilies', 'chili'],
]);
// Plurals where only the s goes, though a rule below would take more: words in -ie (not "cooky"), -oe (not "sho"),
// -che (not "brioch") and -sse (not "mouss"). Add a word here when its singular ends in one of these.
const DROP_S = new Set([
  'cookies', 'brownies', 'pies', 'smoothies', 'veggies', 'calories', 'hoagies', 'pierogies', 'rotisseries',
  'patisseries', 'charcuteries', 'brasseries', 'zombies', 'baggies', 'foodies', 'sweeties',
  'shoes', 'toes', 'hoes', 'canoes', 'floes', 'oboes', 'sloes', 'roes', 'aloes', 'foes', 'tiptoes', 'horseshoes',
  'brioches', 'quiches', 'ganaches', 'cloches', 'tranches', 'cliches', 'creches', 'pastiches',
  'mousses', 'demitasses',
]);

/** One (singular) form of a word. Both what is typed and what is searched go through it. */
export function stem(word) {
  const w = String(word ?? '').toLowerCase();
  let s = w;
  if (IRREGULAR.has(w)) s = IRREGULAR.get(w);
  else if (DROP_S.has(w)) s = w.slice(0, -1);
  else if (/(ch|sh|x|ss)es$/.test(w)) s = w.slice(0, -2);
  else if (/oes$/.test(w)) s = w.slice(0, -2); // mangoes, heroes; the -oe words are in DROP_S
  else if (/[^aeiou]ies$/.test(w)) s = `${w.slice(0, -3)}y`;
  else if (/[^s]s$/.test(w)) s = w.slice(0, -1);
  return s.length < 3 ? w : s;
}

// Phrases that are not food words of their own: blanked before the words are made singular, so "olives" does not
// find "olive oil" and "peppers" does not find "black pepper".
const BLANKED = /\b(?:olive[\s-]+oils?|(?:black|white|cayenne)[\s-]+peppers?)\b/g;
// Where a phrase cannot go on: punctuation between words, and the place of a blanked phrase. Otherwise "ground black
// pepper, chicken" would read as "ground chicken".
const BREAKS = /[|,;:()[\]\/!?]|\.(?=\s|$)/;

/**
 * The words of `text` in singular form, with a space at both ends: " egg olive ". Words that a phrase may not join
 * (see BREAKS) are kept apart by " | ": "Two eggs, fried" gives " two egg | fried ".
 */
export function wordForms(text) {
  const parts = String(text ?? '').toLowerCase().replace(BLANKED, '|').split(BREAKS)
    .map((part) => part.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem).join(' '))
    .filter(Boolean);
  return ` ${parts.join(' | ')} `;
}

/** Whole phrases that mean the same thing. One group per line; add a line to teach search a new pair (any length). */
export const SAME = [
  ['yogurt', 'yoghurt'],
  ['cilantro', 'coriander'],
  ['scallion', 'spring onion', 'green onion'],
  ['chili', 'chilli'],
  ['arugula', 'rocket'],
  ['cornstarch', 'cornflour'],
  ...['beef', 'pork', 'chicken', 'lamb', 'turkey'].map((m) => [`ground ${m}`, `minced ${m}`, `${m} mince`]),
];

// Singular form of a phrase -> the singular forms of every phrase of its group (padded with spaces, ready to find).
const GROUPS = new Map();
for (const group of SAME) {
  const forms = group.map((p) => wordForms(p));
  for (const f of forms) GROUPS.set(f.trim(), forms);
}

/** The most words in one phrase of SAME: search tries typed spans up to this length. */
export const PHRASE_WORDS = Math.max(...SAME.flat().map((p) => p.split(/\s+/).length));

/** The phrases (as wordForms strings) that mean the same as the typed words, or null. `words` are already singular. */
export function sameAs(words) {
  return GROUPS.get(words.join(' ')) ?? null;
}
