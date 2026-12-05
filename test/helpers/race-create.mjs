// Test preload: another writer creates each recipe file just before this process links its finished temp
// file into place, so createFileOnce meets EEXIST, as in a race with a second import. Only active when
// RACE_CREATE=1. Loaded with node --import.
import { createRequire, syncBuiltinESMExports } from 'node:module';

const require = createRequire(import.meta.url);
const fs = require('node:fs');
const realLink = fs.promises.link;
const realWrite = fs.promises.writeFile;

fs.promises.link = async function link(existing, target) {
  if (process.env.RACE_CREATE === '1' && String(target).endsWith('.json')) {
    await realWrite(target, '{"written":"by someone else"}\n', { flag: 'wx' }).catch(() => {});
  }
  return realLink(existing, target);
};
syncBuiltinESMExports();
