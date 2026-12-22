import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm, utimes, lutimes, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import {
  buildCapturePlan, captureMain, captureKey, formatCommand, hasCaptionText, runCapturePlan,
  captionLanguages, isOriginalCaption, uploadedCaptionLanguages, MAX_UPLOADED_LANGS, CAPTION_LANGS, STEP_TIMEOUTS, SOURCES,
} from '../scripts/capture.mjs';
import { runCommand, findExecutable } from '../scripts/local-tools.mjs';
import { parseVideoUrl, PLATFORMS } from '../lib/video.mjs';

// The capture refuses a folder inside any Git repository; a stray one above the temporary folder (a .git in /tmp, a
// home folder that is one) must not refuse these tests' captures. GIT_CEILING_DIRECTORIES stops the walk there, as in Git.
const CEILING = { GIT_CEILING_DIRECTORIES: realpathSync(tmpdir()) };

const video = parseVideoUrl('https://www.youtube.com/shorts/mhNQ8y5ud0A');
const tools = Object.fromEntries(['yt-dlp', 'ffmpeg', 'whisper-ctranslate2', 'whisper', 'tesseract'].map((name) => [name, name]));
const planFor = (overrides = {}) => buildCapturePlan({ video, captureDir: '/captures/example', tools, modelPath: '/models/local', ...overrides });
const after = (args, flag) => args[args.indexOf(flag) + 1];

test('plans metadata and original-language captions before conditional audio, transcription, video, frames and OCR', () => {
  const plan = planFor();
  assert.deepEqual(plan.commands.map((c) => c.id), ['metadata', 'captions', 'audio', 'transcribe', 'video', 'frames', 'ocr']);
  const [metadata, captions, audio, stt, download, frames, ocr] = plan.commands;
  for (const flag of ['--write-info-json', '--write-description', '--skip-download']) assert.ok(metadata.args.includes(flag), flag);
  for (const flag of ['--write-subs', '--write-auto-subs', '--skip-download']) assert.ok(captions.args.includes(flag), flag);
  assert.equal(after(captions.args, '--sub-langs'), CAPTION_LANGS, 'chosen once the language is known');
  for (const command of [metadata, captions, audio, download]) {
    assert.ok(command.args.includes('--ignore-config'));
    // The newest download is picked by modification time, so yt-dlp must not back-date it from Last-Modified.
    assert.ok(command.args.includes('--no-mtime'), command.id);
    assert.deepEqual(command.args.slice(-2), ['--', video.url]);
    // The folder goes through -P; the -o template is a bare file name, so a "%" in the folder is never a field.
    assert.equal(after(command.args, '-P'), '/captures/example');
    assert.ok(!after(command.args, '-o').includes('/captures/example'), command.id);
    assert.doesNotMatch(after(command.args, '-o'), /[/\\]/, command.id);
  }
  assert.equal(audio.when, 'no-captions');
  assert.equal(stt.when, 'no-captions');
  assert.equal(after(download.args, '-f'), 'bv*[height<=1080]+ba/b', 'real pixels for OCR, not the 360p pre-merged file');
  assert.ok(frames.args.includes('fps=1/10,scale=1280:-2'));
  assert.ok(frames.args.includes('60'));
  // A "%" in the capture folder must not reach ffmpeg's output pattern: the runner's cwd is the folder.
  const odd = planFor({ captureDir: '/captures/100%-real' }).commands.find((c) => c.id === 'frames');
  assert.equal(odd.args.at(-1), 'frame-%03d.jpg');
  assert.ok(!odd.args.some((a) => a.includes('100%')), 'the folder is never in an ffmpeg argument');
  assert.equal(ocr.when, 'each-frame');
  assert.match(formatCommand(metadata), /"yt-dlp"/);
});

test('each speech-to-text engine gets the model flag it understands', () => {
  const ct2 = planFor().commands.find((c) => c.id === 'transcribe');
  assert.equal(ct2.command, 'whisper-ctranslate2');
  assert.equal(after(ct2.args, '--model_directory'), '/models/local', 'a CTranslate2 model folder');
  assert.equal(after(ct2.args, '--local_files_only'), 'True');
  assert.ok(!ct2.args.includes('--model'), 'whisper-ctranslate2 --model only takes model names');

  const whisper = planFor({ tools: { ...tools, 'whisper-ctranslate2': null } }).commands.find((c) => c.id === 'transcribe');
  assert.equal(whisper.command, 'whisper');
  assert.equal(after(whisper.args, '--model'), '/models/local', 'a model name or checkpoint file');
  assert.ok(!whisper.args.includes('--model_directory'));
  assert.ok(!whisper.args.includes('--local_files_only'));
  for (const c of [ct2, whisper]) {
    assert.equal(c.args[0], path.join('/captures/example', 'audio.wav'));
    assert.equal(after(c.args, '--output_format'), 'json');
  }
});

