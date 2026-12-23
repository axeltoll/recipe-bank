// durations() in lib/format.mjs finds the durations a step states in figures; the dashboard turns each into a
// kitchen-timer chip (public/ui/core.js). It must never guess: words like "half an hour" give no timer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { durations } from '../lib/format.mjs';

test('plain durations in minutes, hours and seconds', () => {
  assert.deepEqual(durations('Simmer for 10 minutes.'), [{ seconds: 600, label: '10 min' }]);
  assert.deepEqual(durations('Simmer 10 MINUTES'), [{ seconds: 600, label: '10 min' }]);
  assert.deepEqual(durations('Give it 20 mins.'), [{ seconds: 1200, label: '20 min' }]);
  assert.deepEqual(durations('Roast for 2 hours'), [{ seconds: 7200, label: '2 h' }]);
  assert.deepEqual(durations('Blend 30 seconds'), [{ seconds: 30, label: '30 sec' }]);
  assert.deepEqual(durations('A 5-minute rest'), [{ seconds: 300, label: '5 min' }]);
  assert.deepEqual(durations('Cook 2.5 minutes'), [{ seconds: 150, label: '2.5 min' }]);
});

test('a range runs for its lower bound and keeps both figures in the label', () => {
  assert.deepEqual(durations('Cook 3-4 mins per side'), [{ seconds: 180, label: '3–4 min' }]);
  assert.deepEqual(durations('Air fry at 400 for 8 to 10 minutes'), [{ seconds: 480, label: '8–10 min' }]);
});

test('a range that starts under five seconds still gives a timer when its upper bound is usable', () => {
  assert.deepEqual(durations('Rest 0-10 minutes'), [{ seconds: 5, label: '0–10 min' }]);
  assert.deepEqual(durations('Pulse 2 to 10 seconds'), [{ seconds: 5, label: '2–10 sec' }]);
  assert.deepEqual(durations('Blend 1-3 seconds'), [], 'the whole range is under five seconds');
  assert.deepEqual(durations('Cure 12-36 hours'), [], 'the range runs past a day');
  assert.deepEqual(durations('Cook 3-4 mins per side'), [{ seconds: 180, label: '3–4 min' }], 'lower bound otherwise');
});

test('fractions: "1 1/2", "1½" and "½"', () => {
  assert.deepEqual(durations('Braise 1 1/2 hours'), [{ seconds: 5400, label: '1 1/2 h' }]);
  assert.deepEqual(durations('Chill 1½ hours'), [{ seconds: 5400, label: '1½ h' }]);
  assert.deepEqual(durations('Rest ½ hour'), [{ seconds: 1800, label: '½ h' }]);
  assert.deepEqual(durations('Wait 1/0 hours'), [], 'a broken fraction is no duration');
});

test('a spaced fraction ("1 ½") is the whole number plus the fraction, not the fraction alone', () => {
  assert.deepEqual(durations('Braise for 1 ½ hours'), [{ seconds: 5400, label: '1 ½ h' }]);
  assert.deepEqual(durations('Simmer 2 ½ minutes'), [{ seconds: 150, label: '2 ½ min' }]);
  assert.deepEqual(durations('Cook 1 ½-2 hours'), [{ seconds: 5400, label: '1 ½–2 h' }]);
});

test('"1 hour 30 minutes" is one duration, but only when the units go down', () => {
  assert.deepEqual(durations('Bake for 1 hour 30 minutes, then rest 10 minutes'), [
    { seconds: 5400, label: '1 h 30 min' },
    { seconds: 600, label: '10 min' },
  ]);
  assert.deepEqual(durations('Cook 2 minutes, 30 seconds'), [{ seconds: 150, label: '2 min 30 sec' }]);
  assert.deepEqual(durations('Bake 1 hour, and 30 minutes'), [{ seconds: 5400, label: '1 h 30 min' }]);
  assert.deepEqual(durations('Bake 1 hour and 30 minutes'), [{ seconds: 5400, label: '1 h 30 min' }]);
  assert.deepEqual(durations('Sear 30 seconds and 2 minutes'), [
    { seconds: 30, label: '30 sec' },
    { seconds: 120, label: '2 min' },
  ]);
});

