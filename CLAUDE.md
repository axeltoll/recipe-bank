# Recipe Bank

A personal recipe bank. Recipe videos from YouTube (including Shorts), TikTok, Instagram Reels, Facebook, Pinterest, X and explicitly opted-in HTTPS web pages get analyzed into exact ingredients and step-by-step guides, then shown on a local dashboard. The dashboard uses public embeds where supported and original links otherwise, filters recipes by ingredient, plans the week with one shopping list, scales servings, edits recipes, shares recipe packs and queues new videos for analysis. See docs/PLATFORMS.md for the platform contract.

## Run

```bash
npm start          # http://127.0.0.1:4780 (PORT / HOST env to override)
npm run dev        # same, restarts on server/lib changes
npm run validate   # checks every recipes/*.json (contract, then JSON Schema) and data/queue.json; add -- --json for a report
npm test           # node:test: lib/, API on a random port, scripts, static build, dashboard wiring, feature modules, website
npm run build      # read-only static copy in dist/
npm run check      # test, validate and build in one go (CONTRIBUTING.md)
npm run migrate    # dry run; `npm run migrate -- --write` upgrades recipe files to SCHEMA_VERSION (`--stamp` adds "schema")
npm run packs      # export / import recipe packs (scripts/pack.mjs; import is a dry run without --write)
npm run doctor     # optional tools for the Recipe Agent
npm run smoke      # browser smoke test, live and static (needs Chrome; skips without one)
npm run device-check # layout audit of the home page, a recipe, #/plan, #/household, #/packs and #/new at 390, 768, 1280, 1920 and 2560 pixels
npm run ticks-check # browser check of shopping-list ticks and Done in cook mode, real dashboard at 1280 and 390 pixels (needs Chrome; screenshots go to the temp folder)
npm run site       # the public website in site/ on port 4790
npm run site:check # browser check of every website page at five widths, both themes (.smoke/site/)
npm run site:stage # the website's upload folder, dist-site/ (site/README.md)
npm run site:data  # regenerates site/data/showcase.js from the three showcased recipe files
npm run site:sync  # rewrites the website's generated parts after a change to site/data/features.json or site.json
npm run deploy     # builds dist/ and publishes it to Cloudflare Pages with wrangler (fetched by npx): the owner's step
```

No dependencies. Node ≥ 22 (built-in `fetch`, `node:test`, `import.meta.dirname`). `.claude/launch.json` has the `recipe-bank` preview config.

## Layout

