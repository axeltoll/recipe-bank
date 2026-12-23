// Cross-checks schema/recipe.schema.json against the enforced contract in lib/recipe.mjs:
// every need(...) rule in validateRecipe has a matching schema rule, and good and bad
// fixtures (plus every real recipe file) are judged the same way by both.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateRecipe, STATUSES, BASES, SLUG, DATE, SCHEMA_VERSION } from '../lib/recipe.mjs';
import { PLATFORMS, parseVideoUrl } from '../lib/video.mjs';
import { validateSchema, SUPPORTED_KEYWORDS } from '../lib/json-schema.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const schema = JSON.parse(await readFile(join(ROOT, 'schema', 'recipe.schema.json'), 'utf8'));
const contractSource = await readFile(join(ROOT, 'lib', 'recipe.mjs'), 'utf8');

const at = (pointer) =>
  pointer.split('/').slice(1).reduce((node, k) => node?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], schema);
const schemaOk = (r) => validateSchema(schema, r).length === 0;
const contractOk = (r, fileId) => validateRecipe(r, fileId).length === 0;

const good = () => ({
  schema: 1,
  id: 'good-recipe',
  title: 'Good recipe',
  status: 'analyzed',
  video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://www.youtube.com/shorts/mhNQ8y5ud0A' },
  creator: { name: 'A creator', handle: '@creator', url: 'https://www.youtube.com/@creator' },
  uploaded: '2026-02-11',
  analyzed: '2026-10-02',
  summary: 'Two plain sentences.',
  serves: '2',
  tags: ['chicken', 'pan sauce'],
  components: [{
    name: 'Chicken',
    ingredients: [
      { item: 'Chicken thighs', key: 'chicken', amount: '2 per person', basis: 'spoken', note: 'skin on' },
      { item: 'Salt', key: 'salt', amount: null, basis: 'unstated' },
    ],
    steps: [{ text: 'Salt the chicken.', t: 10 }, { text: 'Cook it.' }],
  }],
  nutrition: { per: 'serving', basis: 'description', calories: 500, protein_g: 40, carbs_g: null, fat_g: 20.5, note: 'From the description.' },
  notes: ['A note.'],
  gaps: [],
  source: { evidence: 'captions', quantity_basis: 'Spoken.' },
});
const mutate = (fn) => () => { const r = good(); fn(r); return r; };

const minimal = () => ({
  id: 'good-recipe', title: 'Minimal', status: 'analyzed',
  video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' },
  creator: { name: 'C' }, analyzed: '2026-10-02', summary: 'S.', tags: [],
  components: [{ name: 'All', ingredients: [], steps: [] }],
});

