// Finding a recipe the way a person types: accents, commas, a creator's handle; checked on the real bank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { filterRecipes, matchesSearch } from '../lib/filter.mjs';
import { renderFilters } from '../public/features/filters.mjs';
import { renderPicker } from '../public/features/packs.mjs';
import { exportPack, packLink, packFromLink } from '../lib/pack.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const DIR = resolve(import.meta.dirname, '..', 'recipes');
const RECIPES = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')));
const found = (q) => filterRecipes(RECIPES, { q }).map((r) => r.id).sort();

test('search: a letter typed without its accent finds the accented one, however the accent is stored', () => {
  assert.deepEqual(found('jalapeno-popper'), ['jalapeno-popper-smash-burgers']);
  assert.deepEqual(found('jalapeño'), found('jalapeño'), 'a decomposed ñ is the same letter');
  const swedish = makeRecipe('kottbullar', 1, { title: 'Köttbullar med gräddsås' });
  for (const q of ['köttbullar', 'KÖTTBULLAR', 'kottbullar', 'graddsas']) assert.ok(matchesSearch(swedish, q), q);
  // An accent that is typed counts: "öl" (beer) is not in "Olive oil".
  assert.equal(matchesSearch(makeRecipe('oil', 2, { title: 'Olive oil dip' }), 'öl'), false);
});

test('search: the curly quotes a phone types match the straight ones in a recipe, and the other way round', () => {
  assert.deepEqual(found('Alf’s'), found("Alf's"));
  assert.deepEqual(found("Alf's"), ['jalapeno-popper-smash-burgers']);
  assert.deepEqual(found('"banana water"'), ['banana-milk']);
});

test('search: commas between words separate them, as in the placeholder "Dish, creator, ingredient…"', () => {
  assert.deepEqual(found('chicken, garlic'), found('chicken garlic'));
  assert.deepEqual(found('feta,pasta'), ['feta-chicken-pasta-bake']);
  assert.equal(found(' , ').length, RECIPES.length, 'commas alone search for nothing');
});

test('search: a creator is found by the handle the recipe page shows', () => {
  assert.deepEqual(found('@dimsimlim'), ['pad-kra-pao-pork']);
  assert.deepEqual(found('LouisHowardpt'), found('Louis Howard'));
});

test('packs: "Find a recipe…" reads what is typed the way the main search does', () => {
  const picks = (q) => [...renderPicker(RECIPES, new Set(), q).matchAll(/data-pick="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(picks('jalapeno'), ['jalapeno-popper-smash-burgers']);
  assert.deepEqual(picks('feta, pasta'), ['feta-chicken-pasta-bake']);
  assert.deepEqual(picks('@dimsimlim'), ['pad-kra-pao-pork']);
  assert.deepEqual(picks('pistachio'), []);
});

test('the nutrition hint covers every basis the bank uses: per serving, per piece and the whole recipe', () => {
  const whole = RECIPES.filter((r) => /whole/.test(r.nutrition?.per ?? ''));
  assert.ok(whole.length, 'the bank has figures for a whole recipe');
  assert.match(renderFilters(RECIPES, {}, { sections: ['nutrition'] }), /per serving, per piece or for the whole recipe/);
});

test('packs: a link cut short on the way (a chat or mail that shortens it) is called damaged, wherever the cut falls', () => {
  const link = packLink(exportPack([RECIPES.find((r) => r.id === 'banana-milk')]), 'http://127.0.0.1:4780/');
  for (const cut of [1, 2, 3, 4, 500, 2000]) {
    const read = packFromLink(link.slice(0, -cut));
    assert.equal(read.ok, false);
    assert.deepEqual(read.errors, ['This pack link is damaged or incomplete.'], `${cut} characters missing`);
  }
  assert.equal(packFromLink(link).ok, true);
});