| Path | What |
|---|---|
| `recipes/<id>.json` | One file per analyzed recipe. **The data.** The filename must equal `id`. |
| `data/queue.json` | Videos waiting for analysis (`queued` → `analyzing` → removed once the recipe file lands; `failed` if analysis is impossible). `scripts/queue.mjs` also writes `updatedAt` and, for `failed`, `failureReason` (agent/QUEUE.md). |
| `lib/video.mjs` | URL parsing, embed and thumbnail URLs, and the `PLATFORMS` table (ids, labels, embed capability). Shared by the server, validator and browser (served at `/lib/`). |
| `lib/video-resolver.mjs` | Server-only short-link resolution (fb.watch, pin.it, vm/vt.tiktok.com): HEAD requests, at most three same-platform redirects. |
| `lib/recipe.mjs` | Recipe contract (`validateRecipe`, `SCHEMA_VERSION`). The enforced source of truth for the format below. |
| `schema/recipe.schema.json` | JSON Schema (draft 2020-12) of the whole recipe file, optional fields included. `test/schema.test.mjs` keeps it in step with `validateRecipe`; `lib/json-schema.mjs` is the dependency-free validator `npm run validate` uses. |
| `lib/migrate.mjs` | Ordered, pure contract migrations: `migrate(recipe) → { recipe, changes, from, to }`. |
| `lib/filter.mjs` | Search, Has all / Has any, Without, tags and nutrition filters: the one filter implementation (the dashboard reaches it through `lib/catalog.mjs`). Search compares whole words in one singular form on both sides and a table of same-meaning phrases, both in `lib/words.mjs` (whose singular rule `lib/plan.mjs` and `lib/purchase.mjs` share), besides finding a typed word anywhere inside a word. |
| `lib/catalog.mjs`, `lib/format.mjs`, `lib/nav.mjs` | DOM-free dashboard logic: queries and counts, text helpers, route parsing and keyboard maths. |
| `lib/units.mjs` | `spokenUnits(text)`: units as words for a screen reader ("2 tbsp" → "2 tablespoons"); `unitsHtml(text)` is the drawn text plus the hidden words. |
| `lib/press.mjs` | Timing behind the button patterns: the "Copied" flash and one undoable action at a time. Drawn by `public/ui/press.js` (`docs/design/BUTTONS.md`). |
| `lib/hub.mjs` | Registry for feature modules: filters, routes, mount-point and event names. |
| `lib/plan.mjs` | Week plan and the combined shopping list (merged by `key`, grouped by aisle via `AISLE_KEYS`). |
| `lib/saved-copy.mjs` | The saved copy for a weak signal: the first load waits 3 s for the network, then draws what the offline worker stored when offline use is on (stamped `x-rb-saved`) under a "Saved copy from …" line, and offers newer recipes when the network answers (`firstAnswer`, `savedLine`, `sameData`, `lateAction`, `withAdded`, `keepAdded`). `createSaves` keeps the recipes the server confirmed as saved, so a copy from before the save does not hide them. `reload()` and the editor always wait for the network; a reload that gets only the worker's empty stand-in or an older stored copy keeps what is on screen (`answerMarks`, `refuseStandIn`, `keepOnScreen`, `nextLiveAt`), and the editor refuses a stored copy as the recipe on disk. Drawn by `public/ui/saved.js`. |
| `lib/timers.mjs` | Kitchen timers that survive a reload: the list stored under `rb:timers` (each timer as the moment it ends), its limits, two tabs sharing it, and the words for a timer that ended late. Drawn by `public/ui/core.js`. |
| `lib/today.mjs` | Today's meal for Home: `dayOf(date)` (local weekday on the plan's days) and `pickToday(plan, recipes, day)`. Drawn by `public/features/today.mjs` in the `home-top` mount. |
| `lib/scale.mjs` | Serving scaling: whole numbers, fractions, ranges and decimals scale; amounts in words, rates ("per kg") and unstated amounts stay as given. |
| `lib/household.mjs`, `lib/budget.mjs` | Household profile (servings per meal) and food budget (minor-unit money, ISO weeks, CSV). |
| `lib/purchase.mjs` | Purchase amounts and pantry. |
| `lib/prices.mjs` | Price snapshots, no live shop. |
| `lib/draft.mjs` | Recipe editor logic: `emptyDraft`, `draftFromRecipe` / `recipeFromDraft` (round-trip safe, unknown fields kept), `checkDraft`, `slugify`, `parseTimestamp` / `formatTimestamp`. |
| `lib/pack.mjs` | Recipe packs: export, read (untrusted input), plan an import, apply it, links. |
| `server.mjs` | `node:http` server: static `public/` and `/lib/`, plus the JSON API. One factory, `createApp({ dataDir, recipesDir, queueFile, oembed, resolve })`; `server` and `handleRequest` are the default app (the smoke test listens on port 0). |
| `public/` | Dashboard (vanilla ES modules + CSS, light/dark). `app.js` is boot and router; views are in `public/ui/`. Hash routes: `#/`, `#/r/<id>`, `#/q/<queueId>`, plus the feature routes `#/plan`, `#/household`, `#/packs`, `#/new[/<queueId>]`, `#/edit/<id>`. |
| `public/features/` | Self-contained feature modules (`*.mjs`, `mount(el, options)`) and their installers (`*-feature.js`), listed in `features/index.js`. Contract: `docs/design/MOUNT-POINTS.md`; module docs: `INTEGRATION.md`, `HOUSEHOLD.md`, `EDITOR.md`, `PACKS.md`, `PURCHASE.md`. |
| `public/sw.js` | Offline service worker. Off unless the reader turns on the footer switch. |
| `docs/design/` | `DESIGN.md` (tokens, layout contract, states, cook mode, timers), `AUDIT.md` (round 1), `ROUND2.md` (round 2), `MOUNT-POINTS.md`, `BUTTONS.md` (Copied, gray with a reason, Undo). Change `public/styles.css` and `DESIGN.md` together. |
| `docs/ARCHITECTURE.md` | One page: modules, data flow, routes, API. |
| `scripts/validate.mjs` | CLI validator; exits 1 on any problem. Warns about ingredient keys with no shopping-list aisle, and keys or tags with whitespace at either end. |
| `scripts/smoke.mjs`, `scripts/device-check.mjs`, `scripts/ticks-check.mjs`, `scripts/browser/` | Browser checks; their selectors are in `scripts/browser/selectors.mjs`. |
| `site/` | Public website (static home page, docs, changelog). Not the dashboard. `npm run site` previews it on port 4790; `site/README.md` has the rules. Its showcase data (`site/data/showcase.js`) is generated from three recipe files: after editing one of them, run `npm run site:data`, or `npm test` fails. What the site says about a feature comes from `site/data/features.json` (`status`: `shipped`, `next` or `planned`): when a feature merges, change its status there and run `npm run site:sync`, or `npm test` fails. |

