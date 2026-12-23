# Changelog

What changed in each version of Recipe Bank. Built from the work packages' own reports; dates are the day a version
was put together.

## Unreleased

Fixes from the review of 0.2.0, and what was added since.

- **Add video says what it waits for.** The button reads "Checking the link…", "Looking up the title…" or "Adding…",
  whichever fits the link, and keeps its width.
- **You see which page you are on.** A bar marks the current section in the header, besides the pale colour.
- **Gray buttons are readable.** A button that cannot be used has a gray fill and readable words instead of fading.
- **iPhone home-screen icon.** The dashboard added to an iPhone's home screen shows the Recipe Bank icon.
- **Broken recipe files are named.** Home says which recipe files could not be read and why, and the address of such a
  recipe says the same instead of "isn't in the bank".
- **A recipe you just saved stays in the list.** With no network, a reload could show the older stored list without it.
  Now the recipe is put into that list, and the line says so: "Saved copy from 9 December, with 1 recipe saved since."
  A slow answer from before the save, arriving after a newer one, no longer takes the recipe off the screen.
- **Imported recipes stay in the list too.** The same now holds for recipes from a pack when the network goes away right
  after the import.
- **After a save without a network, the page says what is true.** It said the recipe would show after a reload. The
  recipe is there at once; only the rest of the list could not be refreshed.
- **Pages open with their styles.** The buttons on Share, Household and other pages were small for a moment while the
  page's styles were loading.
- **The current section is in view.** On a phone, Share at the end of the header row was cut off, also on its own page.
- **Scaling buttons stay in one row.** On a phone the last button could drop to a line of its own.
- **An update no longer meets a page that is starting.** With offline use on, a new version waits a moment until an open
  page has loaded, and saves every file as the server has it now, not an older one from the browser's own cache.
- **An app update that does not fit says so.** With offline use on and the device out of storage, a line under the
  header asks to free some space and reload. It shows once per session and can be dismissed.
- **The note above the ingredients stays true.** It said that amounts are exactly as the creator gave them, also after
  the recipe was scaled. The scaling control says what was changed; the note explains "amount not given" where a recipe
  has such an amount.
- **Beefy 5-layer burritos.** The nutrition note says that the grams add up to about 542 kcal, not 454. The figures stay
  as the creator gave them.
- **Three amounts scaled right.** `1–1/2 cups` and `1-½ cups` are one and a half cups with any dash; doubled, 3 cups.
  `1 cup and a half` stays in the creator's words. In `2 1-inch-thick steaks` only the 2 scales. A range that goes
  down, such as `3–2 cups`, stays as written.
- **Amounts a cook can measure.** A scaled count, package, spoon or cup reads to the nearest quarter with "about":
  `about 2 cloves`, not `1.95 cloves`, and `about ¾ can`, not `0.65 can`. Weights, volumes, lengths, amounts under 0.2
  and eighths under one cup or spoon (`3/8 cup`) stay exact, and the shopping list still adds the exact numbers. The
  recipe page, cook mode and the lists say the same.
- **The shopping list shows where an amount comes from.** Small text beside the amount says `spoken`, `on screen` or
  `description`, as on the recipe page, and the reason behind a *check* mark is written out. What all sources of an item
  share is said once. The copied list stays as it was.
- **A space around a key or tag does no harm.** A recipe with the key `" pork"` is found by the chip `pork` and hidden by
  Without pork, and there is one chip for both. The validator still warns, and no file is rewritten.
- **"1 hr 30" makes a timer of 1 h 30 min.** A bare number of two digits, 01 to 59, right after the hours is
  read as minutes. One digit (`1 hour 2. Bake`) and a number that counts or measures something else
  (`1 hour 30 meatballs`, `1 hr 350F`) are not.
- **Your number works on the recipe page too.** With a household saved, a recipe such as "7 burritos" can be scaled to
  your household there once you have typed how many it feeds, and the line says `(your number)`. Without a number it
  points to the Plan page. The creator's own serving count always wins.
- **Units are read as words.** A screen reader says "2 tablespoons" where the page shows `2 tbsp`, once, on the recipe
  page, in cook mode and in the shopping list. What is on the screen stays the same.
