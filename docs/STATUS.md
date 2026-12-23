# Status

Updated 2026-12-23. The project agent keeps this file true: what is happening now, what comes next, and what waits on
a decision by the owner. Plans and estimates live in [ROADMAP.md](../ROADMAP.md).

## Now

**10 Dec, merged:** a third round of audits: the scaler (#99, #101, #104), the server and recipe packs (#98, #110) and
keyboard focus in the dashboard (#102). Copy buttons that say Copied, gray buttons that say why, and Undo for removals
(#97, #106 to #109), one key per ingredient (#103), the docs (#105), caption languages (#100) and the review notes on all
of these (#111).

**11 Dec, merged:** #112: ticks, cook steps and timers stay right after a recipe is edited, the budget handles money
amounts and two open tabs, search finds more, a failed offline save leaves nothing half saved, and the filter panel no
longer covers the page title on wide windows. #113: corrections to the recipes, the website's text and the agent guide.
#114: start-up and file errors are readable.

**11 and 12 Dec, merged:** #115: the recipe editor fits a tablet, also with the browser's text set larger, and
`npm run device-check` checks it. #116: no dead ends in the dashboard (no "0 in the queue", no empty budget tiles, no
empty days or empty shopping-list box, plain words in the editor's list of things to fix), and Home starts with a Today
card for the meal planned for today, with Start cooking. On 12 Dec `npm test` on `main` ran 1362 tests: 1361 pass,
0 fail, 1 is skipped; `npm run validate`, the browser smoke test and the device check passed. Not checked: a real
phone, a screen reader, Safari and Firefox.

**12 Dec, merged:** #117: the review notes of #115 and #116 (plain words for a row that cannot be read, the whole typed
time in the list of things to fix, empty days on request, the Today installer in the mount-point list), and this page
says what is online.

**13 Dec, merged:** #120: this page says the website serves `main`. #121: with "Keep recipes for offline use" on and a
weak signal, the first load shows the saved copy of the recipe list after 3 seconds, with the date it was saved. When
the network answers, a changed list is offered with a Show button and never drawn under the reader's hands; saving
and reloading still wait for the network. On #121 `npm test` ran 1380 tests: 0 fail, 1 skipped; `npm run validate`
and the browser smoke test passed. Not checked: a real phone on a real weak signal, and a screen reader.

**14 Dec, merged:** #123: the review notes of #121 (the saved-copy line is announced as a status, it is not printed, and the
offline worker's empty answer is never offered as newer recipes).

**23 Dec, merged:** #118 (search finds singular and plural words and same-meaning phrases), #119 (the copied shopping
list names the product), #122 (kitchen timers survive a reload, with a timer tray in the header) and #124 to #132. With
them:

- a tick on the shopping list means "bought for the meals that were planned", and a recipe without a plain serving
  count can be scaled with your own number;
- one meaning of "Partial", and corrected words, tags and notes on the recipe cards;
- fixes from a fourth round of audits: the offline copy, the editor, packs, scaling, plurals, budget and household,
  accessibility, video links, and the website's pages and showcase;
- saving a recipe applies the JSON Schema, stray files stay out of the static build and the website's upload, and
  capture refuses a folder inside any Git repository.

Later that day: #133 (this page), #134 (scaled counts, cups and spoons go to the nearest quarter, weights and volumes
stay exact; the basis of an amount is in words; timers and dates read right), #135 (Add video says what it waits for,
broken recipe files are named, a recipe just saved stays in the list) and #136 (pages open with their styles, imported
recipes stay in the list, the header row shows where you are).

Merged after the last upload, so not online yet: #137. Once a list is on the screen, only a newer answer from the server
replaces it. That one rule takes the place of the stored list of saved recipes; without a network, a page that is
closed and opened again can lack a recipe saved just before, until the network is back. It also has small fixes to
Share, app updates and scaled amounts.

[CHANGELOG.md](../CHANGELOG.md), Unreleased, has the details.

**Online since 23 Dec** (times in UTC):

- The read-only dashboard copy, https://recipe-bank.pages.dev, serves `main` at 0786e60 since 13:30. Checked there in
  Chrome after that upload: every page, all 24 recipes included, shows the same text and links as that commit; the
  smoke test, the device check, the shopping-list ticks check and a check of the forms that work on a read-only copy (how many
  a recipe feeds, starting again with saved data that cannot be read) pass.
- The website, https://recipe-bank-site.pages.dev, serves cc030cb since 01:32. After the 13:30 upload its pages were
  compared again and show the same text and links as that commit; the website check (120 visits) passed after its own upload.

No file under `site/` has changed since cc030cb, so both addresses have what `main` had at #136. Saving, importing and
queueing need your own server; a read-only copy does not do them. Not checked: a real phone, a screen reader, Safari,
Firefox, and the 3D mark on the live website.