test('"5 more minutes" and "5–7 extra minutes" are durations (tandoori-butter-chicken-bowls)', () => {
  assert.deepEqual(durations('Add the cashew nuts and canned peeled tomatoes; cook 5 more minutes.'), [
    { seconds: 300, label: '5 min' },
  ]);
  assert.deepEqual(durations('Oven bake and grill 20 minutes at 200 °C / 400 °F, then 5–7 extra minutes on grill/broil until golden brown and juicy.'), [
    { seconds: 1200, label: '20 min' },
    { seconds: 300, label: '5–7 min' },
  ]);
  assert.deepEqual(durations('Rest 2 further minutes'), [{ seconds: 120, label: '2 min' }]);
  assert.deepEqual(durations('Cook 5 additional minutes'), [{ seconds: 300, label: '5 min' }]);
  assert.deepEqual(durations('Grill 2 to 3 additional mins'), [{ seconds: 120, label: '2–3 min' }]);
  assert.deepEqual(durations('Bake 1 hour and 30 more minutes'), [{ seconds: 5400, label: '1 h 30 min' }]);
  assert.deepEqual(durations('Add 2 more tablespoons'), [], 'not a time unit');
});

test('nothing is guessed: words, other units and look-alikes give no timer', () => {
  assert.deepEqual(durations('Mix for half an hour'), []);
  assert.deepEqual(durations('Cook for a few minutes'), []);
  assert.deepEqual(durations('Add 2 minced garlic cloves'), [], '"min" inside a word');
  assert.deepEqual(durations('Heat the oven to 200 degrees'), []);
  assert.deepEqual(durations('Add 1 to 2 tablespoons'), []);
  assert.deepEqual(durations('Stir for 1 second'), [], 'under five seconds is not worth a timer');
  assert.deepEqual(durations('Age for 48 hours'), [], 'over a day is not a kitchen timer');
  assert.deepEqual(durations(''), []);
  assert.deepEqual(durations(null), []);
  assert.deepEqual(durations(undefined), []);
  assert.deepEqual(durations(42), []);
});

test('at most three per step by default, in reading order', () => {
  const text = '1 minute, stir, 2 minutes, stir, 3 minutes, stir, 4 minutes';
  assert.deepEqual(durations(text).map((d) => d.seconds), [60, 120, 180]);
  assert.deepEqual(durations(text, 1), [{ seconds: 60, label: '1 min' }]);
});

test('every step of every real recipe parses without throwing, and stays within a day', async () => {
  const dir = resolve(import.meta.dirname, '..', 'recipes');
  let steps = 0;
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
    const recipe = JSON.parse(await readFile(join(dir, file), 'utf8'));
    for (const c of recipe.components ?? []) {
      for (const s of c.steps ?? []) {
        steps++;
        for (const d of durations(s.text)) {
          assert.ok(Number.isInteger(d.seconds) && d.seconds >= 5 && d.seconds <= 86400, `${file}: ${d.label}`);
          assert.match(d.label, / (h|min|sec)$/, `${file}: ${d.label}`);
        }
      }
    }
  }
  assert.ok(steps > 20, `only ${steps} steps were read`);
});

test('a very long run of digits (a hostile pack) does not hang the page, and the other durations still count', () => {
  const start = performance.now();
  const found = durations(`${'1'.repeat(40_000)} then simmer 10 minutes`);
  assert.deepEqual(found, [{ seconds: 600, label: '10 min' }]);
  assert.ok(performance.now() - start < 1000, 'linear, not quadratic');
});

test('a bare number right after hours is minutes', () => {
  const ninety = [{ seconds: 5400, label: '1 h 30 min' }];
  for (const text of [
    'Bake for 1 hr 30', 'Bake 1 hour 30.', 'Roast 1 hr 30 at 160 °C', 'Simmer 1 hour 30, stirring now and then',
    'Cook (1 hr 30) and rest', 'Slow cook 1 hour 30 until tender', 'Bake 1 hr 30 minutes',
  ]) assert.deepEqual(durations(text), ninety, text);
  assert.deepEqual(durations('Roast 2 hrs 05 or so'), [{ seconds: 7500, label: '2 h 5 min' }]);
  assert.deepEqual(durations('Chill 23 hours 30'), [{ seconds: 84600, label: '23 h 30 min' }]);
  assert.deepEqual(durations('Chill 24 hours 30'), [{ seconds: 86400, label: '24 h' }], 'over a day with the minutes: the hours still count');
  assert.deepEqual(durations('Bake 1 hr 30, then rest 10 minutes'), [...ninety, { seconds: 600, label: '10 min' }]);
});

