// Recipe packs from the command line (format and rules: lib/pack.mjs, public/features/PACKS.md).
//
//   npm run packs -- export <id…> [--title "…"] [--out file.json] [--link] [--base URL]
//   npm run packs -- export --all [--out file.json]
//   npm run packs -- import <file.json | pack link> [--write]
//
// export prints the pack (or writes it to --out; --link prints a #pack= link instead).
// import is a dry run unless --write, and only ever creates new recipe files. --write exits 1 when it
// creates fewer files than planned, including none at all (every recipe a duplicate or invalid). Like the server's
// import, --write then removes the queue entries of the videos now in the bank (the recipes it created, and those it
// skipped because the bank holds their video), through scripts/queue.mjs's locked update. A dry run writes nothing.
// RECIPE_BANK_DIR points at another data folder (one holding recipes/), e.g. for tests.
// Failures set process.exitCode and return instead of calling process.exit(1): exit can drop stdout that a slow pipe
// has not taken yet, such as the rows of a long plan.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadRecipes, loadQueue, dataPaths, createFileOnce, schemaProblems } from '../server.mjs';
import { videoKey } from '../lib/video.mjs';
import { updateQueueFile } from './queue.mjs';
import {
  exportPack, serializePack, packLink, packFromLink, hasPackLink, readPack, planImport, applyImport, PackError,
} from '../lib/pack.mjs';
import { readPackFile } from './pack-file.mjs';

const { recipesDir: RECIPES_DIR, queueFile: QUEUE_FILE } = dataPaths();
const USAGE = `Usage:
  node scripts/pack.mjs export <id…> [--title "…"] [--out file.json] [--link] [--base URL]
  node scripts/pack.mjs export --all [--out file.json]
  node scripts/pack.mjs import <file.json | pack link> [--write]`;