// One entry per need(...) line in validateRecipe. `line` is a fragment of that source line,
// `expect` a fragment of the message it produces, `schema` the JSON pointer(s) of the matching
// schema rule (null when the rule cannot be expressed), `bad` a recipe that breaks the rule.
const RULES = [
  { line: 'not a JSON object', expect: 'not a JSON object', schema: '/type', bad: () => 'a string' },
  { line: 'schema must be', expect: 'schema must be an integer', schema: '/properties/schema/maximum', bad: mutate((r) => { r.schema = 2; }) },
  { line: 'id must be a kebab-case slug', expect: 'id must be a kebab-case slug', schema: '/properties/id/pattern', bad: mutate((r) => { r.id = 'Not A Slug'; }) },
  { line: 'must match filename', expect: 'must match filename', schema: null, why: 'the filename is not part of the document', fileId: 'other-name', bad: good },
  { line: 'title is required', expect: 'title is required', schema: '/properties/title/$ref', bad: mutate((r) => { r.title = '  '; }) },
  { line: 'status must be one of', expect: 'status must be one of', schema: '/properties/status/enum', bad: mutate((r) => { r.status = 'draft'; }) },
  { line: 'summary is required', expect: 'summary is required', schema: '/required', bad: mutate((r) => { delete r.summary; }) },
  { line: 'analyzed must be YYYY-MM-DD', expect: 'analyzed must be', schema: '/properties/analyzed/pattern', bad: mutate((r) => { r.analyzed = '2026-1-1'; }) },
  { line: 'uploaded must be YYYY-MM-DD', expect: 'uploaded must be', schema: '/properties/uploaded/pattern', bad: mutate((r) => { r.uploaded = 'yesterday'; }) },
  // A pattern cannot count the days of a month, so these two are the contract's alone.
  { line: 'analyzed must be a real', expect: 'analyzed must be a real calendar date', schema: null, why: 'a pattern cannot tell 2026-02-30 from a real date', bad: mutate((r) => { r.analyzed = '2026-02-30'; }) },
  { line: 'uploaded must be a real', expect: 'uploaded must be a real calendar date', schema: null, why: 'a pattern cannot tell 2026-13-45 from a real date', bad: mutate((r) => { r.uploaded = '2026-13-45'; }) },
  {
    line: 'video.url must be', expect: 'video.url must be', exact: false,
    schema: ['/$defs/video/properties/url/pattern', '/$defs/video/allOf/0/then/properties/url/pattern'],
    bad: mutate((r) => { r.video.url = 'https://example.com/watch?v=mhNQ8y5ud0A'; }),
  },
  {
    line: 'video.platform must be', expect: 'video.platform must be', exact: false,
    schema: ['/$defs/video/properties/platform/enum', '/$defs/video/allOf/1/then/anyOf/0/properties/url/pattern'],
    bad: mutate((r) => { r.video.platform = 'tiktok'; }),
  },
  {
    line: 'video.id must be "', expect: 'video.id must be', exact: false,
    schema: '/$defs/video/allOf/0/then/properties/id/pattern',
    bad: mutate((r) => { r.video.id = 'short'; }),
  },
  {
    line: 'video.id must be null', expect: 'video.id must be null or omitted',
    schema: '/$defs/video/allOf/6/then/properties/id/type',
    bad: mutate((r) => { r.video = { platform: 'web', id: 'invented', url: 'https://example.com/recipe' }; }),
  },
  { line: 'creator.name is required', expect: 'creator.name is required', schema: '/$defs/creator/required', bad: mutate((r) => { r.creator = {}; }) },
  { line: 'creator.url must be', expect: 'creator.url must be an http', schema: '/$defs/creator/properties/url/pattern', bad: mutate((r) => { r.creator.url = 'javascript:alert(1)'; }) },
  { line: 'tags must be lowercase strings', expect: 'tags must be lowercase', schema: '/$defs/lowercaseText/allOf/1/pattern', bad: mutate((r) => { r.tags = ['Chicken']; }) },
  { line: 'components must be a non-empty array', expect: 'components must be a non-empty array', schema: '/properties/components/minItems', bad: mutate((r) => { r.components = []; }) },
  { line: '${at}.name', expect: 'components[0].name is required', schema: '/$defs/component/properties/name/$ref', bad: mutate((r) => { r.components[0].name = ''; }) },
  { line: '${at}.ingredients', expect: 'components[0].ingredients must be an array', schema: '/$defs/component/properties/ingredients/type', bad: mutate((r) => { delete r.components[0].ingredients; }) },
  { line: '${at}.steps', expect: 'components[0].steps must be an array', schema: '/$defs/component/properties/steps/type', bad: mutate((r) => { delete r.components[0].steps; }) },
  { line: '${p}.item', expect: 'ingredients[0].item is required', schema: '/$defs/ingredient/properties/item/$ref', bad: mutate((r) => { r.components[0].ingredients[0].item = ''; }) },
  { line: '${p}.key', expect: 'ingredients[0].key must be a lowercase', schema: '/$defs/ingredient/properties/key/$ref', bad: mutate((r) => { r.components[0].ingredients[0].key = 'Chicken'; }) },
  { line: '${p}.basis', expect: 'ingredients[0].basis must be one of', schema: '/$defs/ingredient/properties/basis/enum', bad: mutate((r) => { r.components[0].ingredients[0].basis = 'guessed'; }) },
  { line: '${p}.amount must be null', expect: 'ingredients[1].amount must be null', schema: '/$defs/ingredient/then/properties/amount/type', bad: mutate((r) => { r.components[0].ingredients[1].amount = '1 tsp'; }) },
  { line: '${p}.amount is required', expect: 'ingredients[0].amount is required', schema: '/$defs/ingredient/else/required', bad: mutate((r) => { r.components[0].ingredients[0].amount = null; }) },
  { line: '${p}.text', expect: 'steps[0].text is required', schema: '/$defs/step/properties/text/$ref', bad: mutate((r) => { r.components[0].steps[0].text = ' '; }) },
  { line: '${p}.t must', expect: 'steps[0].t must be seconds', schema: '/$defs/step/properties/t/minimum', bad: mutate((r) => { r.components[0].steps[0].t = -1; }) },
  { line: '${k} must be', expect: 'notes must be an array of strings', schema: ['/properties/notes/items/$ref', '/properties/gaps/items/$ref'], bad: mutate((r) => { r.notes = ['ok', 3]; }) },
  { line: 'partial recipes must list gaps', expect: 'partial recipes must list gaps', schema: '/allOf/0/then/properties/gaps/minItems', bad: mutate((r) => { r.status = 'partial'; r.gaps = []; }) },
];