test('no plan ever asks for every subtitle track', () => {
  const plans = [planFor(), planFor({ transcribe: true }), planFor({ tools: { ...tools, ffmpeg: null } })];
  for (const plan of plans) {
    for (const c of plan.commands) for (const a of c.args) assert.doesNotMatch(a, /(?:^|,)all(?:,|$)/, `${c.id}: ${a}`);
  }
  for (const language of [null, undefined, '', 'en', 'en-US', 'de', 'pt-BR', 'zh-Hans', 'x'.repeat(40), 'en,all', '.*']) {
    const langs = captionLanguages(language);
    assert.doesNotMatch(langs, /(?:^|,)all(?:,|$)/, String(language));
    assert.ok(!langs.split(',').includes('.*'), String(language));
  }
  assert.equal(captionLanguages('en'), 'en,en-.*');
  assert.equal(captionLanguages('en-US'), 'en,en-.*');
  assert.equal(captionLanguages('PT-br'), 'pt,pt-.*');
  assert.equal(captionLanguages(null), '.*-orig', 'unknown language: the original automatic track only');
  assert.equal(captionLanguages('en,all'), '.*-orig', 'a malformed language is not pasted into the list');
});

test('only captions in the original language count', () => {
  assert.equal(isOriginalCaption('source.en.vtt', 'en'), true);
  assert.equal(isOriginalCaption('source.en-GB.srt', 'en'), true);
  assert.equal(isOriginalCaption('source.en-orig.vtt', 'en-US'), true);
  assert.equal(isOriginalCaption('source.de.vtt', 'en'), false, 'an automatic translation');
  assert.equal(isOriginalCaption('source.en.vtt', 'de'), false);
  assert.equal(isOriginalCaption('source.eng.vtt', 'en'), false);
  assert.equal(isOriginalCaption('source.de-orig.vtt', null), true);
  assert.equal(isOriginalCaption('source.en.vtt', null), false);
  assert.equal(isOriginalCaption('source.info.json', 'en'), false);
  assert.equal(isOriginalCaption('audio.en.vtt', 'en'), false);
});

test('every step has a timeout', () => {
  for (const c of planFor().commands) {
    assert.ok(c.timeout > 0, c.id);
    assert.equal(c.timeout, STEP_TIMEOUTS[c.id]);
  }
  const custom = planFor({ timeouts: { ...STEP_TIMEOUTS, video: 1234 } });
  assert.equal(custom.commands.find((c) => c.id === 'video').timeout, 1234);
});

test('plans adapt to each missing optional tool, with no downloads for missing yt-dlp', () => {
  for (const tool of Object.keys(tools)) {
    const available = { ...tools, [tool]: null };
    if (tool === 'whisper-ctranslate2') {
      assert.equal(planFor({ tools: available }).commands.find((c) => c.id === 'transcribe').command, 'whisper');
    }
    const plan = planFor({ tools: available });
    assert.ok(plan.commands.every((c) => c.command));
    if (tool === 'yt-dlp') assert.equal(plan.commands.length, 0);
    if (tool === 'ffmpeg') assert.deepEqual(plan.commands.map((c) => c.id), ['metadata', 'captions']);
    if (tool === 'tesseract') assert.ok(!plan.commands.some((c) => c.id === 'ocr'));
  }
  for (const overrides of [{ modelPath: null }, { tools: { ...tools, whisper: null, 'whisper-ctranslate2': null } }]) {
    const plan = planFor(overrides);
    assert.ok(!plan.commands.some((c) => ['audio', 'transcribe'].includes(c.id)));
    assert.ok(plan.warnings.some((w) => w.includes('Local transcription')));
  }
  assert.deepEqual(planFor({ tools: {} }).commands, []);
  assert.equal(planFor({ transcribe: true }).commands.find((c) => c.id === 'audio').when, 'always');
});

