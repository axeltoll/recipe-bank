import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { stem, wordForms, SAME, PHRASE_WORDS } from '../lib/words.mjs';
import { matchesText, matchesSearch, searchText } from '../lib/filter.mjs';

const finds = (text, q) => matchesText(text, q);

test('stem: one singular form (rule 3)', () => {
  const cases = {
    eggs: 'egg', lemons: 'lemon', leaves: 'leaf', loaves: 'loaf', halves: 'half', potatoes: 'potato', tomatoes: 'tomato',
    chillies: 'chilli', chilies: 'chili', peaches: 'peach', dishes: 'dish', boxes: 'box', glasses: 'glass',
    cookies: 'cookie', brownies: 'brownie', pies: 'pie', smoothies: 'smoothie', veggies: 'veggie', calories: 'calorie',
    berries: 'berry', cherries: 'cherry', peas: 'pea', oats: 'oat', hummus: 'hummu', couscous: 'couscou',
    asparagus: 'asparagu', gas: 'gas', as: 'as', ties: 'tie', boss: 'boss', egg: 'egg',
  };
  for (const [word, one] of Object.entries(cases)) assert.equal(stem(word), one, word);
});

test('stem: -o words with es, and -oe, -che, -sse and -ie words with only an s, are one form with their singular', () => {
  const cases = {
    mangoes: 'mango', mangos: 'mango', heroes: 'hero', avocados: 'avocado', brioches: 'brioche', quiches: 'quiche',
    ganaches: 'ganache', mousses: 'mousse', hoagies: 'hoagie', pierogies: 'pierogie', rotisseries: 'rotisserie',
    shoes: 'shoe', toes: 'toe', sloes: 'sloe', hoes: 'hoe', roes: 'roe', foes: 'foe', mezzes: 'mezze', ceviches: 'ceviche',
    blondies: 'blondie', bries: 'brie', toasties: 'toastie', sarnies: 'sarnie', bouillabaisses: 'bouillabaisse',
    'p\u00e2tisseries': 'p\u00e2tisserie', 'cr\u00e8ches': 'cr\u00e8che',
  };
  for (const [word, one] of Object.entries(cases)) {
    assert.equal(stem(word), one, word);
    assert.equal(stem(one), one, `${one} stays`);
  }
  // Still apart: a different word, a shorter word, or a spelling that is no singular.
  const apart = [
    ['bites', 'bit'], ['canes', 'can'], ['toes', 'to'], ['ties', 'ty'], ['peas', 'peanut'], ['oats', 'coated'],
    ['boss', 'bos'], ['hoagies', 'hoagy'], ['brioches', 'brioch'], ['mousses', 'mouss'], ['berries', 'berrie'],
    ['shoes', 'sho'], ['peaches', 'peache'],
  ];
  for (const [a, b] of apart) assert.notEqual(stem(a), stem(b), `${a} / ${b}`);
  for (const w of ['gas', 'as', 'boss']) assert.equal(stem(w), w, w);
});

test('rule 2: the -o, -oe, -che, -sse and -ie plurals find their singular and the other way round', () => {
  assert.ok(finds('Two ripe mangoes', 'mango'));
  assert.ok(finds('A mango', 'mangoes'));
  assert.ok(finds('Brioche buns', 'brioches'));
  assert.ok(finds('Mini quiches', 'quiche'));
  assert.ok(finds('Chocolate mousse', 'mousses'));
  assert.ok(finds('Philly hoagies', 'hoagie'));
  assert.ok(!finds('peanut butter', 'peas'));
  assert.ok(!finds('coated chicken', 'oats'));
});

test('stem: the listed -ves words end in f; every other -ves word keeps its v; -zzes and -tzes lose es', () => {
  const cases = {
    knives: 'knife', calves: 'calf', shelves: 'shelf', halves: 'half', leaves: 'leaf', loaves: 'loaf',
    fizzes: 'fizz', spritzes: 'spritz', blitzes: 'blitz',
    olives: 'olive', chives: 'chive', cloves: 'clove', sieves: 'sieve', grooves: 'groove', endives: 'endive',
    glazes: 'glaze',
  };
  for (const [word, one] of Object.entries(cases)) {
    assert.equal(stem(word), one, word);
    assert.equal(stem(one), one, `${one} stays`);
  }
  for (const w of ['olif', 'chif', 'clof', 'sief']) assert.notEqual(stem(w), stem(`${w.slice(0, -1)}ves`), w);
  assert.ok(finds('Two sharp knives', 'knife'));
  assert.ok(finds('A lemon spritz', 'spritzes'));
  assert.ok(finds('Green olives', 'olive'));
});

