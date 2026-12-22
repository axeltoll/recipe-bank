// Recipe file contract. One JSON file per recipe in recipes/<id>.json.
// The full field reference lives in schema/recipe.schema.json (checked against this file by
// test/schema.test.mjs); this module is the enforced subset (run `npm run validate`).

import { parseVideoUrl, PLATFORMS } from './video.mjs';

export const STATUSES = ['analyzed', 'partial'];
export const BASES = ['on-screen', 'spoken', 'description', 'unstated'];

/**
 * Version of this contract. A recipe's optional integer `schema` field says which version it
 * was written for; a missing field means 1. lib/migrate.mjs upgrades older files.
 */
export const SCHEMA_VERSION = 1;

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** True for a date that is on the calendar: "2028-02-29", not "2026-02-30" or "2026-13-45". The schema's pattern cannot say this. */
export function isCalendarDate(v) {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const day = new Date(`${v}T00:00:00Z`);
  // An engine may roll 30 February over to March, so the day has to come back as written.
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === v;
}
/** How a link in a recipe file is written: lowercase http:// or https://, no spaces. Same as the JSON Schema. */
export const WEB_LINK = /^https?:\/\/\S+$/;

/**
 * True for a link a recipe file may carry: written as WEB_LINK and parsed by the URL parser as http: or
 * https:. Recipe files arrive from packs and the editor, and their links end up in href attributes, so
 * javascript:, data:, vbscript:, mixed-case or space-padded schemes and entity tricks are all refused here.
 */
export function isWebLink(v) {
  if (typeof v !== 'string' || !WEB_LINK.test(v)) return false;
  try {
    const { protocol } = new URL(v);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Returns a list of human-readable problems; empty means valid. */
export function validateRecipe(r, fileId) {
  const errs = [];
  const need = (cond, msg) => cond || errs.push(msg);
  const str = (v) => typeof v === 'string' && v.trim().length > 0;
  // A value from the file, for a message. An object such as {"toString": 1} cannot be turned into a string.
  const shown = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v));

  need(r && typeof r === 'object', 'not a JSON object');
  if (errs.length) return errs;

  if (r.schema != null) need(Number.isInteger(r.schema) && r.schema >= 1 && r.schema <= SCHEMA_VERSION, `schema must be an integer from 1 to ${SCHEMA_VERSION}`);
  need(str(r.id) && SLUG.test(r.id), 'id must be a kebab-case slug');
  if (fileId) need(r.id === fileId, `id "${shown(r.id)}" must match filename "${fileId}.json"`);
  need(str(r.title), 'title is required');
  need(STATUSES.includes(r.status), `status must be one of ${STATUSES.join(', ')}`);
  need(str(r.summary), 'summary is required');
  need(str(r.analyzed) && DATE.test(r.analyzed), 'analyzed must be YYYY-MM-DD');
  if (r.uploaded != null) need(typeof r.uploaded === 'string' && DATE.test(r.uploaded), 'uploaded must be YYYY-MM-DD');
  const dated = (v) => typeof v === 'string' && DATE.test(v);
  if (dated(r.analyzed)) need(isCalendarDate(r.analyzed), 'analyzed must be a real calendar date');
  if (dated(r.uploaded)) need(isCalendarDate(r.uploaded), 'uploaded must be a real calendar date');

  const parsed = isWebLink(r.video?.url) ? parseVideoUrl(r.video.url, { allowWeb: r.video.platform === 'web' }) : null;
  need(parsed, `video.url must be a supported ${PLATFORMS.map((p) => p.label).join(' / ')} link (web pages require platform "web" and HTTPS)`);
  if (parsed) {
    need(r.video.platform === parsed.platform, `video.platform must be "${parsed.platform}"`);
    if (parsed.id) need(r.video.id === parsed.id, `video.id must be "${parsed.id}"`);
    else need(r.video.id == null, 'video.id must be null or omitted for web pages and unresolved short links');
  }
  need(str(r.creator?.name), 'creator.name is required');
  if (r.creator?.url != null) need(isWebLink(r.creator.url), 'creator.url must be an http:// or https:// link');
  need(Array.isArray(r.tags) && r.tags.every((t) => str(t) && t === t.toLowerCase()), 'tags must be lowercase strings');

  need(Array.isArray(r.components) && r.components.length > 0, 'components must be a non-empty array');
  if (Array.isArray(r.components)) r.components.forEach((c, ci) => {
    const at = `components[${ci}]`;
    if (c == null) {
      errs.push(`${at} must be an object`);
      return;
    }
    need(str(c.name), `${at}.name is required`);
    need(Array.isArray(c.ingredients), `${at}.ingredients must be an array`);
    need(Array.isArray(c.steps), `${at}.steps must be an array`);
    if (Array.isArray(c.ingredients)) c.ingredients.forEach((ing, ii) => {
      const p = `${at}.ingredients[${ii}]`;
      if (ing == null) {
        errs.push(`${p} must be an object`);
        return;
      }
      need(str(ing.item), `${p}.item is required`);
      need(str(ing.key) && ing.key === ing.key.toLowerCase(), `${p}.key must be a lowercase filter key`);
      need(BASES.includes(ing.basis), `${p}.basis must be one of ${BASES.join(', ')}`);
      if (ing.basis === 'unstated') need(ing.amount == null, `${p}.amount must be null when basis is "unstated"`);
      else need(str(ing.amount), `${p}.amount is required when basis is "${shown(ing.basis)}"`);
    });
    if (Array.isArray(c.steps)) c.steps.forEach((s, si) => {
      const p = `${at}.steps[${si}]`;
      if (s == null) {
        errs.push(`${p} must be an object`);
        return;
      }
      need(str(s.text), `${p}.text is required`);
      if (s.t != null) need(Number.isFinite(s.t) && s.t >= 0, `${p}.t must be seconds >= 0`);
    });
  });

  for (const k of ['notes', 'gaps']) {
    if (r[k] != null) need(Array.isArray(r[k]) && r[k].every(str), `${k} must be an array of strings`);
  }
  if (r.status === 'partial') need(Array.isArray(r.gaps) && r.gaps.length > 0, 'partial recipes must list gaps');
  return errs;
}

/** Unique ingredient filter keys across a recipe, without spaces around them (" pork" is "pork"). A blank key is none. */
export function ingredientKeys(r) {
  const keys = new Set();
  for (const c of r.components ?? []) {
    for (const i of c.ingredients ?? []) {
      const key = String(i.key ?? '').trim();
      if (key) keys.add(key);
    }
  }
  return [...keys];
}
