// Recipe drafts: the editable form state behind the dashboard's recipe editor.
// Pure functions, no DOM and no I/O, shared by the browser (served at /lib/draft.mjs) and the tests.
//
// A draft holds what the form edits, as strings: amounts, timestamps ("1:23") and nutrition numbers are typed
// text until recipeFromDraft turns the draft into a recipe object for lib/recipe.mjs. Two rules from the contract
// are built in: a blank amount becomes `amount: null, basis: "unstated"` (the form never invents amounts), and
// fields the form does not know are kept verbatim, so recipeFromDraft(draftFromRecipe(r)) deep-equals r.
//
// Every draft object may carry two internal tracking fields that never reach the recipe:
//   extra  fields the form does not manage, copied back unchanged
//   blank  how an optional field was written when it was empty in the original file ("absent", null, [] or "")

import { parseVideoUrl, videoKey } from './video.mjs';
import { validateRecipe, BASES, STATUSES } from './recipe.mjs';

const ABSENT = 'absent';
const NUTRIENTS = ['calories', 'protein_g', 'carbs_g', 'fat_g'];

const TOP = ['id', 'title', 'status', 'video', 'creator', 'uploaded', 'analyzed', 'summary', 'serves', 'tags',
  'components', 'nutrition', 'notes', 'gaps', 'source'];
const VIDEO = ['platform', 'id', 'url'];
const CREATOR = ['name', 'handle', 'url'];
const COMPONENT = ['name', 'ingredients', 'steps'];
const INGREDIENT = ['item', 'key', 'amount', 'basis', 'note'];
const STEP = ['text', 't'];
const NUTRITION = ['per', 'basis', ...NUTRIENTS, 'note'];
const SOURCE = ['evidence', 'quantity_basis'];

// ---------- small helpers ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const text = (v) => (v == null ? '' : String(v));
const clean = (v) => text(v).trim();

/** Today's date as YYYY-MM-DD in local time. */
export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isEmptyValue(v) {
  return v === null || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);
}

// JSON.parse keeps "__proto__" as an own field; copying it with `out[k] =` or Object.assign would call the
// prototype setter. lib/pack.mjs refuses the same keys in packs.
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Fields of `obj` that are not in `managed`, deep-copied. Prototype keys are dropped. */
function extraOf(obj, managed) {
  const out = {};
  if (!isObj(obj)) return out;
  for (const [k, v] of Object.entries(obj)) if (!managed.includes(k) && !BAD_KEYS.has(k)) out[k] = clone(v);
  return out;
}

/**
 * For each optional field that is absent or empty in `obj`, remember how it was written. `allowed` says which
 * empty form the schema takes; any other one (`"note": null`) is left out, because the form shows it as a blank
 * field and could not clear the problem.
 */
function blankOf(obj, keys, allowed = () => true) {
  const out = {};
  for (const k of keys) {
    if (!isObj(obj) || !Object.hasOwn(obj, k)) out[k] = ABSENT;
    else if (isEmptyValue(obj[k])) out[k] = allowed(obj[k]) ? clone(obj[k]) : ABSENT;
  }
  return out;
}
const emptyText = (v) => v === '';
const onlyNull = (v) => v === null;

/** Writes `value` to out[key], or the field's empty form (from `blank`, else `fallback`) when value is empty. */
function put(out, key, value, blank, fallback = ABSENT) {
  if (value !== undefined && !isEmptyValue(value)) {
    out[key] = value;
    return;
  }
  const mode = blank && Object.hasOwn(blank, key) ? blank[key] : fallback;
  if (mode !== ABSENT) out[key] = clone(mode);
}

const withExtra = (out, extra) => Object.assign(out, clone(extra ?? {}));

// ---------- timestamps ----------

/**
 * Seconds from what a person types: "83", "83.5", "83s", "1:23", "1:02:03". Returns null for blank input and NaN
 * for anything else, so a typo is reported instead of silently dropped.
 */
