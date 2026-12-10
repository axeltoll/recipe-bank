# Button interactions

Status: **the owner approved P1 on 10 Dec 2026** (Copied, gray with a reason, Undo). P2 and P3 are not
approved: no code for them until the owner asks.

A review of 14 button interaction patterns (spinner then check, hold to fill, slide to confirm, shake on error, heart
pop, grows to screen, "Copied", disabled with a reason, plus menu, bouncy switch, frosted glass, undo instead of
confirm, real progress, haptics) against this app's real controls. Each pattern goes only where it removes a real risk
or a real doubt; the rest are skipped with a reason. An earlier outside proposal assumed features this app does not
have (accounts, favourites, photo uploads, importing a recipe from a link); those placements are dropped here.

## 1. What the app has today

- **Stack:** vanilla ES modules, no framework, no build step, no dependencies (`public/`, `public/features/`), one
  stylesheet with design tokens (`public/styles.css`, [DESIGN.md](DESIGN.md)). The website (`site/`) is separate
  static HTML and JS. Targets: phone (390 px), tablet, desktop and wide screens; the browser only (no Electron, no
  native app).
- **Already in place:** a toast (`#toast`, `role="status"`) and other live regions; motion tokens `--dur-1` 120 ms,
  `--dur-2` 200 ms, `--dur-3` 320 ms and `--ease`; buttons press to 0.98; a global `prefers-reduced-motion` rule;
  44 px targets; the "Pending" state (disabled, `aria-busy`, changed label; Add to queue does all three, editor Save
  only disables the button and shows "Saving…" in its status line, pack Import has no `aria-busy`); one-level Undo for removals inside the
  recipe editor; `role="switch"` on the offline and keep-screen-on switches; vibration when a kitchen timer ends.
- **No double writes today:** Add to queue, editor Save and pack Import each lock the button before the request, and
  the server refuses or deduplicates a repeat (409 for a queued video, an identical recipe POST is a retry, pack
  import never overwrites). No idempotency key is needed.

### Controls that matter, and their gaps

| Screen | Control | What it does | Gap |
|---|---|---|---|
| Header, Add dialog | Add to queue (`public/ui/add.js`) | POST `/api/queue`; resolves a short link (up to 3 s), then looks up the title (up to 5 s) | Only "Adding…" for up to ~8 s; no success mark on the button. Cancel deliberately abandons the attempt (the request runs on, but a late answer no longer closes a dialog opened since) |
| Home, queue page | Remove (queue entry) (`ui/core.js` `removeQueued`) | DELETE `/api/queue/<id>`: the note and time added are lost | No confirm, no undo, no success message |
| Plan | Clear week, Remove (meal), Untick all, pantry Reset and ✕ (`week-plan.mjs`, `shopping-list.mjs`) | Local changes | No undo; one tap loses the week |
| Recipe page | Untick all (`ui/recipe.js`) | Local | No undo |
| Household | Remove (shop), Import shops (`budget.mjs`) | Local | No undo |
| Editor | Remove nutrition (`recipe-editor.mjs`) | Local | Not covered by the editor's Undo, unlike every other removal |
| Recipe, home, queue, Add dialog | Copy list, Copy request (`ui/core.js` `copy`) | Clipboard | Success is a toast away from the button; failure opens `window.prompt` |
| Plan | Copy list (`shopping-list.mjs`) | Clipboard | Label changes to "Copied" for 2 s but nothing is announced |
| Packs, editor, website docs and showcase | Copy link, Copy JSON, Copy | Clipboard | Each reports differently; the website's "Copied." never clears |
| Recipe page | Scaler "Fewer" at 1 serving (`scale.mjs`) | — | Native `disabled`, no reason. Separately, the whole control is redrawn on each press (`public/features/scale.mjs`), so the pressed button loses focus |
| Home | Clear all (filters) (`ui/home.js`) | — | Native `disabled` when nothing is filtered, no reason |
| Editor | ▶ play from step (`recipe-editor.mjs`) | — | Native `disabled` without a valid time, no reason |
| Packs | Import 0 recipes (`packs.mjs`) | — | Native `disabled`, only the label explains |
| Footer | Keep recipes for offline use (`ui/offline.js`) | Registers or removes the offline copy | Flips at once, no pending state until the result line |
| Packs | Import N recipes | POST `/api/packs/import` | "Importing…" but no `aria-busy` (the Pending rule asks for it) |

There are no user photos (cards show YouTube thumbnails or a drawn placeholder), no accounts, no favourites and no
irreversible high-cost action (nothing is paid, published or deployed from the app).

## 2. The 14 patterns, placed