- **Dates have to exist.** A recipe dated `2026-02-30` or `2026-13-45` is refused, and the editor says so in a plain
  sentence. The recipe format has the same version as before: the field always meant a date.
- **Weak signal.** With offline use on, the first load of the page draws the saved copy of the recipe list when the
  network has not answered after 3 seconds, under the line "Saved copy from 9 December." When the network answers,
  the line goes if nothing changed; otherwise "Newer recipes have arrived." with a Show button, and the list is never
  redrawn under the reader's hands. The worker stamps what it stores with `x-rb-saved`. Saving and reloading still wait
  for the network. The web fonts no longer block drawing. After review: screen readers hear the line, it is not
  printed, a copy saved before the stamp existed still counts as a saved copy, and the worker's empty stand-in is never
  offered as newer recipes, so Show cannot empty the list. A video added or removed while the first answer is still
  under way stays added or removed when Show is pressed, and is no reason to offer newer recipes. A video added on the
  page also stays when an older saved copy is drawn later.
- **Today on Home.** When the week plan has a meal for today (else one for any day), Home starts with a Today card
  that names it, with Start cooking. No dead ends: the header shows the queue count only when something is queued, the
  week plan draws no empty days and no empty shopping list, the budget summary appears once there is something to
  show, and the editor's list of things to fix uses plain words.
- **Amounts for your household.** With a household profile set up, a switch above the shopping list on the Plan page
  shows how much to buy for everyone at the table: amounts are scaled and added up where the units match, amounts
  given only in words stay as words and are flagged, and the pantry (salt, black pepper and cooking oil unless you
  change it) is left out.
- **Recipe editor on a tablet.** No sideways scrolling, also with the browser's text set larger;
  `npm run device-check` measures it.
- **Serving scaling.** More amount shapes from real recipes scale: a number with thousands commas, a pack size with a
  bracket after it, a measure beside an "each", whole garlic bulbs. The gray − says what the recipe makes ("Already
  at 1 large batch").
- **Offline copy.** The worker refreshes the saved app files only while the server ships its own version, so a weak
  signal during an update can no longer leave a new module beside an old one it imports, also when a slow file arrives
  after the update went live. It stores each answer under
  its path without the query string, so a shared link such as `/?fbclid=…` cannot shadow later copies of `/`, and a
  full cache no longer turns a file the network sent into a failed request. The editor no longer takes the worker's
  saved copy for the recipe on disk when it checks for another tab's save. With neither network nor saved copy, the
  first load shows "Couldn't load the recipes" with Try again instead of an empty bank, and a later reload keeps what is
  on screen under the saved-copy line, also when the worker's stored copy is older than what the page last read live.
  A switch-on that fails on a storage error, or online on a device short of storage, says so. The worker also
  keeps the manifest's maskable icon, and `test/sw.test.mjs` checks what `index.html` links to and the manifest's
  icons against its file list.
- **Buttons.** Removing a queued video, a meal, the whole week, ticks, a pantry item or a shop offers Undo for 6
  seconds; a queued video is deleted on the server only after that. Copy buttons say "Copied" on themselves, and show
  the text to copy when the browser blocks the clipboard. A gray button says why it is gray.
- **A tick means "bought for the meals that were planned".** Each planned meal has an id, and the shopping list keeps,
  per ingredient, the meals it was bought for (`rb:shopping-ticks`, replacing `rb:shopping-checked`, which is removed
  once). Planning another meal that needs a ticked ingredient opens it again, also when no list is on the page; a meal
  without it, a meal moved to another day, or a removed meal does not. Clear week and its Undo bring the ticks back
  together. Pressing Done on the last step of cook mode unticks that recipe's ingredients on its recipe page (not the shopping list), with Undo; Exit keeps them.
- **Copied shopping list names the product.** A line whose ingredient says more than its key now starts with the
  product as the creator wrote it, then the amount: `Chicken breasts: 600g, <recipe>`. The household list keeps the
  total first and lists each product that has an amount beneath it, then the ones without; a product with some amounts missing ends its line in `+ amount not given`. The page itself is unchanged.
- **Words on the cards.** "Partial" now means one thing: at least one part of the dish has no step that says how to
  cook or make it, whatever the reason (the same sentence in `CLAUDE.md` and `agent/RECIPE-AGENT.md`); missing amounts,
  heat and times are gaps. The no-bake bars and the smash burgers are full, the naan-rito is partial. The cards use
  British words (yoghurt, chilli, spring onions, coriander, mince), "to taste" and "a little" are amounts, and the tags
  are tidied (high protein by the 30 g rule, tex-mex, no "swedish source"; pad kra pao uses the key `thai basil`).
  The recipe page badge says the same: "Partial recipe: part of the dish has no steps here". Things bought
  or shown already cooked are no missing part. The green bean fries lose the joke in their title. A saved Without
  "basil" no longer hides the pad kra pao, whose key is now `thai basil`.
- **Your number, and buy N (logic).** For a recipe whose servings are not a plain number ("7 burritos"), the household
  list can scale with how many portions the owner says it feeds, kept only in the browser (`rb:serves-estimates`) and
  labelled "(feeds 7, your number)"; the creator's own number always wins. A count or package that is not whole (a
  can, a bag, an egg, a tortilla) says how many to buy once all meals are added up: `about ½ can (buy 1)`. The hint goes
  by the number as shown: `1 can`, never `1 can (buy 2)`.
