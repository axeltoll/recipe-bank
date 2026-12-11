import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// The dashboard shows these texts to a person who cooks (agent/RECIPE-AGENT.md, "Notes, gaps and source").
// Only terms that cannot be part of a recipe are listed: tools, file paths, checksums and log labels.
const DIR = resolve(import.meta.dirname, '..', 'recipes');
const LEFTOVERS = [
  /\b(?:tesseract|ffprobe|ffmpeg|yt-dlp|(?:faster-)?whisper(?:-ctranslate2)?|oembed|is_generated)\b/i,
  /\b(?:OCR|ASR)(?:'d)?\b/,
  /\bSHA-?256\b/i,
  /\btoken delta\b/i,
  /\bcontrol-proven\b/i,
  /\btranscript[- ]api\b/i,
  /\bvision\//i,
  /\b[\w-]+\.(?:txt|png|jpe?g|json|vtt)\b/i,
  /\[sic\b/i,
  /\b(?:CONFLICT|DRIFT)\b/,
];
const leftover = (text) => LEFTOVERS.map((re) => text.match(re)?.[0]).find(Boolean) ?? null;

function* texts(r) {
  yield ['summary', r.summary];
  yield ['serves', r.serves];
  for (const [c, comp] of r.components.entries()) {
    yield [`components[${c}].name`, comp.name];
    for (const [i, ing] of comp.ingredients.entries()) {
      yield [`components[${c}].ingredients[${i}].item`, ing.item];
      yield [`components[${c}].ingredients[${i}].note`, ing.note];
    }
    for (const [s, step] of comp.steps.entries()) yield [`components[${c}].steps[${s}].text`, step.text];
  }
  yield ['nutrition.note', r.nutrition?.note];
  for (const k of ['notes', 'gaps']) for (const [i, t] of (r[k] ?? []).entries()) yield [`${k}[${i}]`, t];
  for (const k of ['evidence', 'quantity_basis']) yield [`source.${k}`, r.source?.[k]];
}

test('the texts of a recipe hold no tool names, file names or capture labels', async () => {
  const found = [];
  for (const f of (await readdir(DIR)).filter((n) => n.endsWith('.json')).sort()) {
    const r = JSON.parse(await readFile(join(DIR, f), 'utf8'));
    for (const [where, text] of texts(r)) {
      const hit = leftover(text ?? '');
      if (hit) found.push(`${f} ${where}: "${hit}"`);
    }
  }
  assert.deepEqual(found, []);
});

test('the check knows the speech-to-text tools by every name they have', () => {
  for (const name of ['faster-whisper', 'whisper-ctranslate2', 'Whisper']) assert.ok(leftover(`Transcribed with ${name}.`), name);
});

test('the check lets ordinary recipe sentences through', () => {
  for (const ok of [
    'YouTube captions, the video description and sampled frames.',
    'The voiceover says 15 minutes; the description says 10–15.',
    'Check that the sides are crisp. Sear on HIGH, then rest.',
    "The label on the jar can't be read.",
  ]) assert.equal(leftover(ok), null, ok);
});