| # | Pattern | Priority | Where | Risk or doubt removed |
|---|---|---|---|---|
| 7 | Says "Copied" | **P1** | Every copy action in the app (recipe Copy list, Copy request, Plan Copy list, packs Copy link, editor Copy JSON) and on the website (docs Copy, showcase Copy shopping list) | One behaviour everywhere: the button itself turns to "✓ Copied" for 1.2 s at a fixed width, one polite announcement, and on a blocked clipboard a selected text box beside the button instead of `window.prompt` |
| 8 | Says why it's gray | **P1** | Scaler "Fewer" at 1 ("Already at 1 serving"), home Clear all ("No filters are on"), editor ▶ ("Add a time like 1:23 to this step"), packs Import with none chosen ("Tick at least one recipe") | `aria-disabled` + `aria-describedby` instead of native `disabled`: the button stays focusable, and a tap shows the reason. The scaler also needs to put focus back on the new Fewer or More button after its redraw; `aria-disabled` alone does not do that |
| 12 | Undo instead of "Are you sure?" | **P1** | Queue Remove; Plan Clear week, meal Remove, Untick all, pantry Reset and ✕; recipe Untick all; household shop Remove and Import shops; editor Remove nutrition (into the existing editor Undo) | One tap no longer loses a week plan or a queued video. A toast with **Undo** for 6 s (paused while hovered or focused; Ctrl+Z / ⌘Z while it shows) |
| 1 | Spinner, then check | **P2** | Add to queue, editor Save, packs Import | Keeps today's lock and "Adding…"; adds a short ✓ on success before the dialog closes or the page moves. Save and Import follow the full Pending rule (`aria-busy` and a changed label on the button). Cancel keeps abandoning the attempt as today. No idempotency key: the server already refuses repeats |
| 13 | Real progress (staged, not a percentage) | **P2** | Add to queue: "Checking the link…", then "Looking up the title…", with seconds elapsed; the offline switch: "Saving N of M files" if the service worker can count them, else a staged label | The 8-second wait says what it is doing. No fake percentage anywhere |
| 10 | Bouncy switch | **P2** | Offline switch, cook mode Keep screen on, the Add dialog's "It's a web page" box (made a real `role="switch"`) | A pending state while the offline copy is saved or removed; a short slide (`--dur-2`); full-row 44 px target (already) |
| 4 | Shake on error | **P3** | Add dialog on an unsupported link; editor Save with problems left | Draws the eye to the error that is already shown inline; off under reduced motion |
| 6 | Grows to screen | **P3** | Home card → recipe page, through the browser's View Transitions where supported, plain cut otherwise | Continuity from the grid to the recipe; nothing breaks without it |
| 14 | Haptics | **P3** | Already on timer end; add a light tap on Undo and on a finished timer in cook mode only, where the device supports `navigator.vibrate` | Feedback with wet hands while cooking; silent elsewhere |
| 2 | Hold to fill | Skip | — | No irreversible high-cost action in the app; removals get Undo instead |
| 3 | Slide to confirm | Skip | — | Same reason |
| 5 | Heart pop | Skip | — | There are no favourites or likes; "Add to week" already confirms with a toast |
| 9 | Plus menu | Skip | — | Only two create actions (Add video, New recipe), both visible; a floating button would cover the sticky recipe bar on phones |
| 11 | Frosted glass | Skip | — | No full-bleed photos or video behind controls; the player is an embedded frame and the sticky bars sit over text |

The editor's "Discard your changes?" and "Leave without saving?" confirms stay: unsaved edits cannot be brought back.

## 3. Shared pieces

The owner's other apps share a React component kit; this app has no framework and no build step, so it cannot use that
code. It follows the same contract instead (names, timings, accessibility rules) in plain modules:

- `lib/press.mjs` (DOM-free, tested in Node): the state machines. `pending → done → idle` with a timeout and an error
  exit; the undo queue (one entry per action, a commit function, a 6 s timer that pauses, flush on `pagehide`); the
  copy result (copied, blocked).
- `public/ui/press.js` (DOM): `copyButton(btn, text)`, `pendingButton(btn, run)`, `explainDisabled(btn, reason)`,
  `undoToast(label, { undo, commit })`. It uses the existing `#toast` region and tokens; no new colours. Added to
  `SHELL` in `public/sw.js`. Feature modules get it through `rb` (not by importing `app.js`), like the toast today.
- The website gets the same copy behaviour in `site/js/` (it does not load the dashboard's modules).
- Timings: press 120 ms (`--dur-1`), swap 200 ms (`--dur-2`), "Copied" 1.2 s, undo 6 s, shake ≤ 450 ms. Reduced motion
  keeps every state change and drops the shake, slide and view transition.

**Queue Remove with Undo** needs a choice (question 1 below): the entry disappears at once and the DELETE is sent when
the undo time runs out, or at once when the page is hidden (`fetch` with `keepalive`). No API change.

## 4. Open questions for the owner

P1 is built with the recommended answers to 1 and 2. Question 3 stays open.

1. **Queue Remove:** delay the DELETE until the undo time runs out (recommended, no API change), or add a restore
   endpoint to the server?
2. **Website:** include its copy buttons in the first step (recommended: small, same behaviour), or leave the website
   as it is?
3. **P3 items** (shake, grows to screen, haptics): later, once P1 and P2 are in use, or not at all?

## 5. Test checklist (essentials)

- Unit tests in Node for `lib/press.mjs`: double press while pending, timeout and error exit, undo before and after
  the timer, flush on page hide, a second undoable action while one is open.
- Stand-in DOM tests for each placed control: the reason shows on tap and on focus for each gray button; Copied
  reverts and is announced once; a blocked clipboard shows the text box; Undo restores the plan, the ticks and the shop
  list exactly.
- Queue Remove: Undo keeps the entry on the server; closing the tab during the undo time still removes it.
- Add to queue with a slow server (short link + title lookup): the staged labels show and the button cannot be pressed
  twice.
- Keyboard only: every placed control works without a pointer; Ctrl+Z / ⌘Z undoes while the toast shows.
- `npm run smoke` and `npm run device-check` (390 to 2560 px), and `npm run site:check` for the website part, in
  both themes and with reduced motion.