API: `GET /api/recipes` → `{recipes, invalid}` · `GET /api/queue` · `POST /api/queue {url, note, allowWeb?}` (web pages require `allowWeb: true`; short links are resolved first; 409 if the video is already a recipe or queued; best-effort oEmbed title) · `DELETE /api/queue/<id>` · `POST /api/packs/import {pack, include?}` → 201 when it created a file, else 200, `{created, skipped, counts, dequeued}` (JSON content type required; creates new recipe files only, never overwrites; duplicates by video are skipped; removes the queue entries for the imported videos, and for selected duplicates already in the bank, and lists their ids in `dequeued`). `RECIPE_BANK_DIR` points the server and scripts at another folder holding `recipes/` and `data/` (tests use a temp one); `npm run build` ignores it and always builds this repository. Every POST and PUT must be sent as `application/json` (415 otherwise; DELETE has no body and is exempt). `hostRefusal` in `server.mjs` answers 403 to an `/api/` read with a Host that fails the Host rule below, and `writeRefusal` answers 403 to a POST, PUT or DELETE with a `Sec-Fetch-Site` other than `same-origin` or `none`, an `Origin` that is not the server's own, a `Host` that is not loopback, not listed in `RECIPE_BANK_HOSTS` and not a non-wildcard `HOST` (`0.0.0.0`, `::` and `[::]` add no name), or a loopback or missing `Host` from another machine. A request with no `Origin` and no `Sec-Fetch-Site` (curl, scripts) is allowed. There is no login: leave `HOST` on `127.0.0.1` unless the network is trusted.

Recipe writes (local server only; the static build stays read-only): `POST /api/recipes <recipe>` creates `recipes/<id>.json` → 201 `{recipe, dequeued}` · `PUT /api/recipes/<id> <recipe>` replaces it → 200. Both need a JSON content type (415 otherwise), run `validateRecipe`, then the JSON Schema (400 `{error, problems}`; schema problems start with `schema:`), refuse a duplicate id or video (409 `{error, recipeId}`; PUT answers 404 for an unknown id; a POST of exactly the recipe already on disk is a retry: it writes nothing, removes the queue entry and answers 200; a changed copy gets 409), write atomically as two-space JSON with a trailing newline, and remove the queue entry for the recipe's video.

## Recipe file contract (for analysis agents)

```jsonc
{
  "schema": 1,                                 // optional; contract version, absent = 1
  "id": "gochujang-chicken-thighs",          // kebab-case, == filename
  "title": "…",
  "status": "analyzed" | "partial",           // partial = a part of the dish has no step (rule 2); gaps[] required
  "video": { "platform": "youtube|tiktok|instagram|facebook|pinterest|x|web", "id": "…", "url": "…" },
  "creator": { "name": "…", "handle": "@…", "url": "…" },   // handle, url optional; url is http(s)
  "uploaded": "YYYY-MM-DD", "analyzed": "YYYY-MM-DD",       // real calendar dates; uploaded optional: omit it when unknown
  "summary": "1–2 plain sentences",
  "serves": "as stated, or null",                           // optional
  "tags": ["lowercase", "…"],                               // may be empty
  "components": [                              // at least one, e.g. Chicken, Pan sauce, To serve
    { "name": "…",                             // name, ingredients[] and steps[] required; the arrays may be empty
      "ingredients": [{ "item": "Skin-on chicken thighs", "key": "chicken",
                        "amount": "2 per person", "basis": "spoken", "note": "optional" }],
      "steps": [{ "text": "…", "t": 17 }] }   // t = seconds into the video (optional)
  ],
  "nutrition": { "per": "sub", "basis": "description", "calories": 517, "protein_g": 43, "carbs_g": 39, "fat_g": 21, "note": "…" },
  "notes": ["…"], "gaps": ["what the video does not say"],
  "source": { "evidence": "what was checked, e.g. YouTube captions + video description (optional)", "quantity_basis": "…" }
}
```

`nutrition`, `notes`, `gaps` (except on `partial`) and `source` are optional too. Outside those, every field not marked optional is required, and required text may not be blank.

`video.id` is null or omitted for explicitly declared HTTPS `web` pages and
unresolved short links. Their full URL is the deduplication key; other sources
use the parsed platform and string ID. See [PLATFORMS.md](docs/PLATFORMS.md).

Rules that matter more than the format:

1. **Never invent amounts.** `amount` is the creator's own words ("4", "1 can", "about 1 cup", "a good amount"). If nothing was said, set `amount: null` and `basis: "unstated"`; the UI shows "amount not given". `basis` is one of `on-screen`, `spoken`, `description` or `unstated`; `amount` is null exactly when `basis` is `unstated`. Vague filler like "some" counts as unstated (`npm run validate` warns about an amount of just "some").
2. **Steps come from the video.** Don't fill missing methods with generic cooking knowledge. **Partial: at least one part that the dish needs has no step that says how to cook or make it.** Missing amounts, heat or times are gaps, not partial. It does not matter why the step is missing: held back, or a video we could not open. Things used ready-made, bought or shown already cooked are no missing part. A partial recipe lists what is missing in `gaps`; a full recipe lists its missing amounts, heat and times there too.
3. **`key` is the shopping-level filter key**: lowercase, singular, what you'd filter by (`chicken`, not `skin-on chicken thighs`; `chicken stock` stays distinct). Reuse existing keys: `npm start`, then the chip list, or `grep -oh '"key": *"[^"]*"' recipes/*.json | sort -u`. A new key also needs an aisle in `AISLE_KEYS` (`lib/plan.mjs`); `npm run validate` warns when one is missing.
4. Add a `t` timestamp to each step where possible. On a YouTube recipe the dashboard turns it into a "play from here" button; other platforms show the time as text.
5. Run `npm run validate` before committing. Once the recipe file exists, remove the matching entry from `data/queue.json`. The dashboard already hides queue entries whose video is in `recipes/`.

The full field reference, optional fields included, is `schema/recipe.schema.json`; `validateRecipe` stays the enforced contract. Some rules are checked only by the JSON Schema step, not by `validateRecipe`: a handle starts with `@`, `serves` is text or null, `nutrition` has `per` and `basis` and its figures are numbers of 0 or more, and an ingredient `note` and the `source` fields are text. The editor checks them too.

## Schema version and migration

`SCHEMA_VERSION` in `lib/recipe.mjs` is the contract version (now 1). A recipe's optional `schema` field says which version it was written for; a missing field means 1, and a file newer than the code is rejected. To change the contract: bump `SCHEMA_VERSION` and the `maximum` of `schema` in the JSON Schema, add one pure step to `MIGRATIONS` in `lib/migrate.mjs`, update `validateRecipe`, the schema and its cross-check table in `test/schema.test.mjs`, then run `npm run migrate` (dry run) and `npm run migrate -- --write`. Written files are re-serialised as 2-space JSON.

## Recipe packs

A pack is one JSON file, `{ format: "recipe-bank-pack", version: 1, title, exported, recipes: [...] }`, or a link that carries it as `#pack=<base64url>` (up to 32,000 characters). Import sorts each recipe into new, conflict (same id, other video: saved as `<id>-2`), duplicate (same video: skipped) or invalid, and only ever creates files. Packs are untrusted: an import (the server and `scripts/pack.mjs`) also applies the JSON Schema, `lib/pack.mjs` caps sizes (one recipe: 500,000 bytes, the most the editor can save) and refuses `__proto__`/`constructor`/`prototype` keys, and every title must still be escaped when shown. Details: `public/features/PACKS.md`.

## Analysis pipeline

For Recipe Agent tasks, start with [agent/RECIPE-AGENT.md](agent/RECIPE-AGENT.md), the shared instructions for every harness. Claude Code notes are in [agent/CLAUDE.md](agent/CLAUDE.md).

1. A video comes in through the dashboard's **Add video** (`data/queue.json`, `status: queued`). The static site can't queue, so it copies a request message instead.
2. An analysis agent captures the video's transcript, captions, description and keyframes into a private research store **outside this repository**. Transcripts, captions and frames are the creators' own content: never commit them here (`evidence/` is git-ignored for that reason).
3. The agent writes `recipes/<id>.json` from that material (rules above), in its own words with the creator credited, runs `npm run validate`, clears the queue entry with `scripts/queue.mjs` (agent/QUEUE.md), and commits if the owner's workflow allows it. A person can do the same in the dashboard's editor (`#/new/<queueId>`).

## Conventions

- Keep it dependency-free unless there's a real need; adding a build step is a decision to raise with the owner first.
- The UI escapes every string from data files and oEmbed (`esc()` in `lib/format.mjs` for the dashboard, `public/features/shared.mjs` for feature modules), because queue titles and packs come from third parties.
- Dashboard logic that needs no DOM goes in `lib/` with a test; `public/ui/` only renders. `test/design.test.mjs` checks the stylesheet tokens, contrast, imports and mount points by reading the files. When a module is added to `public/` or `lib/` and loaded by the dashboard (directly or by a feature), add it to `SHELL` in `public/sw.js`; `test/sw.test.mjs` follows the imports and fails otherwise.
- A feature plugs in through `public/features/index.js` and the `rb` API, never by editing `app.js`. Its CSS custom properties are mapped to the design tokens in the one "feature modules" block of `public/styles.css`. A feature stylesheet holds no colour of its own (a literal only as the last `var()` fallback), never dims text with `opacity`, caps paragraphs with `--measure-text`, and is mobile-first on the contract breakpoints; `test/design-round2.test.mjs` checks this.
- Browser storage only holds conveniences (filters, ingredient checkboxes, week plan, household, budget), each read and write wrapped in try/catch.