test('a number after hours that counts or measures something else is not minutes', () => {
  const hour = [{ seconds: 3600, label: '1 h' }];
  for (const text of [
    'Bake 1 hour, 30 meatballs at a time', 'Bake 1 hour 30 meatballs', 'Bake 1 hr 350F', 'Bake 1 hr 30°', 'Bake 1 hr 30 °C',
    'Bake 1 hr 50C', 'Bake 1 hr 30 F', 'Bake 1 hr 30% power', 'Bake 1 hr 30g', 'Bake 1 hr 60', 'Bake 1 hr 0', 'Bake 1 hr 30-40 pieces',
    'Bake 1 hr 2.5 cm apart', 'Bake 1 hr 1/2 covered', 'Bake 1 hour. 30 at a time', 'Fry 1 hour 30 at a time',
    // One digit is the next step of a list or a count.
    'Chill for 1 hour 2. Bake', 'Chill for 1 hour\n2. Bake at 180', 'Chill for 1 hour\n12. Bake', 'Stir every 1 hour 2 or 3 times', 'Fry 1 hour 4 in a batch',
    'Stir every 1 hour 10 or 12 times',
  ]) assert.deepEqual(durations(text), hour, text);
  assert.deepEqual(durations('Rest 1 hour 30 seconds'), [{ seconds: 3630, label: '1 h 30 sec' }]);
  assert.deepEqual(durations('Bake 1.5 hours 30'), [{ seconds: 5400, label: '1.5 h' }], 'only whole hours take minutes');
  assert.deepEqual(durations('Bake 1–2 hours 30'), [{ seconds: 3600, label: '1–2 h' }], 'nor does a range');
});

test('"1 hr 30" at the end of a line is an hour and a half, as at the end of the text', () => {
  const ninety = [{ seconds: 5400, label: '1 h 30 min' }];
  for (const text of ['Cook 1 hr 30\nNext step', 'Cook 1 hr 30 \r\nNext step', 'Cook 1 hr 30\n\n2. Rest']) assert.deepEqual(durations(text), ninety, text);
});

// The number may have its unit on the next line: then it is that duration's number, not the minutes of the hour before it.
test('a number after hours whose unit is on the next line is counted once', () => {
  const [hour, ninety] = [{ seconds: 3600, label: '1 h' }, { seconds: 5400, label: '1 h 30 min' }];
  for (const br of ['\n', '\r\n', ' \n ', '\n\n']) {
    assert.deepEqual(durations(`Cook 1 hr 30${br}seconds`), [{ seconds: 3630, label: '1 h 30 sec' }], JSON.stringify(br));
    assert.deepEqual(durations(`Cook 1 hr 30${br}minutes`), [ninety], JSON.stringify(br));
    assert.deepEqual(durations(`Cook 1 hr 30${br}more minutes`), [ninety], JSON.stringify(br));
    assert.deepEqual(durations(`Cook 1 hr 30${br}-40 minutes`), [hour, { seconds: 1800, label: '30–40 min' }], JSON.stringify(br));
    assert.deepEqual(durations(`Cook 1 hr 30${br}to 40 minutes`), [hour, { seconds: 1800, label: '30–40 min' }], JSON.stringify(br));
    assert.deepEqual(durations(`Cook 1 hr 02${br}hours`), [hour, { seconds: 7200, label: '02 h' }], JSON.stringify(br));
  }
  assert.deepEqual(durations('Cook 1 hr 30\nRest 10\nminutes'), [ninety, { seconds: 600, label: '10 min' }], 'the next duration has its own number');
  assert.deepEqual(durations('Cook 1 hr 30\n10 minutes rest'), [ninety, { seconds: 600, label: '10 min' }]);
});

test('"1-to-2" is a range; "to" twice or with a dash is none, and never a timer for the second figure', () => {
  assert.deepEqual(durations('a 1-to-2 minute rest'), [{ seconds: 60, label: '1–2 min' }]);
  assert.deepEqual(durations('Cook 10-to-12 minutes'), [{ seconds: 600, label: '10–12 min' }]);
  for (const text of ['Cook 1 to - 2 minutes', 'Cook 1 - to 2 minutes', 'Cook 1 to to 2 minutes', 'Cook 1 to-to 2 minutes']) assert.deepEqual(durations(text), [], text);
  assert.deepEqual(durations('Go to 2 minutes'), [{ seconds: 120, label: '2 min' }], 'after a word it is a word');
  const start = performance.now();
  durations(`1${' to'.repeat(30_000)} 2 minutes`);
  durations(`${'1 to '.repeat(20_000)}2 minutes`);
  durations(`1${' to -'.repeat(20_000)}x2 minutes`);
  assert.ok(performance.now() - start < 1000, 'a long run stays fast');
});

test('two dashes are no range this reads, and never a timer for the second figure', () => {
  for (const text of ['Cook 1--2 minutes', 'Cook 1––2 minutes', 'Cook 1 — - 2 minutes', 'Cook 10 -- 12 minutes']) assert.deepEqual(durations(text), [], text);
  assert.deepEqual(durations('Stir well -- 2 minutes'), [{ seconds: 120, label: '2 min' }], 'after a word it is a dash');
  const start = performance.now();
  durations(`${'1 - '.repeat(20_000)}2 minutes`);
  durations(`1${'-'.repeat(50_000)}2 minutes`);
  assert.ok(performance.now() - start < 1000, 'a long run stays fast');
});