export function parseTimestamp(input) {
  const s = text(input).trim();
  if (s === '') return null;
  let m = s.match(/^(\d+(?:\.\d+)?)\s*s?$/i);
  if (m) return Number(m[1]);
  m = s.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = s.match(/^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return NaN;
}

/**
 * "m:ss" (or "h:mm:ss") for whole seconds; other numbers are written as plain seconds ("17.5") so that
 * parseTimestamp(formatTimestamp(t)) === t always holds. Blank for null, undefined or anything that isn't seconds.
 */
export function formatTimestamp(t) {
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return t == null ? '' : text(t);
  // Very small or very large times print in exponent form ("1e-7"), which parseTimestamp refuses as a typo.
  if (String(t).includes('e')) return plainDecimal(t);
  if (!Number.isInteger(t)) return String(t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A nutrition figure as the form shows it: blank for none, and never in exponent form, which numberish refuses. */
function numberText(v) {
  if (v == null) return '';
  return typeof v === 'number' && v > 0 && String(v).includes('e') ? plainDecimal(v) : String(v);
}

/** A positive number's shortest decimal digits without an exponent: 1e-7 → "0.0000001", 1e21 → "1000…0". */
function plainDecimal(n) {
  const [mantissa, exp] = String(n).split('e');
  const digits = mantissa.replace('.', '');
  const dot = (mantissa.includes('.') ? mantissa.indexOf('.') : mantissa.length) + Number(exp);
  if (dot <= 0) return `0.${'0'.repeat(-dot)}${digits}`;
  if (dot >= digits.length) return digits + '0'.repeat(dot - digits.length);
  return `${digits.slice(0, dot)}.${digits.slice(dot)}`;
}

// ---------- ids ----------

const FOLD = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

const MAX_SLUG = 60;

/**
 * Kebab-case ASCII id from a title, at most 60 characters, unique against `existingIds` (a Set, array or
 * other iterable) by adding -2, -3, … (the base is shortened to make room for the suffix). Falls back to
 * "recipe" when the title has no usable letters.
 */
export function slugify(title, existingIds = []) {
  let base = text(title)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // combining accents left by NFKD: é → e
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (c) => FOLD[c])
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length > MAX_SLUG) {
    // Cut at a word boundary: keep whole words within the first 60 characters, unless that keeps less than half
    // of them (a very long word after a short one); then cut inside the word.
    const at = base.slice(0, MAX_SLUG + 1).lastIndexOf('-');
    base = at >= MAX_SLUG / 2 ? base.slice(0, at) : base.slice(0, MAX_SLUG);
  }
  if (!base) base = 'recipe';
  const taken = new Set(existingIds ?? []);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const id = `${base.slice(0, MAX_SLUG - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken.has(id)) return id;
  }
}

// ---------- drafts ----------

export const emptyIngredient = () => ({ item: '', key: '', amount: '', basis: 'unstated', note: '', extra: {}, blank: {} });
export const emptyStep = () => ({ text: '', t: '', extra: {}, blank: {} });
export const emptyComponent = (name = '') => ({ name, ingredients: [emptyIngredient()], steps: [emptyStep()], extra: {} });

/** The @handle in a creator URL such as https://www.youtube.com/@name or https://www.tiktok.com/@name. */
export function handleFromUrl(url) {
  const m = text(url).match(/^https?:\/\/[^/]+\/(@[^/?#]+)/);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return ''; // a broken escape such as "@100%"
  }
}

/**
 * A blank draft. `from` may be a video URL, a parsed video ({ platform, id, url }) or a queue entry
 * ({ video, title, creator, creatorUrl }); a queue entry also fills the title and creator from its oEmbed data.
 */
export function emptyDraft(from, { date = today() } = {}) {
  const d = {
    id: '',
    title: '',
    status: 'analyzed',
    video: { url: '', platform: '', extra: {}, blank: {} },
    creator: { name: '', handle: '', url: '', extra: {}, blank: {} },
    uploaded: '',
    analyzed: date,
    summary: '',
    serves: '',
    tags: [],
    components: [emptyComponent()],
    nutrition: null,
    notes: [],
    gaps: [],
    source: { evidence: '', quantity_basis: '', extra: {}, blank: {} },
    extra: {},
    blank: {},
    original: null,
  };
  if (typeof from === 'string') {
    d.video.url = parseVideoUrl(from)?.url ?? from.trim();
  } else if (isObj(from) && isObj(from.video)) {
    d.video.url = text(from.video.url);
    d.video.platform = text(from.video.platform);
    d.title = clean(from.title);
    d.creator.name = clean(from.creator);
    d.creator.url = clean(from.creatorUrl);
    d.creator.handle = handleFromUrl(from.creatorUrl);
    if (from.id) d.queueId = String(from.id);
  } else if (isObj(from) && from.url) {
    d.video.url = text(from.url);
    d.video.platform = text(from.platform);
  }
  return d;
}

/** Form state for an existing recipe. */
export function draftFromRecipe(r) {
  const video = isObj(r.video) ? r.video : {};
  const creator = isObj(r.creator) ? r.creator : {};
  const nutrition = isObj(r.nutrition) ? r.nutrition : null;
  const source = isObj(r.source) ? r.source : {};
  return {
    id: text(r.id),
    title: text(r.title),
    status: text(r.status),
    // platform says whether the link is a declared web page; blank remembers whether video.id was written.
    video: { url: text(video.url), platform: text(video.platform), extra: extraOf(video, VIDEO), blank: blankOf(video, ['id']) },
    creator: {
      name: text(creator.name),
      handle: text(creator.handle),
      url: text(creator.url),
      extra: extraOf(creator, CREATOR),
      blank: blankOf(creator, ['handle', 'url'], onlyNull),
    },
    uploaded: text(r.uploaded),
    analyzed: text(r.analyzed),
    summary: text(r.summary),
    serves: text(r.serves),
    tags: Array.isArray(r.tags) ? r.tags.map(text) : [],
    components: (Array.isArray(r.components) ? r.components : []).map((c) => ({
      name: text(c?.name),
      ingredients: (Array.isArray(c?.ingredients) ? c.ingredients : []).map((i) => ({
        item: text(i?.item),
        key: text(i?.key),
        amount: text(i?.amount),
        basis: text(i?.basis),
        note: text(i?.note),
        extra: extraOf(i, INGREDIENT),
        blank: blankOf(i, ['note'], emptyText),
      })),
      steps: (Array.isArray(c?.steps) ? c.steps : []).map((s) => ({
        text: text(s?.text),
        t: formatTimestamp(s?.t),
        extra: extraOf(s, STEP),
        blank: blankOf(s, ['t']),
      })),
      extra: extraOf(c, COMPONENT),
    })),
    nutrition: nutrition && {
      per: text(nutrition.per),
      basis: text(nutrition.basis),
      ...Object.fromEntries(NUTRIENTS.map((k) => [k, numberText(nutrition[k])])),
      note: text(nutrition.note),
      extra: extraOf(nutrition, NUTRITION),
      blank: {
        ...blankOf(nutrition, ['per', 'basis']),
        ...blankOf(nutrition, NUTRIENTS, onlyNull),
        ...blankOf(nutrition, ['note'], emptyText),
      },
    },
    notes: Array.isArray(r.notes) ? r.notes.map(text) : [],
    gaps: Array.isArray(r.gaps) ? r.gaps.map(text) : [],
    source: {
      evidence: text(source.evidence),
      quantity_basis: text(source.quantity_basis),
      extra: extraOf(source, SOURCE),
      blank: blankOf(source, SOURCE, emptyText),
    },
    extra: extraOf(r, TOP),
    blank: blankOf(r, ['uploaded', 'serves', 'nutrition', 'notes', 'gaps', 'source']),
    original: { id: text(r.id), videoKey: videoKey(r.video) },
  };
}

const ingredientIsEmpty = (i) =>
  !clean(i.item) && !clean(i.key) && !clean(i.amount) && !clean(i.note) && !Object.keys(i.extra ?? {}).length;
const stepIsEmpty = (s) => !clean(s.text) && !clean(s.t) && !Object.keys(s.extra ?? {}).length;
const componentIsEmpty = (c) =>
  !clean(c.name) && !Object.keys(c.extra ?? {}).length &&
  (c.ingredients ?? []).every(ingredientIsEmpty) && (c.steps ?? []).every(stepIsEmpty);

/** A number typed in the form ("12.5" or "12,5"), or the trimmed text when it isn't one (checkDraft reports that). */
function numberish(v) {
  const s = clean(v).replace(/^(-?\d+),(\d{1,2})$/, '$1.$2');
  if (s === '') return undefined;
  return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : s;
}

function ingredientFromDraft(i) {
  const out = { item: clean(i.item), key: clean(i.key).toLowerCase() };
  const amount = clean(i.amount);
  // A blank amount is always "not given": the form never invents one.
  out.amount = amount === '' ? null : amount;
  out.basis = amount === '' ? 'unstated' : clean(i.basis);
  put(out, 'note', clean(i.note), i.blank);
  return withExtra(out, i.extra);
}

function stepFromDraft(s) {
  const out = { text: clean(s.text) };
  const raw = clean(s.t);
  const t = parseTimestamp(raw);
  // An unreadable time is passed through as text so the contract check reports it.
  put(out, 't', t === null ? undefined : Number.isNaN(t) ? raw : t, s.blank);
  return withExtra(out, s.extra);
}

function nutritionFromDraft(n) {
  if (!n) return undefined;
  // Nothing typed is no nutrition. The source alone says nothing about the food, and the editor's "Add nutrition"
  // opens the panel with one picked.
  const typed = [n.per, ...NUTRIENTS.map((k) => n[k]), n.note].some((v) => clean(v) !== '');
  if (!typed && !Object.keys(n.extra ?? {}).length) return undefined;
  const out = {};
  put(out, 'per', clean(n.per), n.blank);
  put(out, 'basis', clean(n.basis), n.blank);
  for (const k of NUTRIENTS) put(out, k, numberish(n[k]), n.blank);
  put(out, 'note', clean(n.note), n.blank);
  return withExtra(out, n.extra);
}

function sourceFromDraft(s) {
  if (!s) return undefined;
  const out = {};
  put(out, 'evidence', clean(s.evidence), s.blank);
  put(out, 'quantity_basis', clean(s.quantity_basis), s.blank);
  withExtra(out, s.extra);
  return Object.keys(out).length ? out : undefined;
}

/**
 * The draft's video link parsed. A web page is only accepted when the draft came from one (a web recipe or a
 * queued web page: video.platform "web"), the same explicit opt-in the queue asks for.
 */
export const draftVideo = (d) => parseVideoUrl(clean(d?.video?.url), { allowWeb: d?.video?.platform === 'web' });

/** The recipe object a draft describes. Empty ingredient, step and component rows are left out. */
export function recipeFromDraft(d) {
  const r = {};
  r.id = clean(d.id);
  r.title = clean(d.title);
  r.status = clean(d.status);

  const parsed = draftVideo(d);
  if (parsed) {
    r.video = { platform: parsed.platform };
    // A null id is written as the original file had it (absent or null); a new recipe writes null.
    put(r.video, 'id', parsed.id ?? undefined, d.video?.blank, null);
    r.video.url = parsed.url;
  } else {
    r.video = { url: clean(d.video?.url) };
  }
  withExtra(r.video, d.video?.extra);

  const c = d.creator ?? {};
  r.creator = { name: clean(c.name) };
  put(r.creator, 'handle', clean(c.handle), c.blank);
  put(r.creator, 'url', clean(c.url), c.blank);
  withExtra(r.creator, c.extra);

  put(r, 'uploaded', clean(d.uploaded), d.blank);
  r.analyzed = clean(d.analyzed);
  r.summary = clean(d.summary);
  put(r, 'serves', clean(d.serves), d.blank, null); // the contract writes "not stated" as null
  r.tags = (d.tags ?? []).map((t) => clean(t).toLowerCase()).filter(Boolean);

  r.components = (d.components ?? []).filter((x) => !componentIsEmpty(x)).map((x) => withExtra({
    name: clean(x.name),
    ingredients: (x.ingredients ?? []).filter((i) => !ingredientIsEmpty(i)).map(ingredientFromDraft),
    steps: (x.steps ?? []).filter((s) => !stepIsEmpty(s)).map(stepFromDraft),
  }, x.extra));

  put(r, 'nutrition', nutritionFromDraft(d.nutrition), d.blank);
  put(r, 'notes', (d.notes ?? []).map(clean).filter(Boolean), d.blank);
  put(r, 'gaps', (d.gaps ?? []).map(clean).filter(Boolean), d.blank);
  put(r, 'source', sourceFromDraft(d.source), d.blank);
  withExtra(r, d.extra);
  // Fields the form does not know follow the ones it writes, except `schema`: lib/migrate.mjs puts it first, so a
  // recipe saved unchanged is the same file.
  return Object.hasOwn(r, 'schema') ? { schema: r.schema, ...r } : r;
}

// ---------- checks ----------

// CLAUDE.md: "Vague filler like 'some' counts as unstated."
const VAGUE = /^some$/i;

const HANDLE = /^@\S+$/;
const NUTRITION_BASES = BASES.filter((b) => b !== 'unstated');
// The schema's lowercase rule is "no \p{Lu} or \p{Lt}". toLowerCase leaves a few capitals as they are (U+2102,
// U+211D: letters with no small form), so the contract takes them and the schema does not.
const CAPITAL = /[\p{Lu}\p{Lt}]/u;
const keepsCapital = (v) => typeof v === 'string' && v === v.toLowerCase() && CAPITAL.test(v);
// The schema's host rule for a web page: lowercase letters, digits, dashes and underscores, the last name starting with
// a letter. parseVideoUrl also takes a last name that starts with a digit ("example.1a").
const WEB_PAGE = /^https:\/\/(?:[a-z0-9_-]+\.)+[a-z][a-z0-9_-]*\.?(?:[/?#]\S*)?$/;

/**
 * The rules of schema/recipe.schema.json that validateRecipe does not check, which `npm run validate` and the
 * server's recipe saves apply as well: a creator handle, nutrition (per and basis required, numbers >= 0), source and
 * ingredient notes as text, serves as text or null, tags and keys without a capital toLowerCase keeps, and a web
 * page's host. Written out by hand because the browser cannot load the schema file (the server only serves public/
 * and lib/); test/draft.test.mjs and test/audit-editor.test.mjs check it against the schema.
 * Each problem starts with the field path, like validateRecipe's.
 */
export function optionalFieldProblems(r) {
  const out = [];
  const textOrNull = (v) => v == null || typeof v === 'string';
  if (!isObj(r)) return out;
  const handle = r.creator?.handle;
  if (handle != null && !(typeof handle === 'string' && HANDLE.test(handle))) {
    out.push('creator.handle must start with @ and have no spaces, e.g. @name');
  }
  if (r.serves !== undefined && !textOrNull(r.serves)) out.push('serves must be text');
  if (Array.isArray(r.tags) && r.tags.some(keepsCapital)) out.push('tags must be lowercase strings');
  // Only a link the parser takes as a web page: any other link already has the contract's message.
  const video = isObj(r.video) ? r.video : {};
  if (video.platform === 'web' && parseVideoUrl(video.url, { allowWeb: true })?.platform === 'web' && !WEB_PAGE.test(video.url)) {
    out.push('video.url host may only have lowercase letters, digits, dashes, underscores and dots, and must end in a name that starts with a letter');
  }
  (Array.isArray(r.components) ? r.components : []).forEach((c, ci) => {
    (Array.isArray(c?.ingredients) ? c.ingredients : []).forEach((i, ii) => {
      const p = `components[${ci}].ingredients[${ii}]`;
      if (isObj(i) && 'note' in i && typeof i.note !== 'string') out.push(`${p}.note must be text`);
      if (isObj(i) && keepsCapital(i.key)) out.push(`${p}.key must be a lowercase filter key`);
    });
  });
  const n = r.nutrition;
  if (n != null) {
    if (!isObj(n)) out.push('nutrition must be an object');
    else {
      if (!(typeof n.per === 'string' && /\S/.test(n.per))) out.push('nutrition.per is required: what the figures are for, e.g. serving');
      if (!NUTRITION_BASES.includes(n.basis)) out.push(`nutrition.basis must be one of ${NUTRITION_BASES.join(', ')}`);
      for (const k of NUTRIENTS) {
        const v = n[k];
        if (v == null) continue;
        if (!(typeof v === 'number' && Number.isFinite(v))) out.push(`nutrition.${k} must be a number`);
        else if (v < 0) out.push(`nutrition.${k} must be 0 or more`);
      }
      if ('note' in n && typeof n.note !== 'string') out.push('nutrition.note must be text');
    }
  }
  const s = r.source;
  if (s != null) {
    if (!isObj(s)) out.push('source must be an object');
    else for (const k of SOURCE) if (k in s && typeof s[k] !== 'string') out.push(`source.${k} must be text`);
  }
  return out;
}

/**
 * Everything wrong with a draft: the contract's problems (validateRecipe), the schema's optional-field rules
 * (optionalFieldProblems: a handle without @, nutrition without per or basis, a nutrition value that isn't a
 * number) and form-level ones (an id or video already in the bank, an amount typed while the basis says
 * "unstated", vague filler typed as an amount, a time that isn't m:ss or seconds). Each problem starts with the
 * field path, so a draft that passes here also passes `npm run validate`.
 * The draft's own original id and video (when editing) don't count as duplicates.
 */
export function checkDraft(draft, { existingIds = [], existingVideoKeys = [] } = {}) {
  const r = recipeFromDraft(draft);
  const own = draft.original ?? null;
  const form = [];

  const ids = new Set(existingIds ?? []);
  if (r.id && r.id !== own?.id && ids.has(r.id)) form.push(`id "${r.id}" is already used by another recipe`);

  const parsed = draftVideo(draft);
  if (parsed) {
    const key = videoKey(parsed);
    const keys = existingVideoKeys instanceof Map ? existingVideoKeys : new Map([...(existingVideoKeys ?? [])].map((k) => [k, null]));
    const other = keys.get(key);
    // A video listed under the draft's own id is its own: after a save that changed the video, the editor's bank
    // still has the old one under that id. The server, too, only compares with the other recipes.
    if (key !== own?.videoKey && keys.has(key) && !(own?.id && other === own.id)) {
      form.push(`video is already in the bank${other ? ` as "${other}"` : ''}`);
    }
  }

  let ci = 0;
  for (const c of draft.components ?? []) {
    if (componentIsEmpty(c)) continue;
    let ii = 0;
    for (const i of c.ingredients ?? []) {
      if (ingredientIsEmpty(i)) continue;
      const p = `components[${ci}].ingredients[${ii}]`;
      const amount = clean(i.amount);
      if (amount && clean(i.basis) === 'unstated') {
        form.push(`${p}.basis says the amount is not given, but "${amount}" is typed: pick where the amount comes from, or clear it`);
      } else if (VAGUE.test(amount)) {
        form.push(`${p}.amount "${amount}" is vague filler: leave the amount blank (amount not given)`);
      }
      ii++;
    }
    let si = 0;
    for (const s of c.steps ?? []) {
      if (stepIsEmpty(s)) continue;
      if (Number.isNaN(parseTimestamp(s.t))) {
        form.push(`components[${ci}].steps[${si}].t "${clean(s.t)}" is not a time: use m:ss or seconds`);
      }
      si++;
    }
    ci++;
  }

  // The form-level message is the clearer one for a field; drop the contract's message for the same field.
  const paths = new Set(form.map((m) => m.split(' ')[0]));
  const contract = [...validateRecipe(r), ...optionalFieldProblems(r)].filter((m) => {
    const head = m.split(' ')[0];
    if (paths.has(head)) return false;
    // "….amount must be null when basis is unstated" is covered by the form's "….basis says …" message.
    return !paths.has(head.replace(/\.amount$/, '.basis'));
  });
  return [...form, ...contract];
}

/**
 * Where each recipe component, ingredient and step came from in the draft (recipeFromDraft leaves out empty
 * rows, so recipe indexes can differ from draft indexes): [{ index, ingredients: [draftIndex…], steps: […] }].
 */
export function draftIndexMap(d) {
  const out = [];
  (d.components ?? []).forEach((c, index) => {
    if (componentIsEmpty(c)) return;
    out.push({
      index,
      ingredients: (c.ingredients ?? []).flatMap((i, n) => (ingredientIsEmpty(i) ? [] : [n])),
      steps: (c.steps ?? []).flatMap((s, n) => (stepIsEmpty(s) ? [] : [n])),
    });
  });
  return out;
}

// The server's JSON Schema check (and `npm run validate`) words a problem as "schema: <path>: <message>"
// (formatSchemaErrors in lib/json-schema.mjs). Written as "<path> <message>", it reads like validateRecipe's.
const SCHEMA_LINE = /^schema: (\S+?): ([^]*)$/;

/** A problem in validateRecipe's shape: "schema: tags[0]: must match …" becomes "tags must match …". */
function contractWords(problem) {
  const m = String(problem).match(SCHEMA_LINE);
  if (!m) return String(problem);
  // A list item is pointed at by its list: the form shows tags in one field, and drops blank notes and gaps.
  const path = m[1] === '(root)' ? '' : m[1].replace(/^(tags|notes|gaps)\[\d+\]$/, '$1');
  return `${path} ${m[2]}`.trim();
}

const FIELD_FOR = {
  id: 'id', title: 'title', status: 'status', summary: 'summary', analyzed: 'analyzed', uploaded: 'uploaded',
  serves: 'serves', tags: 'tags', notes: 'notes', gaps: 'gaps', partial: 'gaps', components: 'components', video: 'video.url',
  'video.url': 'video.url', 'video.platform': 'video.url', 'video.id': 'video.url', 'creator.name': 'creator.name',
  'creator.url': 'creator.url', 'creator.handle': 'creator.handle',
};

/**
 * The draft field a checkDraft problem is about, as a dotted path ("components.1.ingredients.0.amount",
 * "creator.name"), a row or a list ("components.1.steps.0", "gaps", "components": its first field, or its add
 * button), or null when the problem is about neither. The editor uses it to focus the field.
 */
export function problemField(problem, d) {
  const head = contractWords(problem).split(' ')[0];
  const map = draftIndexMap(d);
  // A row's field, or the row itself ("components[0].steps[1] must be an object", from the server or a pack).
  let m = head.match(/^components\[(\d+)\]\.(ingredients|steps)\[(\d+)\](?:\.(\w+))?$/);
  if (m) {
    const c = map[Number(m[1])];
    const row = c?.[m[2]][Number(m[3])];
    return row == null ? null : `components.${c.index}.${m[2]}.${row}${m[4] ? `.${m[4]}` : ''}`;
  }
  m = head.match(/^components\[(\d+)\]\.(\w+)$/);
  if (m) {
    const c = map[Number(m[1])];
    return c ? `components.${c.index}.name` : null;
  }
  m = head.match(/^nutrition\.(\w+)$/);
  if (m) return `nutrition.${m[1]}`;
  return FIELD_FOR[head] ?? null;
}

// Plain words for the contract's messages: what to do in the form, with no field path and no "must be".
const TOP_LEVEL = [
  [/^not a JSON object/, 'The recipe could not be read. Reload the form and try again.'],
  [/^schema /, 'The recipe was written for another version of the format. Reload the form.'],
  [/^id must be a kebab-case/, 'Add an id: lowercase words joined by dashes, like chicken-thighs. It follows the title until you change it.'],
  [/^id ".*" must match filename/, 'The id has to be the name of the file.'],
  [/^title is required/, 'Add a title.'],
  [/^status must be/, 'Pick whether the recipe is full or partial.'],
  [/^summary is required/, 'Add a short summary: one or two plain sentences.'],
  [/^analyzed must be a real/, 'The date it was analysed is not on the calendar. Check the day and the month.'],
  [/^uploaded must be a real/, 'The date it was posted is not on the calendar. Check the day and the month, or leave it empty.'],
  [/^analyzed must be/, 'Add the date it was analysed, as YYYY-MM-DD.'],
  [/^uploaded must be/, 'Write the date it was posted as YYYY-MM-DD, or leave it empty.'],
  [/^video\.url (?:host |must match \^https:\/\/\(\?!)/, 'The web page’s address does not fit the recipe format: its host name may only have letters, digits, dashes, underscores and dots, and the part after the last dot has to start with a letter.'],
  [/^video\.url /, 'Add a link to the video or page: YouTube, TikTok, Instagram, Facebook, Pinterest, X, or an https web page.'],
  [/^video\.(platform|id) /, 'The video link and its platform do not agree. Paste the link again.'],
  [/^creator\.name is required/, 'Add the creator’s name.'],
  [/^creator\.url /, 'The profile link has to start with http:// or https://.'],
  [/^creator\.handle /, 'The handle has to start with @ and have no spaces, like @name.'],
  [/^tags must/, 'Write tags in lowercase.'],
  [/^serves must be/, 'Write what it makes as text.'],
  [/^components must be/, 'Add an ingredient or a step.'],
  [/^(notes|gaps) must/, 'Write notes and gaps as text lines.'],
  [/^partial recipes must list gaps/, 'A partial recipe has to say what the video leaves out: add a line under “What the video doesn’t say”.'],
  [/^nutrition must be/, 'The nutrition section could not be read. Clear it and fill it in again.'],
  [/^nutrition\.per /, 'Nutrition: say what the figures are for, like serving.'],
  [/^nutrition\.basis /, 'Nutrition: pick where the figures come from.'],
  [/^nutrition\.note /, 'The nutrition note has to be text.'],
  [/^source /, 'The source section could not be read. Clear it and fill it in again.'],
  [/^source\.\w+ /, 'The source notes have to be text.'],
];
const NUTRIENT_WORD = { calories: 'calories', protein_g: 'protein', carbs_g: 'carbs', fat_g: 'fat' };
const ROW_FIELD = {
  item: [/ is required/, 'name the ingredient'],
  key: [/ must (?:be a lowercase|match)/, 'add a filter key in lowercase, like chicken'],
  amount: [/ is required when/, 'add the amount as the creator said it, or pick “amount not given”'],
  basis: [/ must be one of/, 'pick where the amount comes from'],
  note: [/ must be (?:text|string)/, 'the note has to be text'],
  text: [/ is required/, 'write the step'],
  t: [/ must be seconds/, 'the time has to be 0 or more'],
};

/**
 * One problem from checkDraft in plain words. `d` is the draft and `r` its recipe (recipeFromDraft(d)): they
 * give the part and row numbers as the form shows them, and the ingredient's name. Nothing that reaches the
 * editor's list of things to fix shows a contract path or "must be".
 */
export function describeProblem(problem, d, r = recipeFromDraft(d)) {
  const fromSchema = SCHEMA_LINE.test(String(problem));
  const p = contractWords(problem);
  const head = p.split(' ')[0];
  const rest = p.slice(head.length + 1);
  // Blank rows are not in the recipe, so its indexes can differ from the numbers on the form.
  const at = problemField(p, d)?.split('.') ?? [];
  const no = (i, fallback) => Number(at[i] ?? fallback) + 1;
  // A row that is not an object (a server or pack message, never the form's own) has no field after its path;
  // problemField still maps it to the form's numbers.
  let m = p.match(/^components\[(\d+)\]\.(ingredients|steps)\[(\d+)\] must be (?:an )?object/);
  if (m) return `Part ${no(1, m[1])} › ${m[2] === 'ingredients' ? 'ingredient' : 'step'} ${no(3, m[3])}: this row could not be read: remove it and add it again`;
  m = head.match(/^components\[(\d+)\]\.(ingredients|steps)\[(\d+)\]\.(\w+)$/);
  if (m) {
    const c = r?.components?.[Number(m[1])];
    const row = c?.[m[2]]?.[Number(m[3])];
    const part = c?.name || `Part ${no(1, m[1])}`;
    const what = m[2] === 'ingredients'
      ? `ingredient ${no(3, m[3])}${row?.item ? ` (${row.item})` : ''}`
      : `step ${no(3, m[3])}`;
    const field = m[4];
    let plain;
    if (field === 'basis' && rest.startsWith('says the amount is not given')) plain = `an amount is typed but it is marked not given: pick where the amount comes from, or clear it`;
    else if (field === 'amount' && rest.startsWith('must be null')) plain = 'the amount is marked not given: clear it, or pick where it comes from';
    else if (field === 'amount' && /vague filler/.test(rest)) plain = 'leave the amount empty instead of “some” (it shows as “amount not given”)';
    else if (field === 't' && /is not a time/.test(rest)) plain = `${rest.slice(rest.indexOf('"'), rest.lastIndexOf(' is not a time'))} is not a time: write it as m:ss or seconds`;
    else plain = ROW_FIELD[field]?.[0].test(` ${rest}`) ? ROW_FIELD[field][1] : 'check this field';
    return `${part} › ${what}: ${plain}`;
  }
  m = head.match(/^components\[(\d+)\]\.(\w+)$/);
  if (m) {
    const c = r?.components?.[Number(m[1])];
    const part = c?.name || `Part ${no(1, m[1])}`;
    return m[2] === 'name' ? `Part ${no(1, m[1])}: give it a name, like Chicken or Pan sauce` : `${part}: check this part`;
  }
  if (/^components\[\d+\] must be (?:an )?object/.test(p)) return 'One part of the recipe could not be read: remove it and add it again.';
  m = head.match(/^nutrition\.(\w+)$/);
  if (m && NUTRIENT_WORD[m[1]]) return `Nutrition: ${NUTRIENT_WORD[m[1]]} has to be ${/ 0 or more| >= 0/.test(rest) ? '0 or more' : 'a number'}.`;
  for (const [re, text] of TOP_LEVEL) if (re.test(p)) return text;
  // A schema rule this list does not know: its words are a pattern, not something to show.
  if (fromSchema) return 'One field does not fit the recipe format. Download the recipe file and run npm run validate to see which.';
  return p; // a message of the form itself ("id … is already used", "video is already in the bank")
}

/**
 * The status line after the server refused a save (400 { problems }): the first `max` problems in plain words, then
 * how many more. Plain text: the caller sets it as text, never as markup, since a problem may quote the recipe.
 */
export function serverProblemsLine(problems, d, r = recipeFromDraft(d), max = 3) {
  const plain = [...new Set((problems ?? []).map((p) => describeProblem(p, d, r).replace(/\.$/, '')))];
  const n = plain.length;
  const more = n > max ? `; and ${n - max} more` : '';
  return `Not saved. The server found ${n} problem${n === 1 ? '' : 's'}: ${plain.slice(0, max).join('; ')}${more}.`;
}

/** The text of a recipe file: two-space JSON with a trailing newline, like the files in recipes/. */
export function formatRecipe(r) {
  return JSON.stringify(r, null, 2) + '\n';
}

export { BASES, STATUSES };