test('every platform lib/video.mjs accepts, and short links, produce portable, distinct capture names', () => {
  const urls = ['https://youtu.be/mhNQ8y5ud0A', 'https://www.tiktok.com/@cook/video/123456',
    'https://www.instagram.com/reel/ABC_def/', 'https://www.facebook.com/watch/?v=12345',
    'https://www.pinterest.com/pin/12345/', 'https://x.com/kitchen/status/12345',
    'https://vm.tiktok.com/abc/', 'https://fb.watch/AbC123/', 'https://pin.it/AbC123'];
  const keys = new Set();
  for (const url of urls) {
    const parsed = parseVideoUrl(url);
    assert.ok(parsed, url);
    assert.match(captureKey(parsed), /^[a-z]+-[a-zA-Z0-9_-]+$/);
    keys.add(captureKey(parsed));
    assert.equal(planFor({ video: parsed }).commands[0].args.at(-1), parsed.url);
  }
  assert.equal(keys.size, urls.length);
  const covered = new Set(urls.map((u) => parseVideoUrl(u).platform));
  for (const { id } of PLATFORMS) if (id !== 'web') assert.ok(covered.has(id), `${id} is covered`);
  assert.notEqual(captureKey(parseVideoUrl('https://vm.tiktok.com/abc/')), captureKey(parseVideoUrl('https://vm.tiktok.com/def/')));
  assert.equal(SOURCES, 'YouTube, TikTok, Instagram, Facebook, Pinterest or X');
});

test('empty subtitles do not suppress transcription', () => {
  assert.equal(hasCaptionText('WEBVTT\nKind: captions\nLanguage: en\n\n1\n00:00:01.000 --> 00:00:02.000\n'), false);
  assert.equal(hasCaptionText('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd <b>two</b> eggs.'), true);
  assert.equal(hasCaptionText('1\n00:00:01,000 --> 00:00:02,000\n盐'), true);
  // A byte order mark before the header is not caption text (#32).
  assert.equal(hasCaptionText('\uFEFFWEBVTT\n'), false);
  assert.equal(hasCaptionText('\uFEFFWEBVTT\r\n\r\n'), false);
});

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'recipe-capture-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('runner reads captured subtitles and skips fallback but resolves video and OCR inputs', async (t) => {
  const dir = await fixture(t);
  const captureDir = path.join(dir, 'capture');
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, options });
    return { status: 0, stdout: '', stderr: '' };
  };
  await mkdir(captureDir);
  await writeFile(path.join(captureDir, 'source.info.json'), JSON.stringify({ language: 'en' }));
  await writeFile(path.join(captureDir, 'source.en.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd two eggs.');
  await writeFile(path.join(captureDir, 'video.mp4'), 'fake video');
  await writeFile(path.join(captureDir, 'frame-001.jpg'), 'fake frame');
  const report = await runCapturePlan(planFor({ captureDir }), { run, repoRoots: [path.join(dir, 'repository')] });
  assert.deepEqual(calls.map((c) => c.command), ['yt-dlp', 'yt-dlp', 'yt-dlp', 'ffmpeg', 'tesseract']);
  assert.equal(report.language, 'en');
  assert.equal(after(calls[1].args, '--sub-langs'), 'en,en-.*');
  assert.equal(report.results.filter((r) => r.status === 'skipped').length, 2);
  assert.ok(calls[3].args.includes(path.join(captureDir, 'video.mp4')));
  assert.equal(calls[4].args[0], path.join(captureDir, 'frame-001.jpg'));
  for (const c of calls) {
    assert.equal(c.options.cwd, captureDir);
    assert.ok(c.options.timeout > 0, 'every run has a timeout');
  }
  assert.ok((await readdir(captureDir)).includes('capture-report.json'));
});

