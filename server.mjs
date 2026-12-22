// Recipe Bank local server: serves the dashboard and a small JSON API.
// Zero dependencies. Data lives in recipes/*.json (one file per recipe) and
// data/queue.json (videos waiting for analysis).
//
// `npm start` runs it. Everything is built by one factory, `createApp(options)`:
//   - tests and scripts call it with their own data folder and stubs;
//   - `server` (not listening) and `handleRequest` are the default app, for the browser
//     smoke test (it listens on port 0) and for handler-level tests;
//   - `loadRecipes` / `loadQueue` / `dataPaths` are shared with the scripts.
// RECIPE_BANK_DIR points the server and the scripts at another folder holding recipes/ and data/.

import './scripts/node-version.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, readdir, writeFile, rename, mkdir, unlink, link } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { parseVideoUrl, videoKey, isInstagramShare, INSTAGRAM_SHARE, PLATFORMS } from './lib/video.mjs';
import { validateRecipe, isWebLink, SLUG } from './lib/recipe.mjs';
import { resolveShortVideo } from './lib/video-resolver.mjs';
import { readPack, planImport, applyImport, forbiddenKey, MAX_PACK_BYTES, MAX_RECIPE_BYTES } from './lib/pack.mjs';
import { validateSchema, formatSchemaErrors } from './lib/json-schema.mjs';
import { isMain } from './scripts/is-main.mjs';
import { startServer } from './scripts/listen.mjs';

const ROOT = resolve(import.meta.dirname);

/** The data folder an environment asks for: RECIPE_BANK_DIR, else this repository. */
export function defaultDataDir(env = process.env) {
  return resolve(env.RECIPE_BANK_DIR || ROOT);
}

const DATA_ROOT = defaultDataDir();
const QUEUE_BODY_LIMIT = 10_000;
const RECIPE_BODY_LIMIT = MAX_RECIPE_BYTES;

const STATIC = { '/': join(ROOT, 'public'), '/lib/': join(ROOT, 'lib') };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** The recipes folder and queue file inside a data folder (default: RECIPE_BANK_DIR, else this repository). */
export function dataPaths(dataDir = DATA_ROOT) {
  const root = resolve(dataDir);
  return { root, recipesDir: join(root, 'recipes'), queueFile: join(root, 'data', 'queue.json') };
}

const DEFAULT = dataPaths();