test('every validateRecipe rule has exactly one entry in the cross-check table', () => {
  const lines = contractSource.split('\n').filter((l) => l.includes('need('));
  assert.equal(lines.length, RULES.length, 'number of need(...) rules in lib/recipe.mjs');
  for (const l of lines) {
    const hits = RULES.filter((r) => l.includes(r.line));
    assert.equal(hits.length, 1, `rule line should match one table entry: ${l.trim()}`);
  }
  for (const r of RULES) assert.ok(lines.some((l) => l.includes(r.line)), `table entry has a rule: ${r.line}`);
});

for (const rule of RULES) {
  test(`schema mirrors rule: ${rule.line}`, () => {
    const value = rule.bad();
    const errs = validateRecipe(value, rule.fileId ?? 'good-recipe');
    assert.ok(errs.some((e) => e.includes(rule.expect)), `validateRecipe should say "${rule.expect}", got ${JSON.stringify(errs)}`);
    if (rule.schema === null) {
      assert.ok(rule.why, 'an inexpressible rule says why');
      assert.ok(schemaOk(value), 'the schema cannot say this rule, so it accepts the document');
      return;
    }
    for (const p of [].concat(rule.schema)) assert.notEqual(at(p), undefined, `schema has ${p}`);
    assert.ok(!schemaOk(value), `schema should reject: ${rule.line}`);
  });
}