test('stem: -oe words not on a list keep their e; -o words with es still lose it', () => {
  const cases = {
    joes: 'joe', woes: 'woe', does: 'doe', throes: 'throe', mistletoes: 'mistletoe', snowshoes: 'snowshoe',
    pekoes: 'pekoe', toes: 'toe', shoes: 'shoe',
    mangoes: 'mango', heroes: 'hero', echoes: 'echo', tomatoes: 'tomato', potatoes: 'potato',
  };
  for (const [word, one] of Object.entries(cases)) assert.equal(stem(word), one, word);
  assert.ok(finds('Sloppy Joe sliders', 'joes'));
  assert.ok(finds('Sloppy joes', 'joe'));
});

test('wordForms: singular words with a space at both ends, and the blanked phrases (rule 5)', () => {
  assert.equal(wordForms('Two Eggs, fried'), ' two egg | fried ');
  assert.equal(wordForms('Ground black pepper, chicken'), ' ground | chicken ');
  assert.equal(wordForms('1.5 kg beef. Mince it'), ' 1 5 kg beef | mince it ');
  assert.equal(wordForms(''), '  ');
  assert.ok(!wordForms('1 tbsp olive oil').includes('olive'));
  assert.ok(!wordForms('black pepper and White Pepper, cayenne pepper').includes('pepper'));
  assert.ok(wordForms('red pepper flakes').includes(' pepper '));
  assert.ok(!wordForms('olive-oil spray, black  pepper').includes('olive'));
  assert.ok(!wordForms('olive-oil spray, black  pepper').includes('pepper'));
});

test('rule 2: whole words match in one form on both sides', () => {
  assert.ok(finds('Fried egg on toast', 'eggs'));
  assert.ok(finds('Two eggs', 'egg'));
  assert.ok(finds('Juice of 2 lemons', 'lemon'));
  assert.ok(finds('A lemon', 'lemons'));
  assert.ok(finds('Cherry tomatoes', 'tomato'));
  assert.ok(finds('A tomato', 'tomatoes'));
  assert.ok(finds('Soft burger buns', 'bun'));
  assert.ok(finds('A bun', 'buns'));
  assert.ok(finds('One leaf', 'leaves'));
});

test('rule 2: the singular is never looked for inside a word', () => {
  assert.ok(!finds('peanut butter', 'peas'));
  assert.ok(!finds('coated chicken', 'oats'));
  assert.ok(!finds('ten minutes', 'nuts'));
  assert.ok(finds('peanut butter', 'pea'), 'rule 1 still finds it inside a word');
  assert.ok(finds('chicken', 'chick'), 'rule 1: while typing');
});

test('rule 1 and accents keep working', () => {
  assert.ok(finds('Jalapeño', 'jalapeno'));
  assert.ok(finds('Jalapeño', 'jalapeños'));
  assert.ok(!finds('olive', 'öl'));
  assert.ok(finds('Gochujang mayo', 'gochujang, mayo'));
  assert.ok(finds('', ''));
});

test('rule 4: whole phrases that mean the same', () => {
  assert.ok(finds('Greek yoghurt', 'yogurt'));
  assert.ok(finds('Greek yogurt', 'yoghurt'));
  assert.ok(finds('Greek yoghurt', 'greek yogurt'));
  assert.ok(finds('Fresh coriander', 'cilantro'));
  assert.ok(finds('Chopped cilantro', 'coriander'));
  assert.ok(finds('Spring onions', 'scallions'));
  assert.ok(finds('2 green onions', 'scallion'));
  assert.ok(finds('Sliced scallion', 'spring onion'));
  assert.ok(finds('Chilli powder', 'chili powder'));
  assert.ok(finds('Chillies', 'chili'));
  assert.ok(finds('Chili flakes', 'chilli'));
  assert.ok(finds('Minced beef', 'ground beef'));
  assert.ok(finds('Beef mince', 'ground beef'));
  assert.ok(finds('Ground pork', 'minced pork'));
  assert.ok(finds('Turkey mince', 'ground turkey'));
  assert.ok(finds('Rocket leaves', 'arugula'));
  assert.ok(finds('Cornflour slurry', 'cornstarch'));
  assert.ok(SAME.every((g) => g.length >= 2));
});

test('rule 4: only whole phrases, so a part of one does not match', () => {
  assert.ok(!finds('Ground cumin and minced garlic', 'ground beef'));
  assert.ok(!finds('Spring rolls', 'scallion'));
  assert.ok(!finds('Green beans', 'scallion'));
  assert.ok(!finds('Rocketship', 'arugula'));
});

