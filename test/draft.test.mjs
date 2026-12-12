import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  emptyDraft, draftFromRecipe, recipeFromDraft, slugify, checkDraft, parseTimestamp, formatTimestamp,
  handleFromUrl, emptyIngredient, emptyStep, formatRecipe, today, draftIndexMap, problemField, optionalFieldProblems, describeProblem,
} from '../lib/draft.mjs';
import { validateRecipe } from '../lib/recipe.mjs';
import { validateSchema } from '../lib/json-schema.mjs';
import { videoKey, PLATFORMS } from '../lib/video.mjs';

const DIR = resolve(import.meta.dirname, '..', 'recipes');
const schema = JSON.parse(await readFile(resolve(import.meta.dirname, '..', 'schema', 'recipe.schema.json'), 'utf8'));

async function allRecipes() {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(files.map(async (f) => ({ f, r: JSON.parse(await readFile(join(DIR, f), 'utf8')) })));
}

// A small valid draft, built the way the form builds one.
function filledDraft() {
  const d = emptyDraft('https://youtu.be/TestVideo01?si=share', { date: '2026-11-11' });
  d.id = 'test-toast';
  d.title = 'Test Toast';
  d.summary = 'Bread, toasted.';
  d.creator.name = 'A Creator';
  d.components[0].name = 'Toast';
  Object.assign(d.components[0].ingredients[0], { item: 'Bread', key: 'Bread', amount: '2 slices', basis: 'spoken' });
  Object.assign(d.components[0].steps[0], { text: 'Toast the bread.', t: '0:05' });
  return d;
}

// ---------- round trip ----------

test('recipeFromDraft(draftFromRecipe(r)) deep-equals r for every recipe file', async () => {
  const all = await allRecipes();
  assert.ok(all.length > 0);
  for (const { f, r } of all) assert.deepEqual(recipeFromDraft(draftFromRecipe(r)), r, f);
});

test('every recipe file opens in the editor without problems', async () => {
  const all = await allRecipes();
  const ids = all.map(({ r }) => r.id);
  const keys = all.map(({ r }) => videoKey(r.video));
  for (const { f, r } of all) assert.deepEqual(checkDraft(draftFromRecipe(r), { existingIds: ids, existingVideoKeys: keys }), [], f);
});

test('round trip keeps unknown fields, nulls and absent optional fields as they were', () => {
  const r = {
    id: 'x', title: 'X', status: 'partial', summary: 's', analyzed: '2026-10-12', uploaded: null,
    video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://www.youtube.com/shorts/mhNQ8y5ud0A', start: 3 },
    creator: { name: 'c', handle: null, extraField: [1, 2] },
    tags: [], notes: [], gaps: ['the method'], nutrition: { per: 'serving', calories: 1.5, fat_g: null, custom: 'x' },
    source: {}, schema: 2,
    components: [{
      name: 'a', optional: true,
      ingredients: [{ item: 'Salt', key: 'salt', amount: null, basis: 'unstated', note: '', brand: 'any' }],
      steps: [{ text: 'Do it', t: 17.5, shot: 'close-up' }, { text: 'Then', t: 3725 }, { text: 'Rest' }],
    }],
  };
  assert.deepEqual(recipeFromDraft(draftFromRecipe(r)), r);
});

test('an empty optional field the schema refuses is left out, so a blank form field is never a problem', () => {
  const r = {
    id: 'x', title: 'X', status: 'analyzed', summary: 's', analyzed: '2026-10-12',
    video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://www.youtube.com/shorts/mhNQ8y5ud0A' },
    creator: { name: 'c', handle: '', url: null }, tags: [],
    components: [{ name: 'a', ingredients: [{ item: 'Salt', key: 'salt', amount: null, basis: 'unstated', note: null }], steps: [{ text: 'Do it', t: null }] }],
    nutrition: { per: 'serving', basis: 'spoken', calories: '', protein_g: 4, fat_g: null, note: null },
    source: { evidence: 'captions', quantity_basis: null },
  };
  assert.deepEqual(validateRecipe(r, 'x'), [], 'the server lists this recipe, so it can be opened');
  const draft = draftFromRecipe(r);
  assert.deepEqual(checkDraft(draft), []);
  const saved = recipeFromDraft(draft);
  assert.deepEqual(validateSchema(schema, saved), []);
  assert.ok(!('note' in saved.components[0].ingredients[0]));
  assert.ok(!('handle' in saved.creator));
  assert.equal(saved.creator.url, null, 'a null the schema takes stays');
  assert.equal(saved.nutrition.fat_g, null);
  assert.deepEqual(saved.source, { evidence: 'captions' });
});