test('good fixtures are accepted by both', () => {
  const fixtures = {
    full: good(),
    minimal: minimal(),
    partial: { ...minimal(), status: 'partial', gaps: ['No amounts are given.'] },
    'no schema field': (() => { const r = good(); delete r.schema; return r; })(),
    'null optionals': { ...good(), schema: null, uploaded: null, serves: null, nutrition: null, notes: null, source: null, gaps: null },
    'empty component lists': { ...minimal(), components: [{ name: 'x', ingredients: [], steps: [] }] },
    tiktok: { ...minimal(), video: { platform: 'tiktok', id: '7301234567890123456', url: 'https://www.tiktok.com/@cook/video/7301234567890123456' } },
    'tiktok short link': { ...minimal(), video: { platform: 'tiktok', id: null, url: 'https://vm.tiktok.com/ZMabc123/' } },
    instagram: { ...minimal(), video: { platform: 'instagram', id: 'DexeTQVzoT8', url: 'https://www.instagram.com/reel/DexeTQVzoT8/' } },
    facebook: { ...minimal(), video: { platform: 'facebook', id: '12345', url: 'https://www.facebook.com/watch/?v=12345' } },
    'facebook short link': { ...minimal(), video: { platform: 'facebook', id: null, url: 'https://fb.watch/AbC123/' } },
    pinterest: { ...minimal(), video: { platform: 'pinterest', id: '12345', url: 'https://www.pinterest.com/pin/12345/' } },
    'pinterest short link': { ...minimal(), video: { platform: 'pinterest', url: 'https://pin.it/AbC123' } },
    'pinterest language subdomain': { ...minimal(), video: { platform: 'pinterest', id: '12345', url: 'https://br.pinterest.com/pin/12345/' } },
    'x media suffix': { ...minimal(), video: { platform: 'x', id: '12345', url: 'https://x.com/kitchen/status/12345/video/1' } },
    x: { ...minimal(), video: { platform: 'x', id: '12345', url: 'https://x.com/kitchen/status/12345' } },
    web: { ...minimal(), video: { platform: 'web', id: null, url: 'https://example.com/recipe-video' } },
    'web without id': { ...minimal(), video: { platform: 'web', url: 'https://example.com/recipe-video' } },
    'extra fields': { ...good(), favourite: true },
  };
  for (const [name, r] of Object.entries(fixtures)) {
    assert.deepEqual(validateRecipe(r, 'good-recipe'), [], `contract: ${name}`);
    assert.deepEqual(validateSchema(schema, r), [], `schema: ${name}`);
  }
});

