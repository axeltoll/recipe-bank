// Loaded by npm test before every test file (node --import): a setting exported in the shell that starts the tests,
// such as the folder of a real bank, must not reach them. A test that needs one of these sets it itself.

const SETTINGS = [
  'RECIPE_BANK_DIR', 'RECIPE_BANK_HOSTS', 'RECIPE_BANK_CAPTURE_DIR', 'RECIPE_BANK_STT_MODEL',
  'PORT', 'HOST', 'SITE_PORT', 'SITE_CHECK_THREE', 'SMOKE_REQUIRED', 'CHROME_PATH',
];

for (const name of SETTINGS) delete process.env[name];

// One locale for every process the tests start: the test files (npm test runs each in its own process, which takes
// this environment), the scripts and servers they start, and shell tools such as sort. Otherwise the order of
// localeCompare and of sort would follow the machine. C.UTF-8 keeps UTF-8 text whole, and shell tools sort it by code
// point. Node reads the C locale as en-US.
for (const name of ['LC_ALL', 'LANG']) process.env[name] = 'C.UTF-8';
delete process.env.LANGUAGE;
