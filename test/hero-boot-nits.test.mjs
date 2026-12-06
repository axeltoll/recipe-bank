// site/js/hero-boot.js, issue #59. Its logic lives in one closure that needs a DOM, matchMedia and three.js
// (mountHero imports it from a CDN), so Node cannot run the boot path: these checks read the source, and the
// browser check of the site covers the behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './helpers/bank.mjs';

// A checkout with CRLF line endings reads the same.
const boot = (await readFile(join(ROOT, 'site', 'js', 'hero-boot.js'), 'utf8')).replace(/\r\n/g, '\n');
const body = (name) => {
  const start = boot.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const end = boot.indexOf('\n  }\n', start);
  assert.ok(end > start, `${name} ends with a closing brace at two spaces`);
  return boot.slice(start, end);
};

test('the travel start is measured again when the live mark appears, not kept from the poster', () => {
  const b = body('boot');
  const live = b.indexOf("wrap.classList.add('is-live')");
  const reset = b.indexOf('from = null;', live);
  assert.ok(live > 0 && reset > live, 'from is reset once the stage is live');
  assert.ok(reset < b.indexOf('relayout();', live), 'before the relayout that places it');
});

test('teardown clears the travel start with the travel mode', () => {
  const t = body('teardown');
  assert.match(t, /travel = false;/);
  assert.match(t, /from = null;/);
});