test('bad fixtures are rejected by both', () => {
  const fixtures = {
    'null': null,
    array: [],
    'missing video': mutate((r) => { delete r.video; })(),
    'missing creator': mutate((r) => { delete r.creator; })(),
    'tags not a list': mutate((r) => { r.tags = 'chicken'; })(),
    'partial without gaps': mutate((r) => { r.status = 'partial'; delete r.gaps; })(),
    'basis missing': mutate((r) => { delete r.components[0].ingredients[0].basis; })(),
    'empty amount on spoken': mutate((r) => { r.components[0].ingredients[0].amount = ''; })(),
    'empty amount on unstated': mutate((r) => { r.components[0].ingredients[1].amount = ''; })(),
    'schema 0': mutate((r) => { r.schema = 0; })(),
    'schema 1.5': mutate((r) => { r.schema = 1.5; })(),
    'schema as text': mutate((r) => { r.schema = '1'; })(),
    'web page over http': mutate((r) => { r.video = { platform: 'web', id: null, url: 'http://example.com/recipe' }; })(),
    'x link on another host': mutate((r) => { r.video = { platform: 'x', id: '12345', url: 'https://example.com/kitchen/status/12345' }; })(),
    // Links end up in href attributes: every scheme trick is refused by both.
    'creator url javascript:': mutate((r) => { r.creator.url = 'javascript:alert(1)'; })(),
    'creator url mixed case': mutate((r) => { r.creator.url = 'JaVaScRiPt:alert(1)'; })(),
    'creator url data:': mutate((r) => { r.creator.url = 'data:text/html,<script>alert(1)</script>'; })(),
    'creator url vbscript:': mutate((r) => { r.creator.url = 'vbscript:msgbox(1)'; })(),
    'creator url leading space': mutate((r) => { r.creator.url = ' javascript:alert(1)'; })(),
    'creator url entity-encoded': mutate((r) => { r.creator.url = 'javascript&#58;alert(1)'; })(),
    'creator url relative': mutate((r) => { r.creator.url = '//evil.example/x'; })(),
    'creator url empty': mutate((r) => { r.creator.url = ''; })(),
    'creator url not text': mutate((r) => { r.creator.url = 42; })(),
    'video url padded': mutate((r) => { r.video.url = ' https://www.youtube.com/shorts/mhNQ8y5ud0A'; })(),
    'video url upper-case scheme': mutate((r) => { r.video.url = 'HTTPS://www.youtube.com/shorts/mhNQ8y5ud0A'; })(),
    'video url javascript:': mutate((r) => { r.video.url = 'javascript://www.youtube.com/watch?v=mhNQ8y5ud0A'; })(),
    // The per-platform patterns use the parser's host rules and URL shapes, anchored at both ends.
    'pinterest look-alike subdomain': mutate((r) => { r.video = { platform: 'pinterest', id: '12345', url: 'https://pinterest.evil.com/pin/12345/' }; })(),
    'pinterest look-alike domain': mutate((r) => { r.video = { platform: 'pinterest', id: '12345', url: 'https://www.pinterest.com.evil/pin/12345/' }; })(),
    'web page on an IP address': mutate((r) => { r.video = { platform: 'web', id: null, url: 'https://127.0.0.1/recipe' }; })(),
    'web page on localhost': mutate((r) => { r.video = { platform: 'web', id: null, url: 'https://localhost/recipe' }; })(),
    'web page with userinfo': mutate((r) => { r.video = { platform: 'web', id: null, url: 'https://user:pass@example.com/recipe' }; })(),
    'web page on a supported platform': mutate((r) => { r.video = { platform: 'web', id: null, url: 'https://www.youtube.com/shorts/mhNQ8y5ud0A' }; })(),
    'youtube url with trailing junk': mutate((r) => { r.video.url = 'https://www.youtube.com/shorts/mhNQ8y5ud0Ajunk'; })(),
    'youtube url without a video': mutate((r) => { r.video.url = 'https://www.youtube.com/@creator'; })(),
    'tiktok url without a video': mutate((r) => { r.video = { platform: 'tiktok', id: '12345', url: 'https://www.tiktok.com/@cook' }; })(),
    'tiktok short link with an id': mutate((r) => { r.video = { platform: 'tiktok', id: '12345', url: 'https://vm.tiktok.com/ZMabc123/' }; })(),
    'facebook url with extra path': mutate((r) => { r.video = { platform: 'facebook', id: '12345', url: 'https://facebook.com/reel/12345/other' }; })(),
    'instagram shortcode with a quote': mutate((r) => { r.video = { platform: 'instagram', id: "Dexe'TQ", url: 'https://www.instagram.com/reel/Dexe%27TQ/' }; })(),
    'instagram id with a slash': mutate((r) => { r.video = { platform: 'instagram', id: 'a/b', url: 'https://www.instagram.com/reel/DexeTQVzoT8/' }; })(),
    'x url with extra path': mutate((r) => { r.video = { platform: 'x', id: '12345', url: 'https://x.com/kitchen/status/12345/other' }; })(),
  };
  for (const [name, r] of Object.entries(fixtures)) {
    assert.ok(!contractOk(r, 'good-recipe'), `contract should reject: ${name}`);
    assert.ok(!schemaOk(r), `schema should reject: ${name}`);
  }
  for (const rule of RULES.filter((r) => r.schema !== null)) {
    const r = rule.bad();
    assert.equal(contractOk(r, 'good-recipe'), schemaOk(r), `same verdict: ${rule.line}`);
  }
});