test('serves left blank is written as null, other blank optional fields are left out', () => {
  const r = recipeFromDraft(filledDraft());
  assert.equal(r.serves, null);
  for (const k of ['uploaded', 'nutrition', 'notes', 'gaps', 'source']) assert.ok(!(k in r), k);
  assert.ok(!('handle' in r.creator));
  assert.ok(!('note' in r.components[0].ingredients[0]));
  assert.deepEqual(validateRecipe(r, 'test-toast'), []);
});

test('a filled draft becomes a valid recipe with a normalized video, lowercase key and seconds', () => {
  const r = recipeFromDraft(filledDraft());
  assert.deepEqual(r.video, { platform: 'youtube', id: 'TestVideo01', url: 'https://www.youtube.com/shorts/TestVideo01' });
  assert.equal(r.components[0].ingredients[0].key, 'bread');
  assert.equal(r.components[0].steps[0].t, 5);
  assert.equal(r.analyzed, '2026-11-11');
  assert.equal(r.status, 'analyzed');
});

// ---------- amounts ----------

test('a blank amount is always null with basis "unstated", whatever basis was picked', () => {
  const d = filledDraft();
  Object.assign(d.components[0].ingredients[0], { amount: '   ', basis: 'spoken' });
  const ing = recipeFromDraft(d).components[0].ingredients[0];
  assert.equal(ing.amount, null);
  assert.equal(ing.basis, 'unstated');
  assert.deepEqual(checkDraft(d), []);
});

test('an amount typed while the basis is "unstated" is a form problem, reported once', () => {
  const d = filledDraft();
  Object.assign(d.components[0].ingredients[0], { amount: '1 tsp', basis: 'unstated' });
  const problems = checkDraft(d);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /^components\[0\]\.ingredients\[0\]\.basis .*"1 tsp"/);
});

test('"some" as an amount is reported as vague filler', () => {
  const d = filledDraft();
  Object.assign(d.components[0].ingredients[0], { amount: 'Some', basis: 'spoken' });
  assert.match(checkDraft(d).join('\n'), /amount "Some" is vague filler/);
});

test('empty ingredient, step and component rows are left out, and indexes in problems skip them', () => {
  const d = filledDraft();
  d.components[0].ingredients.unshift(emptyIngredient());
  d.components[0].steps.push(emptyStep());
  d.components.unshift({ name: '', ingredients: [emptyIngredient()], steps: [emptyStep()], extra: {} });
  const r = recipeFromDraft(d);
  assert.equal(r.components.length, 1);
  assert.equal(r.components[0].ingredients.length, 1);
  assert.equal(r.components[0].steps.length, 1);
  d.components[1].ingredients[1].item = '';
  assert.deepEqual(checkDraft(d), ['components[0].ingredients[0].item is required']);
});

// ---------- form-level checks ----------

test('checkDraft reports a duplicate id and a duplicate video, but not the recipe being edited', () => {
  const d = filledDraft();
  const problems = checkDraft(d, {
    existingIds: new Set(['test-toast']),
    existingVideoKeys: new Map([['youtube:TestVideo01', 'other-toast']]),
  });
  assert.deepEqual(problems, ['id "test-toast" is already used by another recipe', 'video is already in the bank as "other-toast"']);

  const editing = draftFromRecipe(recipeFromDraft(d));
  assert.deepEqual(checkDraft(editing, { existingIds: ['test-toast'], existingVideoKeys: ['youtube:TestVideo01'] }), []);
});