function parseArgs(argv) {
  const flags = new Set(['--all', '--link', '--write']);
  const values = new Set(['--title', '--out', '--base']);
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (flags.has(a)) opts[a.slice(2)] = true;
    else if (values.has(a)) {
      if (i + 1 >= argv.length) usage(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else opts._.push(a);
  }
  return opts;
}

function usage(msg) {
  console.error(`${msg}\n${USAGE}`);
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
const opts = parseArgs(rest);

if (command === 'export') await exportCommand();
else if (command === 'import') await importCommand();
else usage(command ? `unknown command ${command}` : 'missing command');

/** The recipes of this bank, or null when recipes/ is there but cannot be read: then it has said so. */
async function readBank() {
  try {
    return await loadRecipes(RECIPES_DIR);
  } catch (e) {
    console.error(`✗ recipes/ could not be read (${e.message})`);
    process.exitCode = 1;
    return null;
  }
}

async function exportCommand() {
  const bank = await readBank();
  if (!bank) return;
  const { recipes } = bank;
  let picked;
  if (opts.all) {
    if (opts._.length) usage('use either --all or recipe ids');
    if (!recipes.length) {
      console.error(`There is no valid recipe to export in ${RECIPES_DIR}.`);
      process.exitCode = 1;
      return;
    }
    picked = recipes;
  } else {
    if (!opts._.length) usage('name at least one recipe id, or --all');
    const byId = new Map(recipes.map((r) => [r.id, r]));
    const missing = opts._.filter((id) => !byId.has(id));
    if (missing.length) {
      console.error(`Not in the bank (or invalid): ${missing.join(', ')}`);
      process.exitCode = 1;
      return;
    }
    picked = [...new Set(opts._)].map((id) => byId.get(id));
  }
  let pack;
  try {
    pack = exportPack(picked, { title: opts.title });
    if (opts.link) {
      console.log(packLink(pack, opts.base ?? 'http://127.0.0.1:4780/'));
      return;
    }
  } catch (e) {
    if (!(e instanceof PackError)) throw e;
    console.error(e.message);
    process.exitCode = 1;
    return;
  }
  if (opts.out) {
    try {
      await writeFile(opts.out, serializePack(pack));
    } catch (e) {
      console.error(`Cannot write ${opts.out}: ${e.message}`);
      process.exitCode = 1;
      return;
    }
    console.error(`✓ ${pack.recipes.length} recipe(s) → ${opts.out}`);
  } else {
    process.stdout.write(serializePack(pack));
  }
}

async function importCommand() {
  if (opts._.length !== 1) usage('name one pack file or link');
  const [source] = opts._;
  let read;
  if (hasPackLink(source) && !source.toLowerCase().endsWith('.json')) {
    read = packFromLink(source, { check: schemaProblems });
  } else {
    let text;
    try {
      text = await readPackFile(source);
    } catch (e) {
      console.error(`Cannot read ${source}: ${e.message}`);
      process.exitCode = 1;
      return;
    }
    read = readPack(text, { check: schemaProblems }); // refuses text over MAX_PACK_CHARS
  }
  if (!read.ok) {
    console.error(`✗ ${read.errors.join(' ')}`);
    process.exitCode = 1;
    return;
  }

  const bank = await readBank();
  if (!bank) return;
  const { recipes, invalid } = bank;
  const plan = planImport(read, [...recipes, ...invalid.map((i) => ({ id: i.file.slice(0, -5) }))]);
  console.log(`Pack "${plan.title}"${plan.exported ? ` (exported ${plan.exported})` : ''}: ${plan.items.length} recipe(s)`);
  for (const item of plan.items) {
    const label = {
      new: `+ new        ${item.id}`,
      conflict: `+ renamed    ${item.packId} → ${item.id} (that id is taken by another video)`,
      duplicate: `= duplicate  ${item.id ?? `#${item.index + 1}`} (same video as ${item.duplicateOf}${item.inBank ? '' : ', earlier in this pack'})`,
      invalid: `✗ invalid    ${item.id ?? `#${item.index + 1}`}: ${item.problems.slice(0, 3).join('; ')}`,
    }[item.status];
    console.log(`  ${label}`);
  }

  const { files } = applyImport(plan);
  if (!opts.write) {
    console.log(files.length
      ? `Dry run: ${files.length} recipe file(s) would be created. Run again with --write to create them.`
      : 'Nothing to import.');
    return;
  }
  // --write fails (exit 1) unless it created every planned file: a pack that leaves the bank unchanged
  // (all duplicates or invalid) or a file another writer took first is not a success for a script.
  if (!files.length) {
    await dequeue(plan, read, []); // a rerun after a failed queue update finishes the cleanup
    const { invalid, duplicate } = plan.counts;
    console.error(`✗ Nothing to import: no recipe in this pack can be imported (${invalid} invalid, ${duplicate} duplicate).`);
    process.exitCode = 1;
    return;
  }
  const createdFiles = [];
  // A fresh data folder may have no recipes/ yet (the server's import makes it the same way).
  try {
    await mkdir(RECIPES_DIR, { recursive: true });
  } catch (e) {
    console.error(`✗ recipes/ could not be made (${e.message})`);
    process.exitCode = 1;
    return;
  }
  for (const f of files) {
    try {
      await createFileOnce(join(RECIPES_DIR, `${f.id}.json`), f.contents);
      createdFiles.push(f);
      console.log(`✓ recipes/${f.id}.json`);
    } catch (e) {
      // A pack is untrusted: an id the contract accepts can still be too long for the file system. Like the server's
      // import, that recipe is reported and the others are still created.
      if (e.code === 'ENAMETOOLONG') {
        console.error(`! ${f.id.slice(0, 40)}…: the id is too long for a file name; not imported`);
        continue;
      }
      if (e.code !== 'EEXIST') {
        // A folder that may not be written or a full disk: the next file would fail the same way.
        console.error(`✗ recipes/${f.id}.json could not be written (${e.message})`);
        break;
      }
      console.error(`! recipes/${f.id}.json already exists; left untouched`);
    }
  }
  const created = createdFiles.length;
  if (created) console.log(`${created} recipe file(s) created. Run npm run validate, then commit them.`);
  await dequeue(plan, read, createdFiles);
  if (created < files.length) {
    console.error(`✗ ${files.length - created} of ${files.length} planned recipe file(s) were not created.`);
    process.exitCode = 1;
  }
}

/**
 * Removes the queue entries this import completed, as POST /api/packs/import does: the videos of the recipes just
 * created, and of the recipes skipped because the bank already holds their video. The write goes through
 * updateQueueFile (scripts/queue.mjs), the lock every queue helper takes; it also aborts when the file changed while it
 * was read. The server's own queue lock is in its memory, so a running dashboard is not locked out: as with
 * scripts/queue.mjs, stop it first (agent/QUEUE.md). When nothing matches, the file is not rewritten.
 */
async function dequeue(plan, read, createdFiles) {
  const keys = new Set(createdFiles.map((f) => videoKey(f.recipe.video)));
  for (const item of plan.items) {
    if (item.status !== 'duplicate' || !item.inBank) continue;
    const entry = read.entries.find((e) => e.index === item.index);
    if (entry?.recipe) keys.add(videoKey(entry.recipe.video));
  }
  if (!keys.size) return;
  const done = (q) => keys.has(videoKey(q?.video));
  try {
    if (!(await loadQueue(QUEUE_FILE)).some(done)) return; // also a bank with no queue file
    let removed = [];
    await updateQueueFile(QUEUE_FILE, (queue) => {
      if (!Array.isArray(queue)) throw new Error('data/queue.json must be a JSON list');
      removed = queue.filter(done).map((q) => q.id);
      return queue.filter((q) => !done(q));
    });
    if (removed.length) {
      console.log(`✓ data/queue.json: removed ${removed.length} ${removed.length === 1 ? 'entry' : 'entries'} now in the bank (${removed.join(', ')})`);
    }
  } catch (e) {
    console.error(`✗ data/queue.json could not be updated (${e.message}). Run the import again with --write to finish the cleanup.`);
    process.exitCode = 1;
  }
}