test('a phrase does not run over punctuation, a blanked phrase or from one field into the next', () => {
  assert.ok(!finds('Freshly ground black pepper, chicken breast', 'minced chicken'));
  assert.ok(!finds('Freshly ground black pepper chicken breast', 'minced chicken'));
  assert.ok(!finds('Cumin, ground. Beef stock', 'beef mince'));
  const r = { title: 'Spice rub, ground', summary: '', tags: ['beef'], components: [] };
  assert.ok(!matchesSearch(r, 'minced beef'), 'title and tag are separate fields');
  assert.ok(matchesSearch(r, 'ground beef'), 'typed words still match one by one');
  assert.ok(finds('Freshly ground black pepper, chicken breast', 'ground chicken'), 'rule 1 is untouched');
});

test('the break marker is never a word', () => {
  assert.ok(!finds('Chicken, beef. Rice', '|'));
  assert.ok(!finds('Chicken and beef', '|'));
  assert.ok(!finds('Chicken, beef', 'chicken | beef'));
  const r = { title: 'Chicken', summary: 'Beef', components: [] };
  assert.ok(!matchesSearch(r, '|'), 'fields are joined by the marker');
  assert.ok(matchesSearch(r, 'chicken beef'));
});

test('a typed accent counts on whole words too', () => {
  assert.ok(!finds('cafe', 'café'));
  assert.ok(!finds('rose water', 'rosé'));
  assert.ok(!finds('ol', 'öl'));
  assert.ok(finds('Café au lait', 'café'));
  assert.ok(finds('Jalapeños', 'jalapeño'));
  assert.ok(finds('Jalapeño', 'jalapeños'));
  assert.ok(finds('jalapenos', 'jalapeno'));
  assert.ok(finds('Two jalapeños', 'jalapeno'));
});

test('search tries phrases as long as the longest one in SAME', () => {
  const longest = Math.max(...SAME.flat().map((p) => p.split(' ').length));
  assert.equal(PHRASE_WORDS, longest);
  assert.ok(PHRASE_WORDS >= 2);
});

test('words typed apart still match as before, also when the phrase is absent', () => {
  assert.ok(finds('Ground spices. Beef stew', 'ground beef'));
  assert.ok(finds('Green beans and onion', 'green onion'));
});

test('rule 5: olive oil and black, white or cayenne pepper do not give olives or peppers', () => {
  assert.ok(!finds('2 tbsp olive oil', 'olives'));
  assert.ok(!finds('Black pepper, white pepper, cayenne pepper', 'peppers'));
  assert.ok(finds('Green olives', 'olives'));
  assert.ok(finds('Two red peppers', 'peppers'));
  assert.ok(finds('Olive oil', 'olive'), 'rule 1 is untouched');
  assert.ok(finds('Olive oil', 'olive oil'));
});

test('matchesSearch gives the same answers as matchesText on a recipe', () => {
  const r = { title: 'Egg fried rice', summary: '', components: [{ name: 'Rice', ingredients: [{ item: 'Spring onions', key: 'scallion' }] }] };
  for (const q of ['eggs', 'scallions', 'green onion', 'peas', 'rice egg']) assert.equal(matchesSearch(r, q), matchesText(searchText(r), q), q);
  assert.ok(matchesSearch(r, 'eggs'));
  assert.ok(!matchesSearch(r, 'peas'));
});

// The matcher as it was before word forms, to prove no word finds fewer recipes.
const tidy = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const withoutAccents = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');
const oldMatches = (r, q) => {
  const words = tidy(q).split(/[\s,]+/).filter(Boolean);
  const hay = tidy(searchText(r));
  const plain = withoutAccents(hay);
  return words.every((w) => hay.includes(w) || plain.includes(w));
};

test('no word of the bank finds fewer recipes than before', async () => {
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  const recipes = [];
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.json'))) recipes.push(JSON.parse(await readFile(join(dir, f), 'utf8')));
  const words = new Set(['eggs', 'lemons', 'yogurt', 'cilantro', 'chili', 'buns', 'ground beef', 'chili powder']);
  for (const r of recipes) for (const w of tidy(searchText(r)).split(/[^\p{L}\p{N}]+/u)) if (w) words.add(w);
  for (const w of words) {
    for (const r of recipes) {
      if (oldMatches(r, w)) assert.ok(matchesSearch(r, w), `"${w}" no longer finds ${r.id}`);
    }
  }
});
