// The docs pages in site/ against the code they describe. Each test reads what a page says and checks it
// against the module that does the work, so a change on either side that makes the page wrong fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { allowedHosts, writeRefusal } from '../server.mjs';
import { markEntry } from '../scripts/queue.mjs';
import { buildCapturePlan } from '../scripts/capture.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const page = (name) => readFile(join(ROOT, 'site', name), 'utf8');

/** The readable text of an HTML fragment: inline tags dropped, other tags read as a space, the few entities the pages use decoded, spaces collapsed. */
const text = (html) => html.replace(/<\/?(?:a|code|em|strong|span)\b[^>]*>/g, '').replace(/<[^>]*>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

/** The text of the table row whose first cell is `command`. */
function row(html, command) {
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => text(m[1]));
  const found = rows.find((r) => r.startsWith(command));
  assert.ok(found, `a row for ${command}`);
  return found;
}

test('the changelog names the version in package.json as the current one', async () => {
  const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const html = await page('changelog.html');
  const lede = text(/<p class="lede">([\s\S]*?)<\/p>/.exec(html)[1]);
  assert.match(lede, new RegExp(`the version in the repository, ${version.replace(/\./g, '\\.')} in package\\.json`));
  const current = [...html.matchAll(/<section class="release"[^>]*>([\s\S]*?)<\/section>/g)]
    .map((m) => m[1]).filter((s) => /<span class="badge">Current<\/span>/.test(s));
  assert.equal(current.length, 1, 'one release is marked Current');
  assert.equal(text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(current[0])[1]), version);
  assert.match(text(/<nav class="toc"[\s\S]*?<\/nav>/.exec(html)[0]), new RegExp(`${version.replace(/\./g, '\\.')}, the current version`));
});