// The recipe file names in `dir`; none when the folder does not exist yet (a fresh RECIPE_BANK_DIR).
async function recipeFiles(dir) {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

export async function loadRecipes(dir = DEFAULT.recipesDir) {
  const files = await recipeFiles(dir);
  const recipes = [];
  const invalid = [];
  for (const f of files) {
    const id = f.slice(0, -5);
    try {
      const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
      const errs = validateRecipe(r, id);
      if (errs.length) invalid.push({ file: f, errors: errs });
      else recipes.push(r);
    } catch (e) {
      // A file system error names the full path, and this list goes to the browser.
      invalid.push({ file: f, errors: [e.syscall ? `could not be read (${e.code})` : e.message] });
    }
  }
  return { recipes, invalid };
}

// A queue file that is not a JSON list of entries (a hand edit gone wrong) is reported, never read as empty: the next
// write would replace it. The status makes the server answer with this message instead of a bare "Server error". An
// entry that is not an object (a stray null) is the same mistake: every route reads q.video or q.id from it.
export async function loadQueue(file = DEFAULT.queueFile) {
  let queue;
  try {
    queue = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    if (!(e instanceof SyntaxError)) throw e;
  }
  const entry = (q) => q !== null && typeof q === 'object' && !Array.isArray(q);
  if (!Array.isArray(queue) || !queue.every(entry)) {
    throw Object.assign(new Error('data/queue.json must be a JSON list of queue entries. Fix the file; npm run validate shows the problem.'), { status: 409 });
  }
  return queue;
}

// Write to a temp file in the same folder, then rename over the target, so a crash never leaves half a file.
// The temp name doesn't end in .json, so loadRecipes never reads it.
async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

const saveQueue = (queueFile, queue) => writeJsonAtomic(queueFile, queue);

let recipeSchema;
/**
 * What schema/recipe.schema.json finds wrong with a recipe, as "schema: <path>: <message>" lines: the optional-field
 * rules `npm run validate` applies on top of validateRecipe (a handle starts with @, serves is text, nutrition numbers
 * are numbers). Pack imports (here and in scripts/pack.mjs) pass it to readPack, so a pack cannot add a file that
 * makes the bank fail its own check.
 */
export function schemaProblems(recipe) {
  recipeSchema ??= JSON.parse(readFileSync(join(ROOT, 'schema', 'recipe.schema.json'), 'utf8'));
  return formatSchemaErrors(validateSchema(recipeSchema, recipe)).map((e) => `schema: ${e}`);
}

// Creates `file` only if it does not exist, never leaving half a file: like writeJsonAtomic it writes a temp file
// first, but then hard-links it into place, and link() fails with EEXIST instead of replacing an existing file. Where
// the file system refuses the link it claims the name with an exclusive create first. `write` is for tests.
export async function createFileOnce(file, text, { write = writeFile, linkFile = link } = {}) {
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await write(tmp, text, { flag: 'wx' });
    try {
      await linkFile(tmp, file);
    } catch (e) {
      // The name is taken, the folder is gone or the disk is full: a real failure. Any other code is a file system
      // without hard links (EPERM, ENOTSUP, EISDIR, EACCES, …: it differs per system), and the way round is as safe.
      if (['EEXIST', 'ENOENT', 'ENOSPC'].includes(e.code)) throw e;
      // An exclusive create of an empty file claims the name atomically (it
      // fails with EEXIST for every other writer, in this process or not), then the finished temp file is moved
      // over that claim: no other recipe is ever replaced, and a reader sees the empty claim or the whole file,
      // never part of it. A crash between the two steps leaves an empty file, which the validator and the
      // dashboard report as invalid.
      await writeFile(file, '', { flag: 'wx' });
      try {
        await rename(tmp, file);
      } catch (err) {
        await unlink(file).catch(() => {});
        throw err;
      }
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

// Best-effort title/creator lookup from public, key-free oEmbed endpoints; the queue entry is
// still saved if this fails. Facebook, Instagram and web pages are never looked up.
export async function oembed(video) {
  const endpoint = {
    youtube: 'https://www.youtube.com/oembed?format=json&url=',
    tiktok: 'https://www.tiktok.com/oembed?url=',
    pinterest: 'https://www.pinterest.com/oembed.json?url=',
    // X's documented oEmbed endpoint (docs.x.com, "oEmbed API") is still on the twitter.com host.
    x: 'https://publish.twitter.com/oembed?url=',
  }[video.platform];
  if (!endpoint) return {};
  try {
    const res = await fetch(endpoint + encodeURIComponent(video.url), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return {};
    const j = await res.json();
    // Third-party answers: only short plain text, and only an http(s) link, are kept.
    const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
    return { title: text(j?.title), creator: text(j?.author_name), creatorUrl: isWebLink(j?.author_url) ? j.author_url : null };
  } catch {
    return {};
  }
}

// "YouTube, TikTok, Instagram, Facebook, Pinterest or X"
const LINK_SOURCES = (() => {
  const labels = PLATFORMS.filter((p) => p.id !== 'web').map((p) => p.label);
  return `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}`;
})();
const BAD_LINK = `Paste a video link from ${LINK_SOURCES}. For another HTTPS page, set allowWeb: true.`;

function json(res, status, body) {
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req, max = QUEUE_BODY_LIMIT) {
  // Collect bytes and decode once: decoding chunk by chunk breaks a multi-byte character (½, °, é) that straddles a
  // chunk boundary. The limit counts bytes.
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += buf.length;
    if (size > max) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return null;
  }
}

// ---------- who may change data ----------
//
// The server listens on 127.0.0.1, but every web page open in the same browser can still send it
// requests. Three checks keep those pages out of every state-changing request (POST, PUT, DELETE, …):
//   1. Sec-Fetch-Site, when the browser sends it, must say "same-origin" (or "none": typed by the user).
//   2. Origin, when present, must be this server's own origin; Host must be a loopback name or one
//      listed in RECIPE_BANK_HOSTS (or the HOST the server binds to). That also stops DNS rebinding.
//   3. A POST or PUT body must be sent as application/json. A foreign page can only send that after a
//      CORS preflight, which this server never grants. DELETE carries no body and is not a "simple"
//      request either, so a foreign page cannot send it without that preflight; 1 and 2 still apply.
// When the server is bound to a reachable address, a client on another machine could also claim to be
// this one, so a loopback Host (or no Host at all) is accepted only from a loopback socket peer.
// Requests without Origin, Sec-Fetch-Site or Host from this machine (curl, scripts, tests calling the
// handler) pass 1 and 2.

// A click inside the dashboard passes all three, so another website must not be able to show the dashboard in a
// (hidden) frame and place its own buttons under the reader's pointer: only this server's own pages may frame it.
const FRAME_POLICY = "frame-ancestors 'self'";

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;
const LOOPBACK_PEER = /^(?:127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3})$/i;

const isJson = (headers) => /^application\/json\s*(?:;|$)/i.test(String(headers['content-type'] ?? '').trim());

/** The hostname of a Host header value ("127.0.0.1:4780" → "127.0.0.1"), lowercased; null if malformed. */
function hostName(value) {
  const text = String(value).trim().toLowerCase();
  if (!/^[a-z0-9.\-[\]:]+$/.test(text)) return null;
  try {
    return new URL(`http://${text}`).hostname;
  } catch {
    return null;
  }
}

/**
 * Host names a write may be addressed to, besides loopback: RECIPE_BANK_HOSTS and a non-wildcard HOST. Each is
 * written the way hostName() reads a Host header, so an IPv6 address may be listed bare ("fd7a::1") or in brackets,
 * in its long or short form.
 */
export function allowedHosts(env = process.env) {
  const ipv6 = (name) => (/:.*:/.test(name) && !name.startsWith('[') ? `[${name}]` : name);
  const listed = (name) => hostName(name) ?? name;
  const names = String(env.RECIPE_BANK_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
    .map((h) => listed(ipv6(h)));
  const bind = String(env.HOST ?? '').trim().toLowerCase();
  const bound = bind && listed(bind.includes(':') && !bind.startsWith('[') ? `[${bind}]` : bind);
  // Compared in the short form, so "0:0:0:0:0:0:0:0" counts as the wildcard it is.
  if (bound && !['0.0.0.0', '[::]'].includes(bound)) names.push(bound);
  return names;
}

/**
 * Why a state-changing request must be refused, as { status, error }, or null when it may go ahead.
 * `headers` are Node's lowercased request headers; `hosts` the extra allowed host names; `method` the
 * request method; `peer` the socket's remote address (unknown when the handler is called directly).
 */
/**
 * Refusal for a request addressed to a host name that is not loopback or configured, or null. Applied to every /api/
 * request, reads included, so a page on a rebinding domain cannot read the collection or the queue. `peer` is the
 * socket's remote address: a loopback Host only counts when the request really comes from this machine.
 */
export function hostRefusal(headers = {}, { hosts = [], peer } = {}) {
  const remote = peer != null && !LOOPBACK_PEER.test(String(peer));
  if (headers.host == null) {
    return remote ? { status: 403, error: 'Refused: a request from another machine must name a host listed in RECIPE_BANK_HOSTS.' } : null;
  }
  const host = hostName(headers.host);
  if (host && LOOPBACK.test(host) && remote) {
    return { status: 403, error: 'Refused: a request from another machine cannot be addressed to this machine\'s loopback name.' };
  }
  if (!host || !(LOOPBACK.test(host) || hosts.includes(host))) {
    return { status: 403, error: 'Refused: the request is addressed to an unknown host name. Add it to RECIPE_BANK_HOSTS.' };
  }
  return null;
}

export function writeRefusal(headers = {}, { hosts = [], method = 'POST', peer } = {}) {
  const site = headers['sec-fetch-site'];
  if (site != null && site !== 'same-origin' && site !== 'none') {
    return { status: 403, error: 'Refused: this request came from another website.' };
  }
  const badHost = hostRefusal(headers, { hosts, peer });
  if (badHost) return badHost;
  if (headers.origin != null) {
    let origin;
    try {
      origin = new URL(headers.origin);
    } catch {
      origin = null;
    }
    const own = headers.host != null && origin && origin.protocol === 'http:'
      && origin.host === String(headers.host).trim().toLowerCase();
    if (!own) return { status: 403, error: 'Refused: this request came from another website.' };
  }
  if (String(method).toUpperCase() !== 'DELETE' && !isJson(headers)) return { status: 415, error: 'Send the request as application/json.' };
  return null;
}

/** What to tell the dashboard when the data folder refuses a read or a write; the terminal has the full error, with the path. */
const folderProblem = (e) => (['EACCES', 'EPERM', 'EROFS'].includes(e.code)
  ? `The server may not read or write the recipe bank folder (${e.code}). Check the permissions of its recipes/ and data/ folders.`
  : null);

const MALFORMED_LIST = 'malformed recipe (a component, ingredient or step is not an object)';

// A non-array list, or a null entry in one, used to throw inside validateRecipe. Strings and numbers
// as entries do not: property access on them is undefined, and the contract reports that instead.
function contractThrows(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const badList = (v) => v != null && !Array.isArray(v);
  const hole = (v) => Array.isArray(v) && v.some((item) => item == null);
  if (badList(body.components) || hole(body.components)) return true;
  if (!Array.isArray(body.components)) return false;
  return body.components.some((c) => c != null && typeof c === 'object' && !Array.isArray(c) && (
    badList(c.ingredients) || hole(c.ingredients) || badList(c.steps) || hole(c.steps)
  ));
}

/**
 * The request handler. Options (all optional):
 *   dataDir     folder holding recipes/ and data/queue.json (default: RECIPE_BANK_DIR, else this repository)
 *   recipesDir  recipe folder, overrides dataDir's
 *   queueFile   queue file, overrides dataDir's
 *   oembed      async (video) => ({ title, creator, creatorUrl }), or null to skip the lookup
 *   resolve     async (video) => video, short-link resolution (default lib/video-resolver.mjs)
 *   hosts       host names besides loopback that writes may be addressed to (default: allowedHosts())
 */
export function createHandler({
  dataDir, recipesDir, queueFile, oembed: lookup = oembed, resolve: resolveVideo = resolveShortVideo,
  hosts = allowedHosts(),
} = {}) {
  const paths = dataPaths(dataDir ?? DATA_ROOT);
  const dirs = { recipesDir: recipesDir ?? paths.recipesDir, queueFile: queueFile ?? paths.queueFile };

  // Serialise queue, recipe and pack writes so concurrent requests can't drop entries or race on an id.
  let lock = Promise.resolve();
  const withLock = (fn) => (lock = lock.then(fn, fn));

  async function queueRequest(req, res) {
    const body = await readBody(req);
    const parsed = parseVideoUrl(body?.url, { allowWeb: body?.allowWeb === true });
    const video = await resolveVideo(parsed);
    if (!video) return json(res, 400, { error: isInstagramShare(body?.url) ? INSTAGRAM_SHARE : BAD_LINK });
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const meta = (lookup ? await lookup(video) : null) ?? {};
    return withLock(async () => {
      const { recipes } = await loadRecipes(dirs.recipesDir);
      // A short link that resolves now may be stored unresolved, from a try when its provider did not answer: the
      // link as pasted counts as well as the video it resolved to.
      const keys = new Set([videoKey(video), videoKey(parsed)]);
      const existing = recipes.find((r) => keys.has(videoKey(r.video)));
      if (existing) return json(res, 409, { error: 'Already in the bank.', recipeId: existing.id });
      const queue = await loadQueue(dirs.queueFile);
      if (queue.some((q) => keys.has(videoKey(q.video)))) return json(res, 409, { error: 'Already waiting for analysis.' });
      const entry = {
        id: randomUUID(),
        video,
        title: meta.title ?? null,
        creator: meta.creator ?? null,
        creatorUrl: meta.creatorUrl ?? null,
        note: note || null,
        addedAt: new Date().toISOString(),
        addedBy: 'dashboard',
        status: 'queued',
      };
      queue.push(entry);
      await saveQueue(dirs.queueFile, queue);
      return json(res, 201, { entry });
    });
  }

  // Creates (id = null) or replaces (id = the file to replace) a recipe file. Shared by POST and PUT.
  async function saveRecipe(res, body, id) {
    let problems;
    try {
      problems = validateRecipe(body, id ?? undefined);
    } catch {
      problems = [MALFORMED_LIST];
    }
    // These shapes used to throw inside validateRecipe. The 400 still names that one problem.
    if (contractThrows(body)) problems = [MALFORMED_LIST];
    // Packs refuse prototype keys, so a recipe holding one could be saved but never shared.
    const forbidden = body && typeof body === 'object' ? forbiddenKey(body) : null;
    if (forbidden) problems = [...problems, `the recipe contains ${forbidden}`];
    // The schema repeats the contract's rules, so, as in `npm run validate`, it is only asked once the contract passes.
    if (!problems.length) problems = schemaProblems(body);
    return withLock(async () => {
      const files = new Set(await recipeFiles(dirs.recipesDir));
      if (id && !files.has(`${id}.json`)) return json(res, 404, { error: 'No recipe with that id.' });
      if (problems.length) return json(res, 400, { error: 'The recipe does not match the contract.', problems });
      const key = videoKey(body.video);
      const { recipes } = await loadRecipes(dirs.recipesDir);
      // A POST of exactly the recipe already on disk (same id, video and content, compared as the JSON the server
      // writes) is a retry of a save whose queue write failed: it leaves the file as it is and finishes the cleanup
      // (200, nothing created). Any other recipe with that id, a changed copy included, is a duplicate.
      let retried = null;
      if (!id && files.has(`${body.id}.json`)) {
        const posted = JSON.stringify(body);
        retried = recipes.find((r) => r.id === body.id && JSON.stringify(r) === posted) ?? null;
        if (!retried) return json(res, 409, { error: `A recipe with the id "${body.id}" already exists.`, recipeId: body.id });
      }
      const other = recipes.find((r) => r.id !== body.id && videoKey(r.video) === key);
      if (other) return json(res, 409, { error: 'That video is already in the bank.', recipeId: other.id });

      if (!retried) {
        const file = join(dirs.recipesDir, `${body.id}.json`);
        try {
          if (id) {
            await writeJsonAtomic(file, body);
          } else {
            // The check above only covers this server's requests. createFileOnce never replaces a file another writer
            // (an analysis agent) created since, as a rename would.
            await mkdir(dirs.recipesDir, { recursive: true });
            await createFileOnce(file, JSON.stringify(body, null, 2) + '\n');
          }
        } catch (e) {
          if (e.code === 'EEXIST') return json(res, 409, { error: `A recipe with the id "${body.id}" already exists.`, recipeId: body.id });
          if (e.code !== 'ENAMETOOLONG') throw e;
          return json(res, 400, { error: 'The recipe does not match the contract.', problems: ['id is too long for a file name'] });
        }
      }

      // The recipe file now exists, so its queue entry is done: remove it.
      const queue = await loadQueue(dirs.queueFile);
      const next = queue.filter((q) => videoKey(q.video) !== key);
      const dequeued = queue.filter((q) => videoKey(q.video) === key).map((q) => q.id);
      if (dequeued.length) await saveQueue(dirs.queueFile, next);
      return json(res, id || retried ? 200 : 201, { recipe: retried ?? body, dequeued });
    });
  }

  // POST /api/packs/import { pack, include?: [position, …] }. `pack` is the pack JSON text or a parsed pack;
  // readPack applies the size limit to it before any link is rewritten. Plans the import against the
  // recipes on disk right now (never trusting a plan from the browser) and only creates new
  // files: createFileOnce fails instead of overwriting, even if a file appeared meanwhile, and
  // never leaves half a file behind.
  async function importPack(res, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.pack == null) {
      return json(res, 400, { error: 'Send JSON: { "pack": <recipe pack>, "include": [positions] }.' });
    }
    const { include } = body;
    if (include != null && !(Array.isArray(include) && include.every(Number.isInteger))) {
      return json(res, 400, { error: '"include" must be a list of recipe positions in the pack.' });
    }
    const read = readPack(body.pack, { check: schemaProblems });
    if (!read.ok) return json(res, 400, { error: read.errors[0], errors: read.errors });
    return withLock(async () => {
      const { recipes, invalid } = await loadRecipes(dirs.recipesDir);
      const taken = invalid.map((i) => ({ id: i.file.slice(0, -5) }));
      const plan = planImport(read, [...recipes, ...taken]);
      const { files, skipped } = applyImport(plan, include ? { include } : {});
      const created = [];
      if (files.length) await mkdir(dirs.recipesDir, { recursive: true });
      for (const f of files) {
        if (!SLUG.test(f.id)) {
          skipped.push({ index: f.index, id: f.id, reason: 'not a valid id' });
          continue;
        }
        try {
          await createFileOnce(join(dirs.recipesDir, `${f.id}.json`), f.contents);
          created.push(f.id);
        } catch (e) {
          // One file that cannot be written (an id too long for the file system, say) must not hide the ones
          // already created: it is reported with the other skipped recipes.
          const reason = e.code === 'EEXIST' ? 'a recipe file with this id already exists'
            : e.code === 'ENAMETOOLONG' ? 'the id is too long for a file name'
              : 'the recipe file could not be written';
          if (e.code !== 'EEXIST') console.error(e);
          skipped.push({ index: f.index, id: f.id, reason });
        }
      }
      skipped.sort((a, b) => a.index - b.index);
      // An imported recipe completes its video's queue entry, as a saved one does. So does a selected recipe whose
      // video is already in the bank, so a retry after a failed queue write finishes the cleanup.
      const keys = new Set(files.filter((f) => created.includes(f.id)).map((f) => videoKey(f.recipe.video)));
      const chosen = include ? new Set(include) : null;
      for (const item of plan.items) {
        if (item.status !== 'duplicate' || !item.inBank || (chosen && !chosen.has(item.index))) continue;
        const entry = read.entries.find((e) => e.index === item.index);
        if (entry?.recipe) keys.add(videoKey(entry.recipe.video));
      }
      let dequeued = [];
      if (keys.size) {
        const queue = await loadQueue(dirs.queueFile);
        dequeued = queue.filter((q) => keys.has(videoKey(q.video))).map((q) => q.id);
        if (dequeued.length) await saveQueue(dirs.queueFile, queue.filter((q) => !keys.has(videoKey(q.video))));
      }
      return json(res, created.length ? 201 : 200, { created, skipped, counts: plan.counts, dequeued });
    });
  }

  async function api(req, res, path) {
    if (READ_METHODS.has(req.method)) {
      const refused = hostRefusal(req.headers ?? {}, { hosts, peer: req.socket?.remoteAddress });
      if (refused) return json(res, refused.status, { error: refused.error });
    } else {
      const refused = writeRefusal(req.headers ?? {}, { hosts, method: req.method, peer: req.socket?.remoteAddress });
      if (refused) return json(res, refused.status, { error: refused.error });
    }
    if (req.method === 'GET' && path === '/api/recipes') {
      return json(res, 200, await loadRecipes(dirs.recipesDir));
    }
    if (req.method === 'POST' && path === '/api/recipes') {
      return saveRecipe(res, await readBody(req, RECIPE_BODY_LIMIT), null);
    }
    const one = path.match(/^\/api\/recipes\/([^/]+)$/);
    if (req.method === 'PUT' && one) {
      let id;
      try {
        id = decodeURIComponent(one[1]);
      } catch {
        id = '';
      }
      if (!SLUG.test(id)) return json(res, 404, { error: 'No recipe with that id.' });
      return saveRecipe(res, await readBody(req, RECIPE_BODY_LIMIT), id);
    }
    if (req.method === 'GET' && path === '/api/queue') {
      const { recipes } = await loadRecipes(dirs.recipesDir);
      const done = new Set(recipes.map((r) => videoKey(r.video)));
      const queue = (await loadQueue(dirs.queueFile)).map((q) => (done.has(videoKey(q.video)) ? { ...q, status: 'done' } : q));
      return json(res, 200, { queue });
    }
    if (req.method === 'POST' && path === '/api/queue') return queueRequest(req, res);
    if (req.method === 'POST' && path === '/api/packs/import') {
      // readBody counts bytes: the pack's byte ceiling, plus room for the { "pack", "include" } wrapper.
      return importPack(res, await readBody(req, MAX_PACK_BYTES + 10_000));
    }
    const del = path.match(/^\/api\/queue\/([\w-]+)$/);
    if (req.method === 'DELETE' && del) {
      return withLock(async () => {
        const queue = await loadQueue(dirs.queueFile);
        const next = queue.filter((q) => q.id !== del[1]);
        if (next.length === queue.length) return json(res, 404, { error: 'Not in the queue.' });
        await saveQueue(dirs.queueFile, next);
        return json(res, 200, { ok: true });
      });
    }
    return json(res, 404, { error: 'Not found' });
  }

  async function serveStatic(res, path) {
    const prefix = path.startsWith('/lib/') ? '/lib/' : '/';
    const base = STATIC[prefix];
    let rel;
    try {
      rel = decodeURIComponent(path.slice(prefix.length)) || 'index.html';
    } catch {
      return json(res, 400, { error: 'Bad path' });
    }
    const file = normalize(join(base, rel));
    if (!file.startsWith(base + sep)) return json(res, 403, { error: 'Forbidden' });
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
        'content-security-policy': FRAME_POLICY,
      });
      res.end(data);
    } catch {
      json(res, 404, { error: 'Not found' });
    }
  }

  return async function handle(req, res) {
    try {
      let pathname;
      try {
        ({ pathname } = new URL(req.url, 'http://localhost'));
      } catch {
        return json(res, 400, { error: 'Bad request path' });
      }
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
      return await serveStatic(res, pathname);
    } catch (e) {
      console.error(e);
      // A body cut off at the size limit leaves unread bytes on the socket: close it rather than let the client reuse it.
      if (e.status === 413) res.setHeader('connection', 'close');
      json(res, e.status ?? 500, { error: e.status ? e.message : folderProblem(e) ?? 'Server error' });
    }
  };
}

/** The HTTP server, not yet listening. Same options as createHandler. */
export function createApp(options = {}) {
  return createServer(createHandler(options));
}

/** The default app (RECIPE_BANK_DIR or this repository, real oEmbed and short-link lookups). */
export const handleRequest = createHandler();
export const server = createServer(handleRequest);

if (isMain(import.meta.url)) {
  startServer(server, { label: 'Recipe Bank', portVar: 'PORT', port: process.env.PORT, defaultPort: 4780 });
}