test('checkDraft passes contract problems through', () => {
  const d = emptyDraft(undefined, { date: '2026-11-11' });
  const problems = checkDraft(d);
  for (const p of ['id must be a kebab-case slug', 'title is required', 'summary is required',
    'creator.name is required', 'components must be a non-empty array']) {
    assert.ok(problems.includes(p), p);
  }
  // The video message names every platform lib/video.mjs accepts, so it is built from PLATFORMS.
  const video = problems.find((p) => p.startsWith('video.url must be a supported '));
  assert.ok(video, 'the video problem is passed through');
  for (const { label } of PLATFORMS) assert.ok(video.includes(label), `${label} is named`);
  // A creator link with another scheme is a contract problem too, pointed at its field.
  d.creator.url = 'javascript:alert(1)';
  const bad = checkDraft(d).find((p) => p.startsWith('creator.url '));
  assert.ok(bad, 'creator.url problem');
  assert.equal(problemField(bad, d), 'creator.url');
  d.status = 'partial';
  assert.ok(checkDraft(d).includes('partial recipes must list gaps'));
});

test('a bad timestamp is reported in the form\'s words only', () => {
  const d = filledDraft();
  d.components[0].steps[0].t = '1:75';
  assert.deepEqual(checkDraft(d), ['components[0].steps[0].t "1:75" is not a time: use m:ss or seconds']);
  assert.equal(recipeFromDraft(d).components[0].steps[0].t, '1:75');
});

test('nutrition numbers are numbers; an all-blank nutrition panel is no nutrition', () => {
  const d = filledDraft();
  d.nutrition = { per: 'slice', basis: 'description', calories: '120', protein_g: '4.5', carbs_g: '', fat_g: 'lots', note: '', extra: {}, blank: {} };
  const r = recipeFromDraft(d);
  assert.deepEqual(r.nutrition, { per: 'slice', basis: 'description', calories: 120, protein_g: 4.5, fat_g: 'lots' });
  assert.deepEqual(checkDraft(d), ['nutrition.fat_g must be a number']);
  // A negative figure is a number, so it is told what is wrong with it.
  d.nutrition.fat_g = '-3';
  assert.deepEqual(checkDraft(d), ['nutrition.fat_g must be 0 or more']);
  d.nutrition = { per: '', basis: '', calories: '', protein_g: '', carbs_g: '', fat_g: '', note: '', extra: {}, blank: {} };
  assert.ok(!('nutrition' in recipeFromDraft(d)));
});

// #43: npm run validate also applies the JSON Schema's optional-field rules; the editor must not pass what it rejects.
test('checkDraft applies the schema\'s optional-field rules: nutrition needs per and basis, a handle starts with @', () => {
  const d = filledDraft();
  d.nutrition = { per: '', basis: '', calories: '100', protein_g: '', carbs_g: '', fat_g: '', note: '', extra: {}, blank: {} };
  d.creator.handle = 'nohandle';
  const problems = checkDraft(d);
  assert.deepEqual(problems.map((p) => p.split(' ')[0]), ['creator.handle', 'nutrition.per', 'nutrition.basis'], problems.join('\n'));
  assert.deepEqual(problems.map((p) => problemField(p, d)), ['creator.handle', 'nutrition.per', 'nutrition.basis']);
  assert.ok(validateSchema(schema, recipeFromDraft(d)).length > 0, 'npm run validate rejects it too');

  d.creator.handle = '@handle';
  Object.assign(d.nutrition, { per: 'slice', basis: 'description' });
  assert.deepEqual(checkDraft(d), []);
  assert.deepEqual(validateSchema(schema, recipeFromDraft(d)), []);
});

