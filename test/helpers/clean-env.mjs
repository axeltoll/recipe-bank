// Loaded by npm test before every test file (node --import): a setting exported in the shell that starts the tests,
// such as the folder of a real bank, must not reach them. A test that needs one of these sets it itself.

const SETTINGS = [
  'RECIPE_BANK_DIR', 'RECIPE_BANK_HOSTS', 'RECIPE_BANK_CAPTURE_DIR', 'RECIPE_BANK_STT_MODEL',
  'PORT', 'HOST', 'SITE_PORT', 'SITE_CHECK_THREE', 'SMOKE_REQUIRED', 'CHROME_PATH',
];

for (const name of SETTINGS) delete process.env[name];

// One locale for every process the tests start: the test files (npm test runs this first in the runner, which then
// starts each test file in its own process with this environment), the scripts and servers they start, and shell
// tools such as sort. Otherwise the order of localeCompare and of sort would follow the machine. Node and the shell
// tools read different variables:
// - Node's ICU takes its default locale from LC_ALL, then LC_MESSAGES, then LANG, when the process starts, and needs
//   no locale installed on the machine. So LC_ALL and LC_MESSAGES go, and LANG is en_US.UTF-8: localeCompare sorts as
//   en-US, the order the tests were written against. (C.UTF-8 there gives ICU's POSIX order instead: "ä" after "z".)
// - sort and its kind take LC_ALL, then LC_COLLATE (order) and LC_CTYPE (characters), then LANG, from the C library,
//   which falls back to plain C for a locale it does not have. So LC_COLLATE and LC_CTYPE are C.UTF-8: code point order,
//   and where C.UTF-8 is missing, C, which sorts UTF-8 text in the same code point order. LANG alone would give en_US
//   order on one machine and C on another that lacks en_US.UTF-8.
for (const name of Object.keys(process.env)) if (name.startsWith('LC_')) delete process.env[name];
delete process.env.LANGUAGE;
process.env.LANG = 'en_US.UTF-8';
process.env.LC_COLLATE = 'C.UTF-8';
process.env.LC_CTYPE = 'C.UTF-8';
