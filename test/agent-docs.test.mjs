// The Recipe Agent documents must agree with the code and with CLAUDE.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseVideoUrl, PLATFORMS } from '../lib/video.mjs';
import { ingredientKeys } from '../lib/recipe.mjs';
import { ROOT } from './helpers/bank.mjs';

const read = (...p) => readFile(join(ROOT, ...p), 'utf8');

test('the agent documents name every platform lib/video.mjs accepts', async () => {
  const docs = {
    'agent/RECIPE-AGENT.md': await read('agent', 'RECIPE-AGENT.md'),
    'agent/skills/recipe-video-analysis/SKILL.md': await read('agent', 'skills', 'recipe-video-analysis', 'SKILL.md'),
  };
  for (const [name, text] of Object.entries(docs)) {
    for (const { id, label } of PLATFORMS) {
      if (id === 'web') continue;
      assert.match(text, new RegExp(`\\b${label}\\b`), `${name} names ${label}`);
    }
  }
  assert.match(docs['agent/RECIPE-AGENT.md'], /web page/i, 'and says what happens to web pages');
});

test('"partial" means the same in CLAUDE.md, RECIPE-AGENT.md and SELF-HOSTING.md', async () => {
  const claude = await read('CLAUDE.md');
  assert.match(claude, /partial = a part of the dish has no step/);
  const agent = await read('agent', 'RECIPE-AGENT.md');
  assert.match(agent, /no step that says how to cook or make it/);
  assert.doesNotMatch(agent, /"partial"` and specific `gaps` for missing or inaccessible material/, 'the old, wider definition is gone');
  const hosting = await read('SELF-HOSTING.md');
  assert.doesNotMatch(hosting, /use `partial` when missing method or evidence/);
  assert.match(hosting, /missing amounts, heat or times stay gaps/);
});

test('the speech-to-text docs give each engine its own model flag', async () => {
  const hosting = await read('SELF-HOSTING.md');
  assert.match(hosting, /--model_directory/);
  assert.match(hosting, /`whisper` \(passed as `--model`\)/);
});

test('the queue fields the helper writes are documented', async () => {
  const queue = await read('agent', 'QUEUE.md');
  for (const field of ['failureReason', 'updatedAt']) assert.match(queue, new RegExp(`\`${field}\``), field);
});

test('the skill file has the frontmatter the Agent Skills format asks for', async () => {
  const skills = join('agent', 'skills');
  for (const folder of await readdir(join(ROOT, skills))) {
    const [, head] = /^---\n([\s\S]*?)\n---\n/.exec(await read(skills, folder, 'SKILL.md')) ?? [];
    assert.ok(head, `${folder}: frontmatter`);
    assert.equal(/^name: (.+)$/m.exec(head)?.[1], folder, 'the name is the folder name');
    const description = /^description: (.+)$/m.exec(head)?.[1] ?? '';
    assert.ok(description.length > 0 && description.length <= 1024, `${folder}: description`);
    assert.doesNotMatch(description, /: /, 'a plain YAML value holds no ": "');
  }
});

test('the documented commands list every ingredient key and find the recipe of a video', { skip: process.platform === 'win32' }, async () => {
  const doc = await read('agent', 'RECIPE-AGENT.md');
  // LC_ALL=C: the glob, grep and sort -u in the documented commands work the same on every machine (test/helpers/clean-env.mjs).
  const sh = (command) => execFileSync('sh', ['-c', command], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
    .trim().split('\n');
  const files = (await readdir(join(ROOT, 'recipes'))).filter((f) => f.endsWith('.json'));
  const recipes = await Promise.all(files.map(async (f) => JSON.parse(await read('recipes', f))));

  const list = /`(grep -oh [^`]+)`/.exec(doc)?.[1];
  assert.ok(list, 'the key command is documented');
  const listed = new Set(sh(list).map((line) => JSON.parse(`{${line}}`).key));
  assert.deepEqual([...listed].sort(), [...new Set(recipes.flatMap(ingredientKeys))].sort());

  const find = /`(grep -l[^`]+)`/.exec(doc)?.[1];
  assert.ok(find, 'the duplicate check is documented');
  // Every id, one that starts with "-" included.
  for (const r of recipes) assert.ok(sh(find.replace('<video id>', r.video.id ?? r.video.url)).includes(`recipes/${r.id}.json`), r.id);
});

test('a new ingredient key is part of the job: the checklist allows the aisle line validate asks for', async () => {
  const doc = await read('agent', 'RECIPE-AGENT.md');
  assert.match(/## Done checklist[\s\S]*/.exec(doc)[0], /`AISLE_KEYS`/);
  assert.match(await read('site', 'recipe-agent.html'), /<li>The change holds the recipe[^\n]*<code>AISLE_KEYS<\/code>/);
});

test('the links the documents call picture posts parse as they say', async () => {
  const skill = await read('agent', 'skills', 'recipe-video-analysis', 'SKILL.md');
  assert.match(skill, /TikTok `\/photo\/` links are refused/);
  assert.equal(parseVideoUrl('https://www.tiktok.com/@cook/photo/7000000000000000001'), null);
  assert.match(await read('docs', 'PLATFORMS.md'), /an Instagram `\/p\/` link, a pin or a post on X may hold only\npictures/);
  assert.equal(parseVideoUrl('https://www.instagram.com/p/ABC123/')?.platform, 'instagram');
  assert.equal(parseVideoUrl('https://x.com/cook/status/1/photo/1')?.platform, 'x');
});

test('what could not be accessed goes in source.evidence, never in gaps, in every document that says where', async () => {
  // gaps are facts about the video (agent/RECIPE-AGENT.md); the reader of a recipe must be able to tell the two apart.
  assert.match(await read('agent', 'RECIPE-AGENT.md'), /record in `source\.evidence` what you could not open/);
  const skill = await read('agent', 'skills', 'recipe-video-analysis', 'SKILL.md');
  assert.doesNotMatch(skill, /record gaps if inaccessible/);
  assert.match(skill, /record in `source\.evidence` what you could not see/);
  const analysis = await read('site', 'how-analysis-works.html');
  assert.doesNotMatch(analysis, /what cannot be seen is recorded as a gap/);
  const denied = /<td>No captions, or access denied<\/td><td>(.*?)<\/td>/.exec(await read('site', 'self-hosting.html'))[1];
  assert.doesNotMatch(denied, /as a gap/);
  assert.match(denied, /<code>source\.evidence<\/code>/);
});