// Every pairing of these URLs with every platform, and with the parsed id or none, is judged the same
// way by the schema and the contract. Hosts are lowercase: the schema does not fold case (see SPLITS below).
const VIDEO_URLS = [
  'https://www.youtube.com/shorts/mhNQ8y5ud0A', 'https://youtube.com/shorts/mhNQ8y5ud0A?si=abc',
  'https://m.youtube.com/watch?v=mhNQ8y5ud0A&t=4', 'https://www.youtube.com/watch?feature=share&v=mhNQ8y5ud0A',
  'https://www.youtube.com/watch?v=bad&v=mhNQ8y5ud0A', 'https://youtu.be/mhNQ8y5ud0A',
  'https://www.youtube-nocookie.com/embed/mhNQ8y5ud0A', 'https://music.youtube.com/watch?v=mhNQ8y5ud0A',
  'https://www.youtube.com/shorts/mhNQ8y5ud0Ajunk', 'https://www.youtube.com/garbage', 'https://www.youtube.com/watch?v=short',
  'https://www.tiktok.com/@cook/video/7301234567890123456', 'https://www.tiktok.com/@cook/video/7301234567890123456?lang=en',
  'https://www.tiktok.com/@cook/video/123abc', 'https://www.tiktok.com/video/abc/video/123', 'https://www.tiktok.com/@cook',
  'https://vm.tiktok.com/ZMabc123/', 'https://vt.tiktok.com/ZMabc123', 'https://vm.tiktok.com/ZMabc123/other',
  'https://www.tiktok.com/t/ZTabc123/', 'https://www.tiktok.com/t/',
  'https://www.instagram.com/reel/DexeTQVzoT8/', 'https://instagram.com/p/DexeTQVzoT8/?igsh=x', 'https://www.instagram.com/explore/',
  'https://www.instagram.com/reel/Dexe%27TQ/', 'https://www.instagram.com/p/Dexe.TQ/', 'https://www.instagram.com/reels/a%2Fb/',
  'https://www.instagram.com/cook/reel/DexeTQVzoT8/', 'https://instagram.com/cook.k_1/p/DexeTQVzoT8/?igsh=x',
  'https://www.instagram.com/cook/reels/', 'https://www.instagram.com/reels/audio/1234567890/', 'https://www.instagram.com/cook/reels/audio/1/',
  'https://www.instagram.com/share/reel/BAxyz_123/', 'https://www.instagram.com/share/p/BAxyz_123/', 'https://instagram.com/share.kitchen/reel/DexeTQVzoT8/',
  'https://www.instagram.com/Share/reel/BAxyz_123/', 'https://www.instagram.com/reels/Audio/1234567890/', 'https://www.instagram.com//reels//audio/1/',
  'https://www.instagram.com/cook//reel/DexeTQVzoT8/', 'https://www.instagram.com./cook/reel/DexeTQVzoT8/', 'https://www.instagram.com//share//reel/x/',
  'https://www.facebook.com/watch/?v=12345', 'https://facebook.com/watch?v=12345&t=7', 'https://facebook.com/watch?v=abc',
  'https://m.facebook.com/reel/12345/?igsh=abc', 'https://web.facebook.com/kitchen/videos/12345/',
  'https://facebook.com/reel/12345/other', 'https://facebook.com/watch/other?v=12345', 'https://l.facebook.com/l.php?u=x',
  'https://fb.watch/AbC123/', 'https://fb.watch/AbC123/other', 'https://www.facebook.com/share/r/1AbC23/',
  'https://www.facebook.com/share/x/1AbC23/',
  'https://www.pinterest.com/pin/12345/', 'https://br.pinterest.com/pin/12345/sent/', 'https://pinterest.co.uk/pin/12345',
  'https://pinterest.com/pin/12345/other', 'https://pinterest.evil.com/pin/12345/', 'https://www.pinterest.com.evil/pin/12345/',
  'https://pinterest.com.evil.example/pin/12345', 'https://evilpinterest.com/pin/12345',
  'https://www.pinterest.com/pin/easy-chicken-curry--12345/', 'https://de.pinterest.com/pin/one-pot-pasta--12345/sent/?x=1',
  'https://www.pinterest.com/pin/easy-chicken-curry/', 'https://www.pinterest.com/pin/easy--12a/',
  'https://pin.it/AbC123', 'https://pin.it/AbC123/other',
  'https://x.com/kitchen/status/12345', 'https://twitter.com/kitchen/status/12345/video/1', 'https://x.com/i/web/status/12345',
  'https://x.com/kitchen/status/12345/other', 'https://x.com/bad-user/status/12345', 'https://x.com.evil.example/a/status/1',
  // One dot at the end of the host names the same host, on every platform.
  'https://www.youtube.com./shorts/mhNQ8y5ud0A', 'https://youtu.be./mhNQ8y5ud0A', 'https://www.tiktok.com./@cook/video/7301234567890123456',
  'https://vm.tiktok.com./ZMabc123/', 'https://www.tiktok.com./t/ZTabc123/', 'https://www.facebook.com./reel/12345/', 'https://fb.watch./AbC123/',
  'https://www.facebook.com./share/r/1AbC23/', 'https://www.pinterest.com./pin/easy-chicken-curry--12345/', 'https://pin.it./AbC123',
  'https://x.com./kitchen/status/12345', 'https://www.youtube.com../shorts/mhNQ8y5ud0A', 'https://x.com../kitchen/status/12345',
  'https://example.com/recipe-video', 'https://example.com./recipe', 'https://example.com../recipe', 'https://sub.example.co.uk/a/b?c=d#e',
  'https://my_kitchen.example.com/curry', 'https://my_kitchen.youtube.com/watch', 'https://my_kitchen.pinterest.com/pin/12345/',
  'https://127.0.0.1/recipe', 'https://127.1/recipe', 'https://localhost/recipe', 'https://localhost./recipe',
  'https://[::1]/recipe', 'https://user:pass@example.com/recipe', 'https://example.com@evil.example/recipe',
  'https://example.com:8443/recipe', 'http://example.com/recipe',
];