test('optionalFieldProblems and the JSON Schema judge optional fields the same way', async () => {
  const base = () => recipeFromDraft(Object.assign(filledDraft(), {
    nutrition: { per: 'slice', basis: 'description', calories: '120', protein_g: '', carbs_g: '', fat_g: '', note: 'n', extra: {}, blank: {} },
  }));
  const cases = {
    'as built': () => {},
    'handle with @': (r) => { r.creator.handle = '@a.b'; },
    'handle null': (r) => { r.creator.handle = null; },
    'handle without @': (r) => { r.creator.handle = 'nohandle'; },
    'handle with a space': (r) => { r.creator.handle = '@a b'; },
    'handle bare @': (r) => { r.creator.handle = '@'; },
    'handle as number': (r) => { r.creator.handle = 3; },
    'nutrition null': (r) => { r.nutrition = null; },
    'nutrition absent': (r) => { delete r.nutrition; },
    'nutrition as text': (r) => { r.nutrition = 'lots'; },
    'nutrition as list': (r) => { r.nutrition = []; },
    'nutrition without per': (r) => { delete r.nutrition.per; },
    'nutrition per blank': (r) => { r.nutrition.per = ' '; },
    'nutrition per null': (r) => { r.nutrition.per = null; },
    'nutrition without basis': (r) => { delete r.nutrition.basis; },
    'nutrition basis unstated': (r) => { r.nutrition.basis = 'unstated'; },
    'nutrition basis spoken': (r) => { r.nutrition.basis = 'spoken'; },
    'calories null': (r) => { r.nutrition.calories = null; },
    'calories as text': (r) => { r.nutrition.calories = '120'; },
    'negative fat': (r) => { r.nutrition.fat_g = -1; },
    'nutrition note null': (r) => { r.nutrition.note = null; },
    'nutrition extra field': (r) => { r.nutrition.fibre_g = 3; },
    'source null': (r) => { r.source = null; },
    'source as text': (r) => { r.source = 'captions'; },
    'source evidence as number': (r) => { r.source = { evidence: 3 }; },
    'source quantity_basis null': (r) => { r.source = { quantity_basis: null }; },
    'source empty': (r) => { r.source = {}; },
    'ingredient note': (r) => { r.components[0].ingredients[0].note = 'thick'; },
    'ingredient note as number': (r) => { r.components[0].ingredients[0].note = 3; },
    'ingredient note null': (r) => { r.components[0].ingredients[0].note = null; },
    'serves null': (r) => { r.serves = null; },
    'serves as text': (r) => { r.serves = '2'; },
    'serves as number': (r) => { r.serves = 4; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = base();
    change(r);
    assert.deepEqual(validateRecipe(r), [], `${name}: the contract passes, so only the optional fields differ`);
    const ours = optionalFieldProblems(r);
    const theirs = validateSchema(schema, r);
    assert.equal(ours.length > 0, theirs.length > 0, `${name}: ours ${JSON.stringify(ours)}, schema ${JSON.stringify(theirs)}`);
  }
  for (const { f, r } of await allRecipes()) assert.deepEqual(optionalFieldProblems(r), [], f);
});

test('tags, notes and gaps drop blank entries; tags are lowercased', () => {
  const d = filledDraft();
  d.tags = [' Air Fryer ', '', 'snack'];
  d.notes = ['A note', '  '];
  d.gaps = [''];
  const r = recipeFromDraft(d);
  assert.deepEqual(r.tags, ['air fryer', 'snack']);
  assert.deepEqual(r.notes, ['A note']);
  assert.ok(!('gaps' in r));
});

// ---------- emptyDraft ----------

test('emptyDraft starts with one empty component, today\'s date and no amounts', () => {
  const d = emptyDraft(undefined, { date: '2026-01-02' });
  assert.equal(d.analyzed, '2026-01-02');
  assert.equal(d.components.length, 1);
  assert.equal(d.components[0].ingredients[0].basis, 'unstated');
  assert.equal(d.components[0].ingredients[0].amount, '');
  assert.equal(d.original, null);
  assert.match(emptyDraft().analyzed, /^\d{4}-\d{2}-\d{2}$/);
});

test('emptyDraft takes a URL, a parsed video or a queue entry', () => {
  assert.equal(emptyDraft('https://youtube.com/watch?v=mhNQ8y5ud0A').video.url, 'https://www.youtube.com/shorts/mhNQ8y5ud0A');
  assert.equal(emptyDraft('not a link').video.url, 'not a link');
  assert.equal(emptyDraft({ platform: 'instagram', id: 'C9xYz123', url: 'https://www.instagram.com/reel/C9xYz123/' }).video.url,
    'https://www.instagram.com/reel/C9xYz123/');
  const q = emptyDraft({
    id: 'q-1', video: { platform: 'youtube', id: 'TestVideo01', url: 'https://www.youtube.com/shorts/TestVideo01' },
    title: ' Crispy Thing ', creator: 'Some Cook', creatorUrl: 'https://www.youtube.com/@SomeCook', note: 'for later',
  });
  assert.equal(q.title, 'Crispy Thing');
  assert.equal(q.creator.name, 'Some Cook');
  assert.equal(q.creator.handle, '@SomeCook');
  assert.equal(q.creator.url, 'https://www.youtube.com/@SomeCook');
  assert.equal(q.queueId, 'q-1');
  assert.ok(!('queueId' in recipeFromDraft(q)));
  assert.equal(emptyDraft({ id: 'q-2', video: { url: 'https://youtu.be/TestVideo01' }, title: null, creator: null }).title, '');
});

test('handleFromUrl reads @handles from creator URLs', () => {
  assert.equal(handleFromUrl('https://www.tiktok.com/@cook.name'), '@cook.name');
  assert.equal(handleFromUrl('https://www.youtube.com/@Name/videos'), '@Name');
  assert.equal(handleFromUrl('https://www.youtube.com/channel/UCabc'), '');
  assert.equal(handleFromUrl(null), '');
});

test('handleFromUrl gives no handle, instead of throwing, for a broken escape', () => {
  for (const url of ['https://www.youtube.com/@100%', 'https://www.youtube.com/@a%2', 'https://www.youtube.com/@a%2G']) {
    assert.equal(handleFromUrl(url), '', url);
  }
  const entry = { id: 'q-3', video: { url: 'https://youtu.be/TestVideo01' }, title: 'T', creatorUrl: 'https://www.youtube.com/@100%' };
  assert.equal(emptyDraft(entry).creator.handle, '');
});

test('a "__proto__" field in a recipe file never reaches a prototype', () => {
  const r = JSON.parse(JSON.stringify(recipeFromDraft(emptyDraft('https://youtu.be/TestVideo01'))));
  const evil = '{"__proto__": {"polluted": true}}';
  const file = JSON.parse(JSON.stringify(r).replace(/^\{/, evil.slice(0, -1) + ',')
    .replace('"video":{', '"video":{"__proto__":{"polluted":true},'));
  assert.ok(Object.hasOwn(file, '__proto__') && Object.hasOwn(file.video, '__proto__'), 'fixture carries own __proto__ fields');
  const d = draftFromRecipe(file);
  assert.equal(Object.getPrototypeOf(d.extra), Object.prototype);
  assert.equal(Object.getPrototypeOf(d.video.extra), Object.prototype);
  const out = recipeFromDraft(d);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.getPrototypeOf(out.video), Object.prototype);
  assert.equal(out.polluted, undefined);
  assert.equal(out.video.polluted, undefined);
  assert.equal({}.polluted, undefined);
});

// ---------- slugify ----------

test('slugify makes kebab-case ASCII ids', () => {
  assert.equal(slugify('Gochujang Chicken Thighs'), 'gochujang-chicken-thighs');
  assert.equal(slugify('Crème Brûlée & Co.'), 'creme-brulee-and-co');
  assert.equal(slugify('Banana Milk (“Banana Water”)'), 'banana-milk-banana-water');
  assert.equal(slugify("Mom's Straße Ærter"), 'moms-strasse-aerter');
  assert.equal(slugify('  --Beefy 5-Layer Burritos!!  '), 'beefy-5-layer-burritos');
  assert.equal(slugify('ข้าวผัด'), 'recipe');
  assert.equal(slugify(''), 'recipe');
  assert.match(slugify('Pad Kra Pao'), /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test('slugify keeps long ids under 60 characters at a word boundary', () => {
  const s = slugify('Steak au Poivre with Crispy Potatoes and Honey Thyme Carrots and Parmesan Cauliflower');
  assert.ok(s.length <= 60, s);
  assert.equal(s, 'steak-au-poivre-with-crispy-potatoes-and-honey-thyme-carrots');
  assert.equal(slugify('a'.repeat(80)), 'a'.repeat(60));
});

test('slugify keeps a collision suffix within 60 characters and the id unique', () => {
  const title = 'Steak au Poivre with Crispy Potatoes and Honey Thyme Carrots and Parmesan Cauliflower';
  const base = slugify(title);
  assert.equal(base.length, 60);
  const taken = new Set([base]);
  for (let i = 0; i < 12; i++) {
    const id = slugify(title, taken);
    assert.ok(id.length <= 60, `${id} has ${id.length} characters`);
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(!taken.has(id), `${id} is already taken`);
    taken.add(id);
  }
  assert.ok(taken.has(`${base.slice(0, 58)}-2`));
  assert.ok(taken.has(`${base.slice(0, 57)}-10`));
  // A cut that would end on a dash drops it instead of writing "--2".
  const dash = `${'a'.repeat(57)}-bb`;
  assert.equal(slugify(dash, [dash]), `${'a'.repeat(57)}-2`);
  assert.equal(slugify('Short', ['short']), 'short-2');
});

test('slugify is unique against existing ids', () => {
  assert.equal(slugify('Banana Milk', ['banana-milk']), 'banana-milk-2');
  assert.equal(slugify('Banana Milk', new Set(['banana-milk', 'banana-milk-2'])), 'banana-milk-3');
  assert.equal(slugify('Banana Milk', ['banana-milk-2']), 'banana-milk');
});

// ---------- timestamps ----------

test('parseTimestamp reads m:ss, h:mm:ss and seconds', () => {
  const cases = [['17', 17], ['17s', 17], [' 83 ', 83], ['0:17', 17], ['1:23', 83], ['1:5', 65], ['12:00', 720],
    ['1:02:03', 3723], ['17.5', 17.5], ['0:17.5', 17.5], ['0', 0], ['0:00', 0]];
  for (const [input, want] of cases) assert.equal(parseTimestamp(input), want, input);
  for (const blank of ['', '  ', null, undefined]) assert.equal(parseTimestamp(blank), null);
  for (const bad of ['1:75', 'abc', '-3', '1:2:3', '1::2', ':30', '1:60']) assert.ok(Number.isNaN(parseTimestamp(bad)), bad);
});

test('formatTimestamp writes m:ss and survives a round trip', () => {
  assert.equal(formatTimestamp(0), '0:00');
  assert.equal(formatTimestamp(17), '0:17');
  assert.equal(formatTimestamp(83), '1:23');
  assert.equal(formatTimestamp(720), '12:00');
  assert.equal(formatTimestamp(3723), '1:02:03');
  assert.equal(formatTimestamp(17.5), '17.5');
  assert.equal(formatTimestamp(null), '');
  assert.equal(formatTimestamp(undefined), '');
  for (const t of [0, 1, 59, 60, 61, 599, 3599, 3600, 3601, 36000, 17.5, 83.3, 0.25]) {
    assert.equal(parseTimestamp(formatTimestamp(t)), t, String(t));
  }
});

// ---------- problem → field ----------

test('draftIndexMap and problemField point recipe problems at draft fields, skipping empty rows', () => {
  const d = filledDraft();
  d.components.unshift({ name: '', ingredients: [emptyIngredient()], steps: [emptyStep()], extra: {} });
  d.components[1].ingredients.unshift(emptyIngredient());
  d.components[1].ingredients[1].item = '';
  d.components[1].steps[0].t = 'soon';
  assert.deepEqual(draftIndexMap(d), [{ index: 1, ingredients: [1], steps: [0] }]);

  const problems = checkDraft(d);
  assert.deepEqual(problems.map((p) => problemField(p, d)), [
    'components.1.steps.0.t',
    'components.1.ingredients.1.item',
  ]);
  assert.equal(problemField('title is required', d), 'title');
  assert.equal(problemField('video.platform must be "youtube"', d), 'video.url');
  assert.equal(problemField('video is already in the bank', d), 'video.url');
  assert.equal(problemField('partial recipes must list gaps', d), 'gaps');
  assert.equal(problemField('components[0].name is required', d), 'components.1.name');
  assert.equal(problemField('nutrition.calories must be a number', d), 'nutrition.calories');
  assert.equal(problemField('components must be a non-empty array', d), 'components');
  assert.equal(problemField('components[5].steps[0].text is required', d), null);
});

// ---------- helpers ----------

test('formatRecipe writes two-space JSON with a trailing newline', () => {
  assert.equal(formatRecipe({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}\n');
});

test('today() is local YYYY-MM-DD', () => {
  assert.equal(today(new Date(2026, 0, 5)), '2026-01-05');
});

test('a web-page recipe survives the editor and is checked as a web page', async () => {
  const { r: base } = (await allRecipes())[0];
  const web = { ...base, id: 'web-page-recipe', video: { platform: 'web', id: null, url: 'https://cooking.example.com/recipes/42' } };
  assert.deepEqual(validateRecipe(web), []);
  assert.deepEqual(recipeFromDraft(draftFromRecipe(web)), web);
  assert.deepEqual(checkDraft(draftFromRecipe(web)), []);
  // A web link typed into a draft that did not come from a web page is still refused: the opt-in is explicit.
  const typed = filledDraft();
  typed.video.url = 'https://cooking.example.com/recipes/42';
  assert.ok(checkDraft(typed).some((p) => /video\.url/.test(p)));
});

test('nutrition: a decimal typed with a comma is a number; "1,250" could be a thousand, so it is reported, not guessed', () => {
  const draft = emptyDraft();
  draft.nutrition = { per: 'bar', basis: 'description', calories: '1,250', protein_g: '12,5', fat_g: '8.25' };
  const { nutrition } = recipeFromDraft(draft);
  assert.deepEqual([nutrition.protein_g, nutrition.fat_g, nutrition.calories], [12.5, 8.25, '1,250']);
});

// ---------- plain words ----------

const CONTRACT_WORDS = /must be|is required|\bcomponents?\b|\w\[\d+\]|\b[a-z]+\.[a-z_]+\b(?! )|kebab|JSON|array|slug|null/;

test('an empty draft shows plain words: no contract path and no "must be"', () => {
  const d = emptyDraft(undefined, { date: '2026-11-11' });
  const shown = checkDraft(d).map((p) => describeProblem(p, d));
  assert.ok(shown.length >= 5);
  for (const t of shown) assert.doesNotMatch(t, CONTRACT_WORDS, t);
  assert.ok(shown.includes('Add an ingredient or a step.'));
  assert.ok(shown.includes('Add a title.'));
});

test('every problem a half-filled form can raise is put in plain words', () => {
  const d = filledDraft();
  const ing = d.components[0].ingredients[0];
  d.components.push({ name: '', ingredients: [{ ...emptyIngredient(), item: 'Salt' }], steps: [{ ...emptyStep(), t: '5' }], extra: {} });
  d.components[0].steps[0].t = 'soon';
  Object.assign(ing, { amount: 'Some', basis: 'spoken' });
  d.status = 'partial';
  d.gaps = [];
  d.uploaded = 'yesterday';
  d.analyzed = '';
  d.creator.handle = 'name';
  d.creator.url = 'ftp://x';
  d.nutrition = { per: '', basis: '', calories: 'x', protein_g: '-4', carbs_g: '', fat_g: '', note: '', extra: {}, blank: {} };
  const problems = checkDraft(d);
  assert.ok(problems.length >= 8, problems.join('\n'));
  for (const p of problems) {
    const t = describeProblem(p, d);
    assert.doesNotMatch(t, CONTRACT_WORDS, `${p} -> ${t}`);
    assert.notEqual(t, p, `${p} is not put in plain words`);
  }
  const r = recipeFromDraft(d);
  // Messages the form itself cannot cause (it lowercases tags and builds every row), but the server or a pack can.
  assert.equal(describeProblem('tags must be lowercase strings', d, r), 'Write tags in lowercase.');
  for (const [p, want] of [
    ['components[0].ingredients[0] must be an object', /^Part 1 › ingredient 1: this row could not be read/],
    ['components[1].steps[0] must be an object', /^Part 2 › step 1: this row could not be read/],
  ]) assert.match(describeProblem(p, d, r), want, p);
  // A typed quote inside the time is shown whole.
  assert.match(describeProblem('components[0].steps[0].t "1" 2" is not a time: use m:ss or seconds', d, r), /: "1" 2" is not a time: write it as m:ss or seconds$/);
  assert.equal(describeProblem('components[0].ingredients[0].key must be a lowercase filter key', d, r).includes('filter key in lowercase'), true);
  assert.match(describeProblem('components[1].steps[0].text is required', d, r), /^Part 2 › step 1: write the step$/);
  assert.match(describeProblem('components[1].name is required', d, r), /^Part 2: give it a name/);
});

test('describeProblem leaves the form’s own messages as they are', () => {
  const d = filledDraft();
  assert.equal(describeProblem('id "x" is already used by another recipe', d), 'id "x" is already used by another recipe');
});
