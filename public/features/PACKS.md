# Recipe packs

Share a few recipes as one file or a link, and import someone else's. No accounts and no
server are needed to share; importing writes files, so it needs the local server or the CLI.

| File | What |
|---|---|
| `lib/pack.mjs` | The logic: export, read, plan, apply, links. Pure, shared by browser, server and CLI. |
| `public/features/packs.mjs` | The panel: `mount(element, options)` → `{ destroy() }`. |
| `public/features/packs.css` | Its styles, scoped to `.rb-packs`; the panel loads it on mount. |
| `server.mjs` | `POST /api/packs/import`. |
| `scripts/pack.mjs` | `export` and `import` from the command line. |

## Pack format

```jsonc
{
  "format": "recipe-bank-pack",   // required, exactly this
  "version": 1,                   // pack format version (not the recipe contract version)
  "title": "Weeknight chicken",
  "exported": "2026-11-11T10:00:00.000Z",
  "recipes": [ /* complete recipe files, as in recipes/<id>.json */ ]
}
```

Each recipe keeps its own `schema` field (missing means 1); `readPack` runs it through
`lib/migrate.mjs` before checking it with `validateRecipe`. `readPack(input, { check })` and
`packFromLink(link, { check })` take an optional extra check, `(recipe) => [problem, …]`: the server and the CLI
pass `schemaProblems` (`server.mjs`), the JSON Schema rules `npm run validate` applies on top of the contract (a
handle starts with `@`, `serves` is text, nutrition numbers are numbers). A recipe that fails it is `invalid`, so an
import never adds a file that makes the bank fail its own check. The browser has no copy of the schema, so its
preview can list such a recipe as new; the server then reports it as not imported, with the reason.

## Mounting the panel

```js
import { mount } from '/features/packs.mjs';
// mount() adds /features/packs.css to the page once

const panel = mount(document.querySelector('#packs'), {
  recipes: state.recipes,                 // optional; fetched from /api/recipes(.json) when missing
  onImported: (ids) => reloadRecipes(),   // optional; called with the created ids and recipes
});
// later
panel.destroy();
```

| Option | Default | |
|---|---|---|
| `recipes` | fetched | The bank's recipes, for the picker and for duplicate detection. |
| `static` | `<html data-static="1">` | Static copy: shows the plan but no Import button (there is no server to write to). |
| `apiBase` | `''` | Prefix for `/api/…` calls. |
| `fetch` | `window.fetch` | For tests or a wrapped fetch. |
| `readHash` | `true` | Open a `#pack=…` link from `location.hash` on mount and on `hashchange`. |
| `onImported` | none | Called with the list of created recipe ids and those recipes as the server wrote them. |
| `explainDisabled` | none | `rb.explainDisabled` from the dashboard: with nothing ticked, the gray **Import** stays focusable and says "Tick at least one recipe" (or that no recipe in the pack can be imported). Without it, and always while an import runs, the button is natively `disabled`. |
| `copyButton` | none | `(button, text, said) => Promise<copied>`; the dashboard passes `rb.copyButton`. Copy link then reports the copy on the button, and what opening a link allows is a fixed line below it. Without it, the status line and a link field do both. |

The module does not touch the DOM until `mount` is called, so it can be imported in Node
(`test/packs-ui.test.mjs` tests its pure renderers `renderPicker` and `renderPlan`).
`destroy()` removes its markup and every listener it added, including `hashchange`.

**Routing.** Pack links look like `http://127.0.0.1:4780/#pack=<data>`. In the dashboard the
panel lives on `#/packs` ("Share" in the header). `packs-feature.js` catches a `#pack=` hash on
first load and on `hashchange`, replaces it with `#/packs` and opens the pack in the panel
(it mounts the panel with `readHash: false`). On another page, with `readHash` on, the panel
opens such a link by itself.

## What import does

`planImport(pack, existingRecipes)` sorts every recipe in the pack, without writing anything:

| Status | When | Result |
|---|---|---|
| `new` | Video and id are new to the bank | Imported as `recipes/<id>.json` |
| `conflict` | The id is taken by a recipe with a different video | Imported under the first free `<id>-2`, `<id>-3`, … |
| `duplicate` | Same video (`videoKey`) as a recipe in the bank, or earlier in the pack | Skipped |
| `invalid` | Fails the contract (or the `check`), is over 500,000 bytes (counted with its new id after a conflict), or the pack entry is malformed or hostile | Skipped; `problems` says why |

`applyImport(plan, { include } | { exclude })` turns the plan into `{ files, skipped }`
(`files[i]` = `{ id, path, contents }`). The caller writes them and must never overwrite:
the server and the CLI both write with `createFileOnce` (`server.mjs`), which fails if a file
appeared in the meantime. The server always re-plans against the recipes on disk; it never trusts a
plan from the browser.

### `POST /api/packs/import`

