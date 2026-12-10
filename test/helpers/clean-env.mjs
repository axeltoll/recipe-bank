// Loaded by npm test before every test file (node --import): a setting exported in the shell that starts the tests,
// such as the folder of a real bank, must not reach them. A test that needs one of these sets it itself.

const SETTINGS = [
  'RECIPE_BANK_DIR', 'RECIPE_BANK_HOSTS', 'RECIPE_BANK_CAPTURE_DIR', 'RECIPE_BANK_STT_MODEL',
  'PORT', 'HOST', 'SITE_PORT', 'SITE_CHECK_THREE', 'SMOKE_REQUIRED', 'CHROME_PATH',
];

for (const name of SETTINGS) delete process.env[name];