- **Your number, the form.** In "For your household", under Meals, each planned recipe without a plain serving count
  asks "How many adult portions does this make?", with what the recipe says. Typing 7 and pressing Save or Enter scales its
  amounts and shows "(feeds 7, your number)" in Meals and in the copied list, and every amount scaled with it says
  "your number"; a number above 100, 0 or a word is shown as an error
  at the field and the last good number stays. Forget, or an emptied field, removes it with Undo. A number this browser cannot keep
  says "Not saved". A recipe where a number would scale few amounts says so. Kept only in this browser. A redraw from another tab no longer loses what
  is being typed in this field or in the pantry field.
- **Security.** Recipe files may only carry `http(s)` creator and video links (`validateRecipe`), so a pack with a
  `javascript:` link is reported invalid; the dashboard and the website render every link from data through a
  `safeUrl()` helper, kept in two copies that `test/safe-url.test.mjs` holds the same: `lib/format.mjs` for the
  dashboard and `site/js/showcase-core.js` for the website. The local server refuses a `POST` or `PUT` that is not
  JSON, and any change whose `Sec-Fetch-Site` is anything other than `same-origin` or `none` (so `same-site` and
  `cross-site` both get 403) or whose `Origin` is not its own; a request without either header (curl, scripts) is
  allowed. On every API request, reads included (so a rebinding domain cannot read the collection), it also refuses a
  `Host` that is not a loopback name, not in `RECIPE_BANK_HOSTS` and not the `HOST` it binds to (a wildcard `HOST`,
  `0.0.0.0`, `::` or `[::]`, adds no name), and a loopback or missing `Host` from another machine.
  oEmbed answers keep only plain text and an `http(s)` author link. Another website can no longer show the dashboard
  in a frame (`frame-ancestors 'self'`), so a tool that previews pages inside a frame cannot either.
- **Recipe Agent capture.** Each speech-to-text engine gets its own model flag (`--model_directory` for
  whisper-ctranslate2); captions are fetched in the video's own language only, never every automatic translation;
  the capture-folder guard compares folder identity, not spelling; yt-dlp writes through `-P`; video up to 1080p
  for OCR; every step has a time limit; tools are found only in absolute `PATH` entries; the queue helper's errors
  say what to do. The privacy test skips its git half in a copy without `.git`.
- **First start.** `npm start` and `npm run site` say in one line why they cannot start (port in use, not a port number,
  an address this machine does not have) instead of a stack trace, print an address that opens on this machine also for
  an IPv6 or wildcard `HOST`, and take an empty `HOST` or `PORT` as not set (an empty `HOST` listened on every
  interface). On a Node.js too old to run them, the server and the scripts name the version they need.
  A bank folder that is missing, empty or not writable is named by the scripts and the API, and `npm run migrate` ticks
  a file only once it is written.