Recipe Bank is live. On 7 Dec the website and the read-only dashboard copy that its Live demo button opens were both
redeployed from `main` at 658f6b2, which put the household amounts, #82 and the 7 Dec audit fixes below online; both
have been redeployed since (see Online above). A headless browser saw the 3D mark go live with the real three.js
download at 1280 and 390 pixels, and on 7 Dec saw the new household switch on the copy's Plan page work at both
widths. That browser draws 3D in software; a look on a real graphics card is still open.

New on 7 Dec: **amounts for your household** (#83, #85). With a household profile set up, a switch above the shopping
list on the Plan page shows how much to buy for everyone at the table, next to the creators' own amounts. The website
lists it as shipped.

Rounds 1 and 2 are merged (#3 to #55, the Live demo link #48 included), and so are the follow-up pull requests: review
notes, code-audit fixes, status updates and the household amounts (#60 to #85). On 8 Dec
`npm test` on `main` ran 1050 tests:
1048 pass, 0 fail, 1 is skipped without Chrome and 1 is a known to-do (a web page link with a `#fragment`).
`npm run validate`, `npm run build`, the browser smoke test and the website check pass. The website check visits 120
pages and widths with no findings.

Also live since the 7 Dec deploy: serving scaling for pack sizes with a bracket after them and
measures beside an "each" (#82). At that deploy every amount in `recipes/` scaled to the same text as before the scaling
changes of #74, #79 and #82; since #134 counts, cups and spoons go to the nearest quarter.

Also on 7 Dec, fixes from a second code audit of the scripts and the website (22 findings checked: 12 fixed, 9 already
fixed, 1 not a bug). In the scripts (#88 to #90): a failed `npm run build` or `npm run site:stage` keeps the previous
output; `npm run validate` and `npm run migrate` report a recipe file with a field the validator cannot print (an
object where text belongs) and go on with the rest; capture takes the newest video download. On the website (#91 to
#93):
clicking the open showcase recipe again keeps the ticked ingredients; a deselected extra ingredient chip leaves the
short list; the copy message lands on the recipe still open; the reading-progress line follows a growing page; the 3D
mark's switch always names the other shape, hover lifts the tiles under the pointer, the mark settles when it pauses,
and it stays sharp after a resize.

## Next

1. Open the live site once on a real graphics card.
2. Open issues: #86 (scaling shapes no recipe uses, fixed in one batch when a recipe needs one), #21 (needs a TikTok
   or Instagram capture sample to check), and the owner items: canonical video URLs in the contract (#14), the
   notched-phone inset (#20) and the hero toggle (#24). Roadmap items still planned: local prices, queueing from the
   static copy, and a community list for self-hosters.

## Decided

- **23 Dec, 13:30 UTC: the dashboard copy is redeployed** from 0786e60 (the owner's OK). The upload printed no
  deployment id, so commit and time identify it. The way back for the copy is the deployment before it, 1a47856f.
- **23 Dec, 01:32 UTC: the dashboard copy and the website are redeployed** from cc030cb (the owner's OK): deployment
  1a47856f for the copy, replaced at 13:30, and 1a3584a0 for the website, which is still online. The way back for the
  website is the deployment before it, f335b74d. The exception of 13 Dec below ends with this deploy.
- **13 Dec: the website is redeployed** from 8f7484b (the owner's OK). Checked after the upload: all 30 shipped files
  are byte for byte the same as in `main`, and an unknown address still answers 404. The dashboard copy was not
  redeployed with it, an exception to the 6 Dec rule below: until 23 Dec, the Live demo button opened the copy of
  4637a1a.
- **7 Dec: the website and the dashboard copy are redeployed** from 658f6b2 (the owner's OK): household amounts listed
  as shipped, #82 and the 7 Dec audit fixes live. A later deploy follows the same steps
  ([site/README.md](../site/README.md#what-a-deploy-needs)).
- **7 Dec: two second-opinion code audits are fixed.** Each finding was checked against `main` first; the pull
  requests list the ones already fixed or wrong, with the reason.
- **7 Dec: scaling reviews block only on real input.** A wrong amount for a recipe in `recipes/`, a case in the
  table test or a shape found in real recipe text blocks a merge; a new invented shape is a note on one follow-up issue
  (#86).
- **7 Dec: the dashboard copy is redeployed** from 3b220af with the household amounts (the owner's OK); the website
  stays at 542f36d until the next deploy.
- **6 Dec: the website and the dashboard copy are live** on Cloudflare Pages (the owner's order), deployed from
  542f36d.
- **6 Dec: the website links to the read-only dashboard copy** ("Live demo", #48). The copy is redeployed from `main`
  before or together with the website.
- **6 Dec: rounds 1 and 2 merged** (#3 to #55), each part reviewed by another model family.
- **6 Dec: checks run on the project's own runner outside GitHub.** The GitHub workflow runs only when started by
  hand, so pull requests no longer show a failed check with no run behind it.

## Known gaps

- `thai-chicken-satay-sandwich` is `partial`: the video could not be opened, so the chicken and the peanut sauce have no steps, and the salad and the sandwich have one step each.
- Local prices and deals have groundwork only; no price source is connected.