test('schema and contract agree on every platform, URL and id pairing', () => {
  for (const url of VIDEO_URLS) {
    const parsedId = parseVideoUrl(url, { allowWeb: true })?.id;
    for (const { id: platform } of PLATFORMS) {
      for (const id of new Set([parsedId ?? '12345', null])) {
        const r = { ...minimal(), video: { platform, id, url } };
        assert.equal(schemaOk(r), contractOk(r, 'good-recipe'), `${platform} ${id} ${url}`);
      }
    }
  }
});

// Where the schema and the contract still judge a link differently (#30). Each split is recorded with the side
// that rejects it, so a change on either side fails here; issue #14 is meant to remove them.
const SPLITS = [
  {
    name: 'upper-case video host',
    contract: true, schema: false,
    why: 'parseVideoUrl folds host case; the schema patterns are lowercase',
    make: () => ({ ...minimal(), video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://WWW.YOUTUBE.COM/shorts/mhNQ8y5ud0A' } }),
  },
  {
    name: 'creator.url that URL() cannot parse',
    contract: false, schema: true, message: 'creator.url must be an http:// or https:// link',
    why: 'the schema only checks ^https?://\\S+',
    make: () => ({ ...minimal(), creator: { name: 'C', url: 'http://[bad/' } }),
  },
  {
    name: 'well-formed video.id of another video',
    contract: false, schema: true, message: 'video.id must be "mhNQ8y5ud0A"',
    why: 'the schema cannot compare video.id with the id inside video.url',
    make: () => ({ ...minimal(), video: { platform: 'youtube', id: 'AAAAAAAAAAA', url: 'https://youtu.be/mhNQ8y5ud0A' } }),
  },
];

test('documented splits: which side rejects each link the two judge differently', () => {
  for (const s of SPLITS) {
    const r = s.make();
    assert.equal(contractOk(r, 'good-recipe'), s.contract, `contract on ${s.name} (${s.why})`);
    assert.equal(schemaOk(r), s.schema, `schema on ${s.name} (${s.why})`);
    if (s.message) assert.deepEqual(validateRecipe(r, 'good-recipe'), [s.message], s.name);
  }

  // Every pairing that both sides accept with a lowercase host: with the host upper-cased, only the contract accepts.
  const upperHost = (url) => url.replace(/^(https?:\/\/)([^/?#]+)/, (_, scheme, host) => scheme + host.toUpperCase());
  let checked = 0;
  for (const url of VIDEO_URLS) {
    const parsed = parseVideoUrl(url, { allowWeb: true });
    if (!parsed) continue;
    const r = { ...minimal(), video: { platform: parsed.platform, id: parsed.id, url } };
    if (!contractOk(r, 'good-recipe') || !schemaOk(r)) continue;
    const upper = { ...r, video: { ...r.video, url: upperHost(url) } };
    assert.notEqual(upper.video.url, url);
    assert.ok(contractOk(upper, 'good-recipe'), `contract accepts ${upper.video.url}`);
    assert.ok(!schemaOk(upper), `schema rejects ${upper.video.url}`);
    checked++;
  }
  assert.ok(checked >= 20, `upper-case hosts checked on ${checked} links`);
});

test('the schema also checks optional fields that validateRecipe skips', () => {
  const stricter = {
    'handle without @': mutate((r) => { r.creator.handle = 'creator'; }),
    'calories as text': mutate((r) => { r.nutrition.calories = 'lots'; }),
    'negative protein': mutate((r) => { r.nutrition.protein_g = -5; }),
    'nutrition without per': mutate((r) => { delete r.nutrition.per; }),
    'nutrition basis unstated': mutate((r) => { r.nutrition.basis = 'unstated'; }),
    'source evidence as number': mutate((r) => { r.source.evidence = 3; }),
    'ingredient note as number': mutate((r) => { r.components[0].ingredients[0].note = 3; }),
    'serves as number': mutate((r) => { r.serves = 4; }),
  };
  for (const [name, make] of Object.entries(stricter)) {
    const r = make();
    assert.deepEqual(validateRecipe(r, 'good-recipe'), [], `contract ignores: ${name}`);
    assert.ok(!schemaOk(r), `schema rejects: ${name}`);
  }
});

test('every recipe file passes the JSON Schema', async () => {
  const dir = join(ROOT, 'recipes');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
    assert.deepEqual(validateSchema(schema, r), [], f);
  }
});

test('schema constants match lib/recipe.mjs and lib/video.mjs', () => {
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.deepEqual(schema.properties.status.enum, STATUSES);
  assert.deepEqual(schema.$defs.ingredient.properties.basis.enum, BASES);
  assert.equal(schema.properties.id.pattern, SLUG.source);
  assert.equal(schema.properties.analyzed.pattern, DATE.source);
  assert.equal(schema.properties.uploaded.pattern, DATE.source);
  assert.equal(schema.properties.schema.maximum, SCHEMA_VERSION);
  assert.deepEqual(schema.$defs.video.properties.platform.enum, PLATFORMS.map((p) => p.id));
  const perPlatform = schema.$defs.video.allOf.map((rule) => rule.if.properties.platform.const);
  assert.deepEqual(perPlatform, PLATFORMS.map((p) => p.id), 'one host/id rule per platform, in table order');
});

test('the schema only uses keywords the subset validator understands', () => {
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}/${i}`));
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      assert.ok(SUPPORTED_KEYWORDS.has(k), `unsupported keyword ${path}/${k}`);
      if (k === 'properties' || k === '$defs') for (const [name, sub] of Object.entries(v)) walk(sub, `${path}/${k}/${name}`);
      else if (['items', 'additionalProperties', 'if', 'then', 'else', 'allOf', 'anyOf'].includes(k)) walk(v, `${path}/${k}`);
    }
  };
  walk(schema, '');
});

test('the subset validator handles the keywords it claims', () => {
  const s = {
    $defs: { n: { type: 'integer', minimum: 1 } },
    type: 'object',
    required: ['a'],
    properties: { a: { $ref: '#/$defs/n' }, b: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'null' }] } },
    additionalProperties: false,
  };
  assert.deepEqual(validateSchema(s, { a: 2 }), []);
  assert.deepEqual(validateSchema(s, { a: 2, b: null }), []);
  assert.equal(validateSchema(s, { a: 0 })[0].path, 'a');
  assert.equal(validateSchema(s, {})[0].message, 'is required');
  assert.equal(validateSchema(s, { a: 1, b: 'x' }).length, 1);
  assert.equal(validateSchema(s, { a: 1, c: 1 })[0].path, 'c');
  assert.throws(() => validateSchema({ oneOf: [] }, 1), /unsupported schema keyword "oneOf"/);
  assert.throws(() => validateSchema({ $ref: 'https://example.com/x' }, 1), /only local \$ref/);
});
