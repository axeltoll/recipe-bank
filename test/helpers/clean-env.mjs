// Loaded by npm test before every test file (node --import): a setting exported in the shell that starts the tests,
// such as the folder of a real bank, must not reach them. A test that needs one of these sets it itself.

const SETTINGS = [
  'RECIPE_BANK_DIR', 'RECIPE_BANK_HOSTS', 'RECIPE_BANK_CAPTURE_DIR', 'RECIPE_BANK_STT_MODEL',
  'PORT', 'HOST', 'SITE_PORT', 'SITE_CHECK_THREE', 'SMOKE_REQUIRED', 'CHROME_PATH',
];

for (const name of SETTINGS) delete process.env[name];

// One locale for Node in every process the tests start. This file runs (--import) in each test file's process, so the
// scripts and servers a test starts get this environment. Otherwise the order of their localeCompare would follow the
// machine. Every LC_ variable and LANGUAGE goes, and LANG is en_US.UTF-8: Node's ICU then sorts as en-US, the order the
// tests were written against, whether or not the machine has that locale installed. An LC_ variable can change that
// order (LC_ALL, and on some hosts LC_COLLATE: "ä" after "z"), so none is set here.
// The test file's own Intl is not changed: ICU reads the locale when a process starts, and the runner does not run
// --import itself, so a test file starts with the shell's locale (repo-hygiene.test.mjs checks only what is certain).
// Shell tools that sort (sort, ls, ...) read the C library's locale, which falls back to C for a locale it lacks, so
// LANG does not make them agree across machines: a test that runs one sets LC_ALL=C on that one command itself.
for (const name of Object.keys(process.env)) if (name.startsWith('LC_')) delete process.env[name];
delete process.env.LANGUAGE;
process.env.LANG = 'en_US.UTF-8';