test('frame extraction finds an MPEG-TS download, not the step log or a part file (#32)', async (t) => {
  const dir = await fixture(t);
  const captureDir = path.join(dir, 'capture');
  await mkdir(captureDir);
  for (const name of ['video.log', 'video.mp4.part', 'video.f137.mp4', 'video.ts']) await writeFile(path.join(captureDir, name), 'fake');
  const calls = [];
  const report = await runCapturePlan(planFor({ captureDir, tools: { ...tools, tesseract: null } }), {
    run(command, args) { calls.push({ command, args }); return { status: 0 }; },
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(report.results.find((r) => r.id === 'frames').status, 'ok');
  const frames = calls.find((c) => c.command === 'ffmpeg');
  assert.equal(after(frames.args, '-i'), path.join(captureDir, 'video.ts'));
});

test('frame extraction takes the newest download when a re-run left an older container behind', async (t) => {
  const dir = await fixture(t);
  const outside = path.join(dir, 'outside.mkv');
  await writeFile(outside, 'not a capture');
  // Both ways round, so the stale file is the one listed first in one of the two runs whatever readdir's order.
  for (const [older, newer] of [['video.mp4', 'video.webm'], ['video.webm', 'video.mp4']]) {
    const captureDir = path.join(dir, `capture-${path.extname(newer).slice(1)}`);
    await mkdir(captureDir);
    await writeFile(path.join(captureDir, older), 'stale');
    await writeFile(path.join(captureDir, newer), 'fresh');
    await utimes(path.join(captureDir, older), new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    await utimes(path.join(captureDir, newer), new Date('2026-06-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'));
    // A link out of the capture folder is never handed to ffmpeg, however new it looks.
    await symlink(outside, path.join(captureDir, 'video.mkv'));
    await lutimes(path.join(captureDir, 'video.mkv'), new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
    const calls = [];
    const report = await runCapturePlan(planFor({ captureDir, tools: { ...tools, tesseract: null } }), {
      run(command, args) { calls.push({ command, args }); return { status: 0 }; },
      repoRoots: [path.join(dir, 'repository')],
    });
    assert.equal(report.results.find((r) => r.id === 'frames').status, 'ok');
    assert.equal(after(calls.find((c) => c.command === 'ffmpeg').args, '-i'), path.join(captureDir, newer));
  }
});

test('frame extraction picks by name when two downloads share a modification time', async (t) => {
  const dir = await fixture(t);
  const captureDir = path.join(dir, 'capture');
  await mkdir(captureDir);
  const when = new Date('2026-06-01T00:00:00Z');
  for (const name of ['video.webm', 'video.mp4', 'video.mkv']) {
    await writeFile(path.join(captureDir, name), 'fake');
    await utimes(path.join(captureDir, name), when, when);
  }
  const calls = [];
  await runCapturePlan(planFor({ captureDir, tools: { ...tools, tesseract: null } }), {
    run(command, args) { calls.push({ command, args }); return { status: 0 }; },
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(after(calls.find((c) => c.command === 'ffmpeg').args, '-i'), path.join(captureDir, 'video.mkv'));
});

// Shaped like a real yt-dlp (2026.08) info JSON of a YouTube video with uploaded captions and no `language`
// key: each uploaded language lists one entry per format, and `automatic_captions` holds machine
// translations. Only the fields the capture reads are kept; ids and URLs are placeholders.
const timedtext = (lang, name) => ['json3', 'srv1', 'srv2', 'srv3', 'ttml', 'srt', 'vtt'].map((ext) => ({
  ext, url: `https://www.youtube.com/api/timedtext?v=testvideo01&lang=${lang}&fmt=${ext}`, name, impersonate: true,
}));
const infoWithoutLanguage = (subtitles) => ({
  id: 'testvideo01', extractor_key: 'Youtube', subtitles,
  automatic_captions: Object.fromEntries(['ab', 'aa', 'af', 'de', 'en-US', 'en-en-US'].map((l) => [l, timedtext(l, l)])),
});

test('without a language, the uploaded captions are asked for and count as usable (#21)', async (t) => {
  assert.deepEqual(uploadedCaptionLanguages(infoWithoutLanguage({ 'en-US': timedtext('en-US', 'English (United States)') })), ['en-US']);
  assert.deepEqual(uploadedCaptionLanguages({ subtitles: { en: [], 'en,all': [{}], 'live chat': [{}] } }), [], 'empty or not a language code');
  assert.deepEqual(uploadedCaptionLanguages({ subtitles: null }), []);
  assert.equal(captionLanguages(null, ['en']), 'en,.*-orig');
  assert.equal(captionLanguages(null, ['all']), 'al[l],.*-orig', 'never the yt-dlp keyword');
  assert.equal(captionLanguages('de', ['en']), 'de,de-.*', 'a known language wins');
  assert.equal(isOriginalCaption('source.en-US.vtt', null, ['en-US']), true);
  assert.equal(isOriginalCaption('source.de.vtt', null, ['en-US']), false, 'an automatic translation');

  for (const [lang, name] of [['en', 'English'], ['en-US', 'English (United States)']]) {
    const dir = await fixture(t);
    const captureDir = path.join(dir, 'capture');
    await mkdir(captureDir);
    await writeFile(path.join(captureDir, 'source.info.json'), JSON.stringify(infoWithoutLanguage({ [lang]: timedtext(lang, name) })));
    await writeFile(path.join(captureDir, `source.${lang}.vtt`), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd two eggs.');
    const calls = [];
    const report = await runCapturePlan(planFor({ captureDir }), {
      run(command, args) { calls.push({ command, args }); return { status: 0 }; },
      repoRoots: [path.join(dir, 'repository')],
    });
    assert.equal(after(calls[1].args, '--sub-langs'), `${lang},.*-orig`);
    assert.equal(report.results.find((r) => r.id === 'audio').status, 'skipped', `source.${lang}.vtt is usable`);
  }
});

// A live replay lists its chat under `subtitles` too, keyed "live_chat" (one JSON entry, not a caption format).
const liveChat = [{ ext: 'json', url: 'https://www.youtube.com/watch?v=testvideo01', video_id: 'testvideo01', protocol: 'youtube_live_chat_replay' }];

test('without a language, every uploaded caption language (eight at most) is asked for, and only those (#21)', async (t) => {
  const several = { live_chat: liveChat, en: timedtext('en', 'English'), de: timedtext('de', 'German'), 'pt-BR': timedtext('pt-BR', 'Portuguese (Brazil)') };
  assert.deepEqual(uploadedCaptionLanguages(infoWithoutLanguage(several)), ['en', 'de', 'pt-BR'], 'live_chat is not a language');
  assert.deepEqual(uploadedCaptionLanguages(infoWithoutLanguage({})), [], 'no uploaded captions');
  assert.deepEqual(uploadedCaptionLanguages(infoWithoutLanguage({ live_chat: liveChat })), [], 'only the live chat');
  const ten = ['en', 'de', 'fr', 'es', 'it', 'sv', 'da', 'nl', 'pl', 'fi'];
  assert.equal(MAX_UPLOADED_LANGS, 8);
  assert.deepEqual(
    uploadedCaptionLanguages(infoWithoutLanguage({ live_chat: liveChat, ...Object.fromEntries(ten.map((code) => [code, timedtext(code, code)])) })),
    ten.slice(0, 8), 'the first eight languages; live_chat does not take a place',
  );
  assert.deepEqual(uploadedCaptionLanguages({ automatic_captions: { en: timedtext('en', 'English') } }), [], 'no subtitles key');

  for (const [info, langs, usable] of [
    [infoWithoutLanguage(several), 'en,de,pt-BR,.*-orig', 'source.de.vtt'],
    [infoWithoutLanguage({}), '.*-orig', 'source.en-orig.vtt'],
    [infoWithoutLanguage({ live_chat: liveChat }), '.*-orig', 'source.en-orig.vtt'],
    [{ ...infoWithoutLanguage(several), language: 'de' }, 'de,de-.*', 'source.de.vtt'],
  ]) {
    const dir = await fixture(t);
    const captureDir = path.join(dir, 'capture');
    await mkdir(captureDir);
    await writeFile(path.join(captureDir, 'source.info.json'), JSON.stringify(info));
    await writeFile(path.join(captureDir, usable), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd two eggs.');
    const calls = [];
    const report = await runCapturePlan(planFor({ captureDir }), {
      run(command, args) { calls.push({ command, args }); return { status: 0 }; },
      repoRoots: [path.join(dir, 'repository')],
    });
    assert.equal(after(calls[1].args, '--sub-langs'), langs, langs);
    assert.equal(report.results.find((r) => r.id === 'audio').status, 'skipped', `${usable} is usable`);
  }

  // An automatic translation of a video with uploaded captions is still no source.
  const dir = await fixture(t);
  const captureDir = path.join(dir, 'capture');
  await mkdir(captureDir);
  await writeFile(path.join(captureDir, 'source.info.json'), JSON.stringify(infoWithoutLanguage(several)));
  await writeFile(path.join(captureDir, 'source.af.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd two eggs.');
  const report = await runCapturePlan(planFor({ captureDir }), {
    run() { return { status: 0 }; },
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(report.results.find((r) => r.id === 'audio').status, 'ok', 'source.af.vtt is a translation');
});

test('a machine translation does not stand in for the original captions', async (t) => {
  const dir = await fixture(t);
  const captureDir = path.join(dir, 'capture');
  await mkdir(captureDir);
  await writeFile(path.join(captureDir, 'source.info.json'), JSON.stringify({ language: 'de' }));
  await writeFile(path.join(captureDir, 'source.en.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAdd two eggs.');
  const calls = [];
  const report = await runCapturePlan(planFor({ captureDir, tools: { ...tools, ffmpeg: 'ffmpeg', tesseract: null } }), {
    run(command, args) { calls.push({ command, args }); return { status: 0 }; },
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(after(calls[1].args, '--sub-langs'), 'de,de-.*');
  assert.equal(report.results.find((r) => r.id === 'audio').status, 'ok');
  assert.equal(report.results.find((r) => r.id === 'transcribe').status, 'ok');
});

test('runner uses local transcription on missing captions and records tool failures', async (t) => {
  const dir = await fixture(t);
  const calls = [];
  const report = await runCapturePlan(planFor({ captureDir: path.join(dir, 'capture') }), {
    run(command, args) {
      calls.push({ command, args });
      return { status: command === 'whisper-ctranslate2' ? 1 : 0, stdout: '', stderr: 'tool log' };
    }, repoRoots: [path.join(dir, 'repository')],
  });
  assert.ok(calls.some((c) => c.command === 'whisper-ctranslate2'));
  assert.equal(after(calls[1].args, '--sub-langs'), '.*-orig', 'no info JSON: the original automatic track only');
  assert.equal(report.results.find((r) => r.id === 'transcribe').status, 'failed');
  assert.equal(report.results.find((r) => r.id === 'frames').status, 'skipped');
  assert.equal(report.results.find((r) => r.id === 'ocr').status, 'skipped');
});

test('audio failure skips transcription, but still attempts visual evidence', async (t) => {
  const dir = await fixture(t);
  const report = await runCapturePlan(planFor({ captureDir: path.join(dir, 'capture') }), {
    run(command, args) { return { status: args.includes('--audio-format') ? 1 : 0 }; },
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(report.results.find((r) => r.id === 'transcribe').status, 'skipped');
  assert.equal(report.results.find((r) => r.id === 'video').status, 'ok');
});

// A killed process stays in the process table until its parent reaps it, and kill(pid, 0) still succeeds on it. An
// orphaned helper is reaped by PID 1, which in some containers never does. On Linux, /proc says a zombie (Z) or dead
// (X) process is gone; elsewhere kill(pid, 0) is the check.
async function isRunning(pid) {
  if (process.platform === 'linux') {
    let stat;
    try {
      stat = await readFile(`/proc/${pid}/stat`, 'utf8');
    } catch {
      return false;
    }
    // "pid (command) state …": the command may itself hold ")", so the state follows the last one.
    return !/^[ZX]/.test(stat.slice(stat.lastIndexOf(')') + 1).trim());
  }
  try { process.kill(pid, 0); return true; } catch { return false; }
}

test('the liveness check counts a zombie as gone', { skip: process.platform !== 'linux' && '/proc is Linux only' }, async (t) => {
  // The shell starts a short `sleep` in the background, prints its pid and becomes `sleep 30`, which never reaps it:
  // once the short one exits it stays a zombie, still answering kill(pid, 0). (A bare `true` could exit and be reaped
  // by the shell before the exec.)
  const { spawn } = await import('node:child_process');
  const parent = spawn('sh', ['-c', 'sleep 0.1 & echo $!; exec sleep 30'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => parent.kill('SIGKILL'));
  const pid = Number(await new Promise((resolve) => parent.stdout.once('data', (d) => resolve(String(d).trim()))));
  assert.ok(pid > 0);
  const state = async () => { const s = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => ''); return s.slice(s.lastIndexOf(')') + 1).trim()[0]; };
  for (let i = 0; i < 100 && await state() !== 'Z'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await state(), 'Z', 'the background process is a zombie');
  assert.doesNotThrow(() => process.kill(pid, 0), 'kill(pid, 0) alone would call it running');
  assert.equal(await isRunning(pid), false);
  assert.equal(await isRunning(process.pid), true, 'this process is running');
});

test('a timeout stops the tool and the helpers it started, and still resolves (#32)', { skip: process.platform === 'win32' && 'POSIX process groups' }, async (t) => {
  // The tool starts a sleeper that shares its output pipe, prints the sleeper's pid, then stalls.
  const script = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit' });
    process.stdout.write(String(c.pid) + '\\n'); setTimeout(() => {}, 30000);`;
  // A busy machine can need more than a second to start the tool and its helper: then repeat with more time.
  let result;
  for (const timeout of [1000, 4000, 16_000]) {
    const started = Date.now();
    result = await runCommand(process.execPath, ['-e', script], { timeout });
    assert.ok(Date.now() - started < timeout + 9000, 'it did not wait for the helper');
    if (Number(result.stdout.trim()) > 0) break;
  }
  assert.match(result.error?.message ?? '', /Timed out/);
  const pid = Number(result.stdout.trim());
  assert.ok(pid > 0, `the helper's pid was printed (${JSON.stringify(result.stdout)})`);
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } });
  for (let i = 0; i < 50 && await isRunning(pid); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await isRunning(pid), false, 'the helper process is still running');
});

// The tool has a process group of its own, so the terminal's signals do not reach it: Ctrl-C, `kill`, a closed window.
test('a capture that is stopped takes the running tool with it', { skip: process.platform === 'win32' && 'POSIX signals' }, async (t) => {
  const { spawn } = await import('node:child_process');
  const dir = await mkdtemp(path.join(tmpdir(), 'recipe-capture-signal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const pidFile = path.join(dir, signal);
    const tool = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, process.pid + '\\n'); setTimeout(() => {}, 30000);`;
    const script = `import { runCommand } from ${JSON.stringify(new URL('../scripts/local-tools.mjs', import.meta.url).href)};
      await runCommand(process.execPath, ['-e', ${JSON.stringify(tool)}]);`;
    const run = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' });
    const ended = new Promise((resolve) => run.once('exit', (code, by) => resolve(by ?? code)));
    let pid = 0;
    t.after(() => { run.kill('SIGKILL'); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } });
    for (let i = 0; i < 1500 && !pid; i++) {
      await new Promise((r) => setTimeout(r, 20));
      pid = Number((await readFile(pidFile, 'utf8').catch(() => '')).match(/^(\d+)\n/)?.[1] ?? 0);
    }
    assert.ok(pid > 0, 'the tool runs');
    run.kill(signal);
    assert.equal(await ended, signal, 'the capture itself ends by the signal');
    for (let i = 0; i < 100 && await isRunning(pid); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(await isRunning(pid), false, `${signal}: the tool is still running`);
  }
});

test('a timeout still resolves when the tool has exited but a detached helper holds its output open', { skip: process.platform === 'win32' && 'POSIX process groups', timeout: 20_000 }, async (t) => {
  // The tool starts a helper in a group of its own (out of reach of the stop), writes the helper's pid to a file and
  // exits at once. The helper keeps the tool's stdout open for 30 s.
  // The timeout must fire after the tool has exited. A busy machine can take longer than 250 ms to start the tool
  // and its helper; then the timer stops the tool first (status null), so the run is repeated with more time.
  const dir = await mkdtemp(path.join(tmpdir(), 'run-command-'));
  const helpers = [];
  t.after(async () => {
    for (const pid of helpers) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
    await rm(dir, { recursive: true, force: true });
  });
  const script = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'],
      { stdio: ['ignore', 'inherit', 'ignore'], detached: true });
    c.unref(); require('node:fs').writeFileSync(process.argv[1], String(c.pid));`;
  let result;
  for (const [i, timeout] of [250, 1000, 4000].entries()) {
    const pidFile = path.join(dir, `helper-${i}.pid`);
    const started = Date.now();
    result = await runCommand(process.execPath, ['-e', script, pidFile], { timeout });
    const pid = Number(await readFile(pidFile, 'utf8').catch(() => ''));
    if (pid > 0) helpers.push(pid);
    assert.ok(Date.now() - started < timeout + 5_000, `it waited ${Date.now() - started} ms for the helper`);
    assert.match(result.error?.message ?? '', /Timed out/);
    if (result.status === 0 && pid > 0) break;
  }
  assert.equal(result.status, 0, 'the tool itself exited cleanly');
});

test('a timeout after the output limit stopped the tool keeps the first error and kills the tree once', { skip: process.platform === 'win32' && 'POSIX process groups', timeout: 20_000 }, async (t) => {
  // The output limit's kill is held back, so the tool is still running when the timeout fires.
  const realKill = process.kill;
  const groupKills = [];
  let firstKillAt = null;
  process.kill = (pid, signal) => {
    if (pid < 0) { groupKills.push(pid); firstKillAt ??= Date.now(); return true; }
    return realKill.call(process, pid, signal);
  };
  t.after(() => {
    process.kill = realKill;
    // Also when an assertion fails early: never leave the 30 s sleeper running.
    for (const pid of groupKills) try { realKill.call(process, pid, 'SIGKILL'); } catch { /* already gone */ }
  });
  const timeout = 1000;
  const started = Date.now();
  const pending = runCommand(process.execPath, ['-e', 'process.stdout.write("x".repeat(4096)); setTimeout(() => {}, 30000)'], { maxBuffer: 100, timeout });
  while (!groupKills.length && Date.now() - started < 10_000) await new Promise((r) => setTimeout(r, 10));
  // Timed at the kill itself, not after the 10 ms poll, so a late wake-up under load does not skip the test.
  const limitFirst = firstKillAt != null && firstKillAt - started < timeout;
  await new Promise((r) => setTimeout(r, Math.max(0, started + timeout + 300 - Date.now())));
  process.kill = realKill;
  const kills = groupKills.length;
  if (groupKills.length) try { realKill.call(process, groupKills[0], 'SIGKILL'); } catch { /* already gone */ }
  groupKills.length = 0; // killed here: t.after must not signal a process group that is already reaped
  const result = await pending;
  if (!limitFirst) return t.skip('the tool took longer than the timeout to start');
  assert.equal(kills, 1, 'the process tree is killed once');
  assert.match(result.error?.message ?? '', /output exceeded/);
});

test('a stalled tool is stopped at its timeout and recorded as failed', async (t) => {
  const started = Date.now();
  const result = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 300 });
  assert.ok(Date.now() - started < 10_000, 'it did not wait for the tool');
  assert.notEqual(result.status, 0);
  assert.match(result.error?.message ?? '', /Timed out/);

  const quick = await runCommand(process.execPath, ['-e', 'process.stdout.write("ok")'], { timeout: 10_000 });
  assert.equal(quick.status, 0);
  assert.equal(quick.stdout, 'ok');
  assert.equal(quick.error, undefined);

  const dir = await fixture(t);
  const report = await runCapturePlan(planFor({ captureDir: path.join(dir, 'capture'), tools: { 'yt-dlp': 'yt-dlp' } }), {
    run: () => ({ status: null, error: new Error('Timed out after 120 s; the tool was stopped.') }),
    repoRoots: [path.join(dir, 'repository')],
  });
  assert.equal(report.results.find((r) => r.id === 'metadata').status, 'failed');
  assert.match(report.results.find((r) => r.id === 'metadata').error, /Timed out/);
});

test('tool lookup skips relative PATH entries', () => {
  const visited = [];
  const found = findExecutable('yt-dlp', { platform: 'linux', env: { PATH: '.:bin:./tools:/usr/local/bin:/usr/bin' },
    accessible(candidate) { visited.push(candidate); if (candidate !== '/usr/bin/yt-dlp') throw new Error('missing'); },
  });
  assert.equal(found, '/usr/bin/yt-dlp');
  assert.deepEqual(visited, ['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp']);
  assert.equal(findExecutable('yt-dlp', { platform: 'linux', env: { PATH: '.:bin' }, accessible: assert.fail }), null);
  assert.equal(findExecutable('yt-dlp', { platform: 'win32', env: { PATH: 'tools;.\\bin' }, accessible: assert.fail }), null);
});

test('dry run emits a plan without writing or invoking capture tools', async (t) => {
  const dir = await fixture(t);
  const before = await readdir(dir);
  const logs = [];
  const code = await captureMain(['--dry-run', video.url], {
    env: { ...CEILING, RECIPE_BANK_CAPTURE_DIR: path.join(dir, 'not-created') },
    lookup: (name) => name === 'yt-dlp' ? name : null,
    run: assert.fail,
    log: (line) => logs.push(line), error: assert.fail,
  });
  assert.equal(code, 0);
  assert.deepEqual(await readdir(dir), before);
  assert.ok(logs.some((s) => s.includes('--write-description')));
  assert.ok(logs.some((s) => s.includes('Dry run')));
});

test('bad arguments fail before tool lookup or execution, naming every supported source', async () => {
  for (const args of [[], ['--unknown', video.url], ['file:///captions'], ['--dry-run', 'ftp://youtube.com/watch?v=mhNQ8y5ud0A']]) {
    const errors = [];
    assert.equal(await captureMain(args, { lookup: assert.fail, run: assert.fail, error: (m) => errors.push(m) }), 1);
    if (args.length && !args.includes('--unknown')) assert.match(errors.join('\n'), /YouTube, TikTok, Instagram, Facebook, Pinterest or X/);
  }
});

test('the new platforms reach the capture plan', async (t) => {
  const dir = await fixture(t);
  for (const url of ['https://www.facebook.com/reel/12345', 'https://www.pinterest.com/pin/12345/', 'https://x.com/kitchen/status/12345']) {
    const logs = [];
    const code = await captureMain(['--dry-run', url], {
      env: { ...CEILING, RECIPE_BANK_CAPTURE_DIR: path.join(dir, 'captures') },
      lookup: (name) => name === 'yt-dlp' ? name : null,
      run: assert.fail,
      log: (line) => logs.push(line), error: assert.fail,
    });
    assert.equal(code, 0, url);
    assert.ok(logs.some((s) => s.includes(JSON.stringify(parseVideoUrl(url).url))), url);
  }
});
