// Validates every recipes/*.json against the contract in lib/recipe.mjs and, once that
// passes, against the JSON Schema in schema/recipe.schema.json (which also covers optional
// fields such as nutrition and source), and checks data/queue.json entries: a supported
// link, the declared platform and the matching (or null) video id.
// Exit code 1 on any problem. Warnings (no failure): queue entries that are already
// recipes, ingredient keys the shopping list can't place in an aisle (AISLE_KEYS in lib/plan.mjs), keys or
// tags with whitespace at either end (the filters ignore it), and an amount that is only "some" (filler).
//
//   node scripts/validate.mjs          human-readable output
//   node scripts/validate.mjs --json   one JSON report on stdout: { ok, recipes, queue, problems, warnings }
//
// RECIPE_BANK_DIR points at another data folder (one holding recipes/ and data/), e.g. for tests.

import './node-version.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateRecipe } from '../lib/recipe.mjs';
import { validateSchema, formatSchemaErrors } from '../lib/json-schema.mjs';
import { parseVideoUrl, videoKey } from '../lib/video.mjs';
import { aisleOf } from '../lib/plan.mjs';

const REPO = resolve(import.meta.dirname, '..');
const ROOT = resolve(process.env.RECIPE_BANK_DIR || REPO);
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const unknown = args.filter((a) => a !== '--json');
if (unknown.length) {
  console.error(`Unknown argument: ${unknown.join(' ')}\nUsage: node scripts/validate.mjs [--json]`);
  process.exit(2);
}

const problems = [];
const warnings = [];
const fail = (where, message) => {
  problems.push({ where, message });
  if (!asJson) console.error(`✗ ${where}: ${message}`);
};
const warn = (where, message) => {
  warnings.push({ where, message });
  if (!asJson) console.warn(`! ${where}: ${message}`);
};

const schema = JSON.parse(await readFile(join(REPO, 'schema', 'recipe.schema.json'), 'utf8'));
let files = [];
try {
  files = (await readdir(join(ROOT, 'recipes'))).filter((f) => f.endsWith('.json')).sort();
} catch (e) {
  fail('recipes', e.code === 'ENOENT' ? `recipes/ is missing in ${ROOT}` : `recipes/ could not be read (${e.message})`);
}
const seen = new Map();
for (const f of files) {
  let r;
  try {
    r = JSON.parse(await readFile(join(ROOT, 'recipes', f), 'utf8'));
  } catch (e) {
    fail(f, `invalid JSON (${e.message})`);
    continue;
  }
  let errs;
  try {
    errs = validateRecipe(r, f.slice(0, -5));
  } catch (e) {
    // A shape the validator cannot walk fails this file only; the other files and the report still come out.
    fail(f, `malformed recipe (${e.message})`);
    continue;
  }
  for (const e of errs) fail(f, e);
  // The schema repeats the contract's rules, so only report it once the contract passes.
  if (!errs.length) for (const e of formatSchemaErrors(validateSchema(schema, r))) fail(f, `schema: ${e}`);
  if (!r || typeof r !== 'object') continue;
  // A recipe without a usable video has no key; two of them are not "the same video".
  let key = '';
  try { key = videoKey(r.video); } catch { /* an unusable video is reported above */ }
  if (key) {
    if (seen.has(key)) fail(f, `same video as ${seen.get(key)}`);
    seen.set(key, f);
  }
  // As written in the file: ingredientKeys() would take the spaces off that this warns about.
  let keys = [];
  try { keys = [...new Set((r.components ?? []).flatMap((c) => (c.ingredients ?? []).map((i) => i.key)))]; } catch { /* malformed components are reported above */ }
  const padded = (v) => typeof v === 'string' && v !== v.trim();
  for (const k of keys) {
    if (padded(k)) warn(f, `ingredient key ${JSON.stringify(k)} starts or ends with whitespace; write it without`);
    if (typeof k === 'string' && aisleOf(k) === 'other') {
      warn(f, `ingredient key "${k}" has no shopping-list aisle; add it to AISLE_KEYS in lib/plan.mjs`);
    }
  }
  for (const t of Array.isArray(r.tags) ? r.tags : []) {
    if (padded(t)) warn(f, `tag ${JSON.stringify(t)} starts or ends with whitespace; write it without`);
  }
  // CLAUDE.md, rule 1: vague filler like "some" counts as unstated. Only the bare word: "a little bit", "a good
  // amount" and "to taste" are the creator's own words. Names are shown as JSON when they are not text.
  const label = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  for (const c of Array.isArray(r.components) ? r.components : []) {
    for (const i of Array.isArray(c?.ingredients) ? c.ingredients : []) {
      if (typeof i?.amount !== 'string' || i.amount.trim().toLowerCase() !== 'some' || i.basis === 'unstated') continue;
      warn(f, `${label(c.name)} / ${label(i.item)}: amount ${JSON.stringify(i.amount)} is filler; use amount null and basis "unstated"`);
    }
  }
}

let queue = [];
try {
  const parsed = JSON.parse(await readFile(join(ROOT, 'data', 'queue.json'), 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('must be an array');
  queue = parsed;
} catch (e) {
  if (e.code !== 'ENOENT') fail('data/queue.json', e.message);
}
const STATUSES = ['queued', 'analyzing', 'failed'];
const queueIds = new Map();
queue.forEach((q, i) => {
  const at = `data/queue.json[${i}]`;
  if (!q?.id) fail(at, 'id is required');
  else if (queueIds.has(q.id)) fail(at, `id ${JSON.stringify(q.id)} is also used by ${queueIds.get(q.id)}`);
  else queueIds.set(q.id, at);
  const parsed = parseVideoUrl(q?.video?.url, { allowWeb: q?.video?.platform === 'web' });
  if (!parsed) fail(at, 'video.url is not a supported link (web pages require platform "web" and HTTPS)');
  if (parsed && q.video.platform !== parsed.platform) fail(at, `video.platform must be "${parsed.platform}"`);
  if (parsed?.id && q.video.id !== parsed.id) fail(at, `video.id must be "${parsed.id}"`);
  if (parsed && !parsed.id && q.video.id != null) fail(at, 'video.id must be null or omitted for web pages and unresolved short links');
  if (!STATUSES.includes(q?.status)) fail(at, `status must be one of ${STATUSES.join(', ')}`);
  const key = videoKey(q?.video);
  if (key && seen.has(key)) warn(at, `already analyzed as ${seen.get(key)}; remove it from the queue`);
});

if (asJson) {
  const report = { ok: problems.length === 0, recipes: files.length, queue: queue.length, problems, warnings };
  console.log(JSON.stringify(report, null, 2));
  // exitCode rather than exit(), so a long report on a pipe is flushed before Node quits.
  process.exitCode = problems.length ? 1 : 0;
} else if (problems.length) {
  console.error(`\n${problems.length} problem(s).`);
  // An explicit exit, so callers that import this script in-process (test/platform-validation.test.mjs) see the failure.
  process.exit(1);
} else {
  console.log(`✓ ${files.length} recipe(s) and ${queue.length} queue entr${queue.length === 1 ? 'y' : 'ies'} valid.`);
}