test('the Recipe Agent page says failed and done need an analyzing entry, as the queue helper does', async () => {
  const html = await page('recipe-agent.html');
  const video = { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' };
  const queued = [{ id: 'a', video, addedAt: '2026-11-01', status: 'queued' }];
  assert.throws(() => markEntry(queued, 'a', 'failed', { reason: 'No captions' }), /Cannot mark queued as failed/);
  assert.throws(() => markEntry(queued, 'a', 'done'), /Only an analyzing entry/);
  for (const command of ['node scripts/queue.mjs mark <id> failed', 'node scripts/queue.mjs mark <id> done']) {
    assert.match(row(html, command), /already marked analyzing/, `${command} states that it needs an analyzing entry`);
  }
});

test('the self-hosting page describes the write gate: a wildcard HOST allows no name, RECIPE_BANK_HOSTS does', async () => {
  const html = await page('self-hosting.html');
  const start = text(/<h2 id="start">[\s\S]*?(?=<h2 id="data">)/.exec(html)[0]);
  // What the code does.
  for (const HOST of ['0.0.0.0', '::']) assert.deepEqual(allowedHosts({ HOST }), [], `HOST=${HOST} allows no name`);
  assert.deepEqual(allowedHosts({ HOST: '192.168.1.20' }), ['192.168.1.20']);
  assert.deepEqual(allowedHosts({ HOST: '0.0.0.0', RECIPE_BANK_HOSTS: 'kitchen.lan' }), ['kitchen.lan']);
  const lan = { host: 'kitchen.lan:4780', 'content-type': 'application/json' };
  assert.equal(writeRefusal(lan, { hosts: allowedHosts({ HOST: '0.0.0.0' }), peer: '192.168.1.30' })?.status, 403);
  assert.equal(writeRefusal(lan, { hosts: allowedHosts({ HOST: '0.0.0.0', RECIPE_BANK_HOSTS: 'kitchen.lan' }), peer: '192.168.1.30' }), null);
  assert.equal(writeRefusal({ host: '127.0.0.1:4780' }, { hosts: [], peer: '192.168.1.30' })?.status, 403);
  // What the page says about it.
  assert.match(start, /RECIPE_BANK_HOSTS/);
  assert.match(start, /HOST=0\.0\.0\.0 or HOST=:: listens on every interface but allows no name by itself/);
  assert.match(start, /answer 403 until their name is in RECIPE_BANK_HOSTS/);
  assert.match(start, /A loopback name only counts for requests from your own machine/);
  assert.match(start, /has no login/);
});

test('the self-hosting page names the folder that is the bank and the tree a build publishes', async () => {
  const html = await page('self-hosting.html');
  const data = text(/<h2 id="data">[\s\S]*?(?=<h2 id="check">)/.exec(html)[0]);
  assert.doesNotMatch(data, /backed up everything/);
  assert.match(data, /RECIPE_BANK_DIR/);
  assert.match(data, /in the folder your bank is in/);
  const build = await readFile(join(ROOT, 'scripts', 'build-static.mjs'), 'utf8');
  assert.match(build, /dataDir = ROOT/, 'the static build defaults to this repository, not RECIPE_BANK_DIR');
  assert.doesNotMatch(build, /process\.env\.RECIPE_BANK_DIR/);
  const statics = text(/<h2 id="static">[\s\S]*?(?=<h2 id="tools">)/.exec(html)[0]);
  assert.match(statics, /always use the recipes and the queue in the repository\. They ignore RECIPE_BANK_DIR/);
});

test('the self-hosting page says which speech-to-text program wins and what model each wants', async () => {
  const plan = buildCapturePlan({
    video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' },
    captureDir: '/captures/youtube-mhNQ8y5ud0A',
    tools: { 'yt-dlp': '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg', 'whisper-ctranslate2': '/bin/whisper-ctranslate2', whisper: '/bin/whisper' },
    modelPath: '/models/stt',
  });
  const step = plan.commands.find((c) => c.id === 'transcribe');
  assert.equal(step.command, '/bin/whisper-ctranslate2');
  assert.ok(step.args.includes('--model_directory'));
  const only = buildCapturePlan({
    video: { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' },
    captureDir: '/captures/youtube-mhNQ8y5ud0A',
    tools: { 'yt-dlp': '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg', whisper: '/bin/whisper' },
    modelPath: '/models/stt.pt',
  }).commands.find((c) => c.id === 'transcribe');
  assert.ok(only.args.includes('--model') && !only.args.includes('--model_directory'));

  const tools = text(/<h2 id="tools">[\s\S]*?(?=<h2 id="captures">)/.exec(await page('self-hosting.html'))[0]);
  assert.match(tools, /When both programs are on your PATH, the helper uses whisper-ctranslate2/);
  assert.match(tools, /CTranslate2 model folder \(passed as --model_directory\)/);
  assert.match(tools, /whisper wants a Whisper model file \(passed as --model\)/);
});

// The hand-written text of a page: generated <!-- gen:… --> blocks are left out (site/data/ owns those).
const handWritten = (html) => text(html.replace(/<!-- gen:([\w:-]+) -->[\s\S]*?<!-- \/gen:\1 -->/g, ' '));
const sentences = (str) => str.split(/(?<=[.!?])\s+/);

test('partial means a part of the dish has no step on every page that says it, as agent/RECIPE-AGENT.md says', async () => {
  // A missing method, or a part of one, would also take in a missing heat or time, which is only a gap.
  const loose = /(part of the method|method that) is missing/i;
  const home = handWritten(await page('index.html'));
  assert.doesNotMatch(home, loose);
  assert.match(home, /If a part of the dish has no step, the recipe is marked partial/);
  assert.match(home, /at least one part of the dish has no step that says how to make it/);
  assert.match(home, /on its own it does not make a recipe partial/);
  assert.doesNotMatch(handWritten(await page('recipe-format-cheatsheet.html')), loose);
  // The rule the pages follow.
  const agent = (await readFile(join(ROOT, 'agent/RECIPE-AGENT.md'), 'utf8')).replace(/\s+/g, ' ');
  assert.match(agent, /Partial: at least one part that the dish needs has no step that says how to cook or make it\./);
  assert.match(agent, /record in `source\.evidence` what you could not open/);
  assert.match(agent, /mark the queue entry `failed` with a reason/);
  assert.match(await readFile(join(ROOT, 'CLAUDE.md'), 'utf8'), /partial = a part of the dish has no step/);

  for (const name of ['recipe-agent.html', 'recipe-format.html', 'how-analysis-works.html']) {
    const words = handWritten(await page(name));
    assert.doesNotMatch(words, loose, `${name}: a missing detail of the method is a gap`);
    assert.doesNotMatch(words, /missing or unreachable material is partial/, `${name}: unreachable material alone is not partial`);
    assert.doesNotMatch(words, /or the material that would show it/, `${name}: unreachable material alone is not partial`);
    assert.doesNotMatch(words, /creator withheld|creator kept back/, `${name}: the reason a step is missing does not matter`);
    assert.match(words, /partial[^.]*no step|no step[^.]*partial/, `${name}: partial is the missing-step rule`);
    assert.match(words, /gaps?, not partial/, `${name}: missing amounts, heat and times are gaps`);
    assert.match(words, /source\.evidence/, `${name}: the limit goes to source.evidence`);
  }
  for (const name of ['recipe-agent.html', 'recipe-format.html']) {
    assert.match(handWritten(await page(name)), /queue entry is marked failed with a reason|mark the queue entry failed with a reason/, `${name}: nothing reachable means a failed queue entry`);
  }
  // The example of a partial recipe's gap is a missing part, not a missing heat.
  const partial = text(/<h2 id="partial">[\s\S]*?<\/p>/.exec(await page('recipe-format.html'))[0]);
  assert.match(partial, /there is no step for the sauce/);
  assert.doesNotMatch(partial, /oven temperature/);
  // how-analysis-works.html: the table row for unreachable material says source.evidence.
  const html = await page('how-analysis-works.html');
  assert.match(row(html, 'Material that could not be reached'), /The limit is recorded in source\.evidence\./);
  assert.match(row(html, 'A part of the dish with no step at all'), /partial/);
  assert.match(row(html, 'A detail of the method'), /gaps, not partial/);
  assert.doesNotMatch(row(html, 'Material that could not be reached'), /not partial/);
  assert.match(handWritten(await page('recipe-format.html')), /ready-made, bought or shown already cooked are no missing part/);
  assert.match(row(html, 'Everything useful'), /marked failed with a reason/);
});

test('the pipeline diagram removes one queue entry, as the queue helper does, and never clears the queue', async () => {
  const name = 'air-fried-chicken-nuggets';
  const recipe = JSON.parse(await readFile(join(ROOT, 'recipes', `${name}.json`), 'utf8'));
  const other = { platform: 'youtube', id: 'mhNQ8y5ud0A', url: 'https://youtu.be/mhNQ8y5ud0A' };
  const queue = [
    { id: 'a', video: recipe.video, addedAt: '2026-11-01', status: 'analyzing' },
    { id: 'b', video: other, addedAt: '2026-11-01', status: 'queued' },
  ];
  assert.deepEqual(markEntry(queue, 'a', 'done', { recipes: [{ fileId: name, recipe }] }).map((q) => q.id), ['b']);
  const html = await page('how-analysis-works.html');
  assert.doesNotMatch(text(html), /clear the queue/i);
  assert.match(/<text class="d-sub"[^>]*y="579">([^<]*)<\/text>/.exec(html)[1], /^Validate, then remove its queue entry$/);
});

test('play from here is promised for YouTube only, as the recipe page renders it', async () => {
  const recipe = await readFile(join(ROOT, 'public/ui/recipe.js'), 'utf8');
  assert.match(recipe, /const seekable = r\.video\.platform === 'youtube';/);
  assert.match(recipe, /: `<span class="ts ts-static">at \$\{mmss\(s\.t\)\} in the video<\/span>`/);
  let seen = 0;
  for (const name of ['getting-started.html', 'recipe-format.html', 'recipe-agent.html', 'how-analysis-works.html', 'contributing.html', 'recipe-format-cheatsheet.html', 'self-hosting.html']) {
    for (const sentence of sentences(handWritten(await page(name)))) {
      if (!/play from here/i.test(sentence)) continue;
      seen++;
      assert.match(sentence, /YouTube/, `${name}: "${sentence}" says the button is for YouTube`);
    }
  }
  assert.ok(seen >= 2, 'getting-started and recipe-format describe the button');
  assert.match(await readFile(join(ROOT, 'CLAUDE.md'), 'utf8'), /On a YouTube recipe the dashboard turns it into a "play from here" button; other platforms show the time as text\./);
  for (const name of ['getting-started.html', 'recipe-format.html']) {
    assert.match(handWritten(await page(name)), /Other platforms show the time as text/, `${name}: says what other platforms show`);
  }
});

test('the contributing page sends a new platform to the PLATFORMS table in lib/video.mjs', async () => {
  const recipe = await readFile(join(ROOT, 'lib/recipe.mjs'), 'utf8');
  assert.match(recipe, /video\.url must be a supported \$\{PLATFORMS\.map\(\(p\) => p\.label\)\.join\(' \/ '\)\} link/);
  const core = await readFile(join(ROOT, 'public/ui/core.js'), 'utf8');
  assert.match(core, /export const PLATFORM = Object\.fromEntries\(PLATFORMS\.map/);
  const words = handWritten(await page('contributing.html'));
  assert.doesNotMatch(words, /Update the message in lib\/recipe\.mjs/);
  assert.match(words, /Add the platform's row to the PLATFORMS table in lib\/video\.mjs\. The validator's message that names the supported platforms, and the dashboard's platform labels, are built from that table\./);
  assert.match(words, /site\/js\/showcase-core\.js, which keeps its own list/);
});