- **Platforms.** Short links (`fb.watch`, `pin.it`, `vm.tiktok.com`, `vt.tiktok.com`, `tiktok.com/t/` and
  `facebook.com/share/r|v/`) are stored over `https` without the share query or a trailing slash, each in the form
  `docs/PLATFORMS.md` lists; Pinterest language subdomains, X `/video/1` and `/photo/1` links and trailing-dot hosts
  are understood; web pages need a public host name; `pin.it` links resolve through Pinterest's shortener; X oEmbed
  uses `publish.twitter.com`. Instagram links with the user name first and Pinterest pins with a title slug are
  understood, and a sound page on Instagram is no longer taken for a post. A link from
  Instagram's Share button is refused with what to do instead. One web page pasted twice is one source:
  its key drops a trailing host dot, an empty `?` or `#`, a text fragment and click-tracking pairs (`utm_*`,
  `fbclid`, `gclid`, `msclkid`), and upper-cases escapes; every other parameter and the fragment still count.
- **Browser checks.** Chrome is killed and its profile removed on every way out (crash, unhandled rejection,
  `process.exit()`, a second Ctrl-C); CI actions are pinned to commit SHAs and the tests also run on Node 24.
- **Budget.** Formatters are made once, the currency list works without `Intl.supportedValuesOf` and refuses
  non-money codes, blank CSV lines are skipped, and "this week" is taken from today's date each time the budget is
  drawn (opening the page, a save, a shop), so an open tab moves on at its next redraw; there is no midnight timer.
  An amount may be typed with a decimal comma (`12,50`); `1,250` can mean two things and is refused at its field. A
  shops CSV that a spreadsheet saved with semicolons can be imported, which the strict format did not allow before.
  Saving one form keeps what is typed in the others, and budget and household follow a save in another tab.
- **Search and filters.** "jalapeno" finds jalapeño, commas separate words, and a creator is found by handle. The × on
  a Without, tag or nutrition chip takes out that one condition, not its whole section.
- **Search word forms.** "eggs", "lemons", "buns" and "scallions" find the singular and the other way round, and a few pairs
  mean the same (yogurt and yoghurt, cilantro and coriander, scallion and spring onion, chili and chilli, ground beef
  and minced beef). Whole words only: "peas" does not find peanut, and "olives" does not find olive oil.
- **Add video.** With "It's a web page" ticked, a link that starts with `http://` is answered with "A web page link has
  to start with https://" instead of the advice to tick the box.
- **No answer from the server.** The recipe editor and the packs page now say "Start it with npm start, then try again",
  as the Add dialog does.
- **Pantry and shopping list.** "eggs" in the pantry leaves out the key `egg`. A list that cannot be stored says so.
- **Recipe editor.** A save no longer overwrites a version it has not seen, and what is typed while it runs stays. The
  open video keeps playing while rows change. Problems name the row as the form numbers it, and nutrition figures may
  have a decimal comma.
- **Offline use.** Switching it off also holds for pages that are still open and for other tabs. An update that is cut
  short keeps the recipes already saved, and a new version waits for a running kitchen timer before it reloads.
  The page no longer waits for the web fonts, which left it blank on a weak signal: it starts in a system font.
- **Cook mode and timers.** A timer says which recipe it belongs to when that is not the one on screen, and the arrow
  keys keep working after a control goes away. After a recipe is edited, cook mode opens at a step that skips nothing:
  it may show one again, where it could jump over one before. A running timer stays with its own step; when that step
  is gone it still runs at the foot of cook mode, and rings.
- **Timers survive a reload.** A kitchen timer is saved as the moment it ends, so a reload or a restart of the page
  keeps it running with the right time left. One that ended while the page was closed is told once, without sound
  ("Pasta Bake, step 2: 35 min ended 10 min ago") and stays in the new timer tray in the header until it is tapped or a
  day has passed. Two open tabs share the timers and only one of them rings. At most 20 timers, none more than 7 days
  ahead. The page says that a timer rings only while it is open on the screen.
