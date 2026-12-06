# Status

Updated 2026-12-06. The project agent keeps this file true: what is happening now, what comes next, and what waits on
a decision by the owner. Plans and estimates live in [ROADMAP.md](../ROADMAP.md).

## Now

Recipe Bank is live. On 6 Dec the website went up at https://recipe-bank-site.pages.dev and the read-only dashboard
copy at https://recipe-bank.pages.dev, which the website's Live demo button opens. Both were deployed from `main` at
542f36d. A headless browser with the real three.js download saw the 3D mark go live at 1280 and 390 pixels, fade out
its poster and land under How it works. That browser draws 3D in software; a look on a real graphics card is still
open.

Rounds 1 and 2 are merged (#3 to #55, the Live demo link #48 included), and so are the follow-up pull requests: review
notes, code-audit fixes and status updates (#60 to #80). On `main`, `npm test` runs 1016 tests: 1014 pass, 0 fail, 1
is skipped without Chrome and 1 is a known to-do (a web page link with a `#fragment`). `npm run validate`,
`npm run build`, the browser smoke test and the website check pass. The website check visits 120 pages and widths
with no findings; the four long table cells at 1280 px were fixed in round 2 (#53).

Fixes merged after 542f36d go live with the next deploy: the hero while three.js downloads, the website check and
staging, the offline switch, checked YouTube and TikTok embed ids, the focus ring on the page, and serving scaling
(thousands commas, two-unit pack sizes, the container word after a bracket). Every amount in `recipes/` scales to the
same text as before these scaling changes.

## Next

1. Redeploy from `main` when the owner wants the fixes live: first the dashboard copy (`npm run deploy`), then the
   website (`npm run site:stage` and the upload of `dist-site/`; steps in
   [site/README.md](../site/README.md#what-a-deploy-needs)).
2. Open the live site once on a real graphics card.
3. Open issues: #42 (scaling: two low cases left, a container word that is also a food and a measure in an each
   bracket), #21 (needs a TikTok or Instagram capture sample to check), and the owner items: canonical video URLs in
   the contract (#14), the notched-phone inset (#20) and the hero toggle (#24). Roadmap items still planned: household
   purchase amounts in the dashboard, local prices, queueing from the static copy, and a community list for
   self-hosters.

## Decided

- **6 Dec: the website and the dashboard copy are live** on Cloudflare Pages (the owner's order), deployed from
  542f36d.
- **6 Dec: the website links to the read-only dashboard copy** ("Live demo", #48). The copy is redeployed from `main`
  before or together with the website.
- **6 Dec: rounds 1 and 2 merged** (#3 to #55), each part reviewed by another model family.
- **6 Dec: checks run on the project's own runner outside GitHub.** The GitHub workflow runs only when started by
  hand, so pull requests no longer show a failed check with no run behind it.

## Known gaps

- `thai-chicken-satay-sandwich` is `partial`: the method was not available from the video.
- Local prices and deals have groundwork only; no price source is connected.