```http
POST /api/packs/import
Content-Type: application/json

{ "pack": { …a pack… }, "include": [0, 2] }      // include is optional: default all new/conflict
```

`pack` is a parsed pack or the pack's JSON text. The panel sends the text exactly as the file or link gave it, so the
size limit counts what the user supplied, not the copy with canonical links (a non-ASCII web address grows when it is
percent-encoded).

- `201 { created: [ids], skipped: [{ index, id, reason }], counts, dequeued: [queue ids] }` when something was created,
  `200 { created: [], skipped, counts, dequeued }` when nothing was. `dequeued` lists the queue entries removed
  because their video is now in the bank: the selected recipes that were created, and the selected ones skipped
  because the bank already holds their video (so a retry after a failed queue write finishes the cleanup).
- `400` for a body that is not a usable pack (`error` says why), including one `readPack` refuses because its JSON text is over `MAX_PACK_CHARS` (2,000,000 characters), `415` without a JSON content type, and `413` when the request body is over `MAX_PACK_BYTES + 10_000` bytes. `MAX_PACK_BYTES` is three times `MAX_PACK_CHARS` (6,000,000).
- The JSON content type is required on purpose: it makes browsers send a CORS preflight, which the server never grants, so other websites cannot write recipes through it.

### Command line

```bash
node scripts/pack.mjs export gochujang-chicken-thighs banana-milk --title "Two favourites" --out favourites.recipe-pack.json
node scripts/pack.mjs export --all --out everything.recipe-pack.json
node scripts/pack.mjs export banana-milk --link            # prints http://127.0.0.1:4780/#pack=…
node scripts/pack.mjs import favourites.recipe-pack.json   # dry run: prints the plan
node scripts/pack.mjs import favourites.recipe-pack.json --write
node scripts/pack.mjs import 'http://127.0.0.1:4780/#pack=…'
```

After `--write`, run `npm run validate` and commit the new files. `--write` exits with status 1 when it creates fewer files than the plan lists, including none at all (every recipe already in the bank or invalid), so a script can tell that the bank did not change as planned.

Like the server's import, `--write` then removes the queue entries of the videos now in the bank: the recipes it created, and the ones it skipped because the bank already holds their video, so a rerun finishes a cleanup that failed. It writes `data/queue.json` through `updateQueueFile` in `scripts/queue.mjs`, the lock every queue helper takes, and leaves the file untouched when no entry matches. The server's queue lock lives in its memory, so stop a running dashboard first, as `agent/QUEUE.md` says for the queue helper. If the queue cannot be updated, `--write` says so and exits 1; the recipe files it created stay. A dry run writes nothing.

One recipe may be at most `MAX_RECIPE_BYTES` (500,000 bytes as compact JSON), the most a recipe write to the server accepts, so the editor can always save an imported recipe again. A larger one is `invalid`.

## Links

`packLink(pack, base)` returns `base#pack=<base64url of the pack JSON>` (UTF-8, no padding).
The fragment never reaches a server. The payload is limited to `MAX_LINK_CHARS` (32,000
characters, about three typical recipes); past that `packLink` throws a `PackError` with code
`too-large-for-link` and a message telling the user to download a file instead.
`packFromLink(link)` accepts a full URL, `#pack=…` or `pack=…`, refuses payloads past the same
limit, and reports a damaged link instead of throwing.

## Safety

A pack is untrusted input from someone else.

- **Size:** pack files over `MAX_PACK_CHARS` (2,000,000 characters) and packs with more than `MAX_PACK_RECIPES` (200) recipes are refused; nesting deeper than 32 levels is refused; one recipe over `MAX_RECIPE_BYTES` (500,000 bytes) is invalid.
- **Prototype pollution:** any `__proto__`, `constructor` or `prototype` key, anywhere, is refused (the whole pack if it is in the wrapper, the one recipe if it is inside a recipe). Plans use `Set`/`Map`, never objects keyed by pack data. Only objects created by `readPack` count as read results.
- **Ids and paths:** every file is re-checked with `validateRecipe(recipe, id)` right before it is returned, so its id is a kebab-case slug and the path is always `recipes/<slug>.json`.
- **HTML:** titles and problems keep their text (control and bidi-override characters become spaces, titles are capped at 120 characters). The panel escapes every string with `esc()`; any other renderer must do the same.
- **Video links:** a `video.url` the contract accepts is stored in its canonical form (`parseVideoUrl(url).url`: `youtu.be/<id>` becomes the `youtube.com` form, tracking parameters go), the same form the queue and the editor write.
- **Hostile recipe shapes** (a `null` component, a string where a list belongs) are reported as problems instead of crashing.

## Error codes

`PackError.code`: `empty`, `too-many`, `invalid-recipe`, `duplicate`, `too-large` (export);
`invalid-pack` (apply); `too-large-for-link` (link); `bad-link` (base64url decoding).