- **Ticked ingredients.** A tick stays with its ingredient when the recipe is edited; before, it could move to another
  one. An ingredient whose name, amount or note changed has to be ticked again. Ticks made before this version are gone.
- **Accessibility.** A long step in cook mode scrolls with the arrow keys and starts at its first line, also at 400% zoom.
  Tab does not stop on a control under a bar at the bottom. At 320 px a long amount no longer breaks the ingredient's
  name apart. Changing servings updates the control in place, so the new number is announced and the pressed button
  keeps focus. An opened pack is announced in one line; the offline note and the result count only when they change.
  Forced colours mark what is on, and without JavaScript the page says what it needs.
- **Starting and stopping.** The server starts when its folder is reached through a symlink; before, it stopped without
  a word. Closing the terminal stops the tools of a running capture and the browser of a running check.
- **Static build and site stage.** Stray files that sit in `public/`, `lib/` or `site/` are no longer copied into
  `dist/` or `dist-site/`, so neither upload publishes them: dotfiles (`.DS_Store`, `.env`, `._` AppleDouble files,
  editor swap and lock files; `.well-known/` is kept), backups (`name~`, `#name#`, `.bak`, `.orig`, `.rej`, `.swp`,
  `.tmp`), `Thumbs.db` and `desktop.ini`. `npm run site:sync` no longer takes such a file for a page. A symbolic link
  stops the build or the stage, named, instead of being copied as a link to a path on the build machine or left out
  without a word.
- **Capture folder.** The capture script (`scripts/capture.mjs`) refuses a capture folder inside the data folder
  (`RECIPE_BANK_DIR`) or inside any Git repository, so a `git add .` there cannot commit creators' captions, audio or
  frames. This includes a home folder that is itself a Git repository, such as a dotfiles repository: set
  `RECIPE_BANK_CAPTURE_DIR` to a folder outside it. When `RECIPE_BANK_CAPTURE_DIR` is not set and the default capture
  folder would lie inside the data folder, the capture uses the folder beside it, `<data folder>-captures`, and says so.
  The refusal names the repository it found, and the search stops at the folders in `GIT_CEILING_DIRECTORIES`, as in Git.
- **Instagram share links.** A link from Instagram's Share button (`/share/reel/…`, `/share/p/…`) is not accepted: its
  code is not the post's own, so it would be saved as a post that does not exist. Open it and copy the post's address.
- **Saving a new recipe.** `POST /api/recipes` never replaces a recipe file that another writer creates while the save
  runs; it answers 409 with the `recipeId`, as for any duplicate id. Saving also applies the JSON Schema that
  `npm run validate` uses, so the editor cannot save a recipe that would then fail the check.
  Saving works on a disk without hard links (exFAT, a phone's storage), and for a web page whose host name has an
  underscore.
- `npm run check` runs the tests, the validator and the build; `CONTRIBUTING.md` and `.editorconfig` are new.
- **Saved data that cannot be read.** A household, budget, week plan, pantry, set of ticks or "your number" whose saved
  text is cut off is no longer replaced by the next change. The page shows the text, so it can be copied, and a "Start
  again" button that asks first. The notice says that unsaved changes last until you leave the page. A budget or
  household that another tab saved after a failed save here is shown, not replaced.
- **Household and budget, spoken.** Save, Add shop, Remove and Import say what became of the change, and focus stays on
  the button. A CSV with no shops in it says so.
- **Scaling and times.** A written mixed number ("1-1/2 cups"), a spoken one ("1 and a half cups"), a size of one piece
  ("2-inch piece", also with "(5 cm)" behind it) and a range with fractions scale correctly or stay as written, and so
  does a range that runs downwards; a timer reads "1-1/2 hours" as 90 minutes, and a range that starts with "1,5" or
  ".5" gives no timer instead of a wrong one.
- **Recipe editor.** What the server refuses is listed as problems with a button to each field. A file that was deleted
  or renamed meanwhile, changed elsewhere, or left failing the check by another writer is never replaced without
  asking. Videos whose analysis failed are not counted as waiting in the queue, and the Today card moves on at midnight.
- **Recipe contract.** `npm run validate` warns about an amount of just "some" (use `null` and `"unstated"`), and
  `CLAUDE.md` now writes down the rules it already enforced: at least one component, each with ingredient and step
  lists, which fields are optional, and which rules only the JSON Schema checks.

## 0.2.0 (2026-11-11)

Round 1: nine work packages built side by side, then merged into one product.

### New in the dashboard

- **Redesign.** The dashboard was rebuilt to a written design contract (`docs/design/DESIGN.md`): tokens for light and
  dark themes with WCAG AA contrast checked by test, a mobile-first layout at 768 / 1280 / 1920 px, 44 px tap targets,
  a bottom-sheet filter panel on phones and a filter rail on desktop, cook mode (one step at a time, screen kept awake
  where allowed), print styles, reduced motion and keyboard navigation through the recipe grid.
- **Feature mount points.** Features plug in through `public/features/index.js` and the `rb` API
  (`docs/design/MOUNT-POINTS.md`) instead of editing the dashboard.
- **More filters.** *Without* (exact ingredient keys; not an allergy check), tag chips, minimum protein and maximum
  calories for recipes that state their macros.
- **Week plan and one shopping list** (`#/plan`): recipes per day or "any day", one list merged by ingredient key and
  grouped by aisle, every amount in the creator's words. "Add to week" on recipe cards and pages.
- **Serving scaling** on the recipe page: plain numbers, fractions, ranges and decimals scale; words, rates and
  unstated amounts stay as given; scaled amounts are marked.
- **Household and food budget** (`#/household`): an anonymous, device-local household profile with editable portion
  estimates (its servings per meal feed scaling and the week plan), and a weekly or monthly budget with recorded shops,
  spend per meal and per person, history, a chart and CSV import/export.
- **Recipe editor** (`#/new`, `#/new/<queueId>`, `#/edit/<id>`): a form that writes `recipes/<id>.json` through the
  contract, with live problems, reordering, undo and a JSON preview. The static copy offers "Download JSON" instead.
- **Recipe packs** (`#/packs`, "Share"): share recipes as a file or a `#pack=` link and import someone else's; nothing
  is overwritten, recipes for a video already in the bank are skipped, and packs are treated as untrusted input.
- **More platforms.** Facebook, Pinterest and X links, short links (fb.watch, pin.it, vm/vt.tiktok.com) resolved on
  the server, and HTTPS web pages after an explicit "it's a web page" tick. Labels come from one platform table.
- **Offline.** An optional service worker keeps the dashboard and recipes available without signal.

### New for people who run it

- **API.** `POST /api/recipes`, `PUT /api/recipes/<id>` and `POST /api/packs/import`, all requiring a JSON content
  type; `RECIPE_BANK_DIR` points the server and scripts at another data folder.
- **Recipe contract.** An optional `schema` version field, `lib/migrate.mjs` and `npm run migrate`, and a JSON Schema
  of the whole file (`schema/recipe.schema.json`) that `npm run validate` also applies; `--json` output.
- **Recipe Agent.** Shared agent instructions (`agent/`), an analysis skill, `npm run doctor`, a private capture
  script that refuses to write inside the repository, a queue helper and `SELF-HOSTING.md`.
- **Browser checks and CI.** `npm run smoke` and `npm run device-check` drive a system Chrome with no dependencies;
  a GitHub Actions workflow runs tests, validation, the build and the smoke check.
- **Website.** A static project website in `site/` (`npm run site`).

### Changed

- One filter implementation (`lib/filter.mjs`) for the dashboard, the feature modules and the tests.
- One server factory (`createApp`) for the dashboard, the tests and the smoke test.
- `recipes/cold-pan-chicken.json`: parsley's "some" is now "amount not given", as the contract's rule on vague filler
  says.

### Not yet verified

No browser has run this version: the browser checks, the device check and a look at every page in both themes are
the first things to do with it.

## 0.1.0

The first version: recipes from YouTube, TikTok and Instagram analyzed into ingredients and steps, a dashboard that
filters by ingredient, a queue for new videos and a read-only static copy.
