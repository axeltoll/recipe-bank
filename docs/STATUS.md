# Status

Updated 2026-12-06. The project agent keeps this file true: what is happening now, what comes next, and what waits on
a decision by the owner. Plans and estimates live in [ROADMAP.md](../ROADMAP.md).

## Now

Rounds 1 and 2 are merged into `main`. Round 1 (the stack #3 to #44) was merged at its tip on 6 Dec. Round 2 (#45 to
#55) and the website's Live demo link (#48) followed the same day. On `main`, `npm test` runs 932 tests: 930 pass,
0 fail. `npm run validate` and `npm run build` pass. Every part was reviewed by a model from a different family from
the one that wrote it.

Open pull requests, each reviewed before it merges:

| PR | What |
|---|---|
| #62 | `npm run smoke` failed at the first home page wait since #54; this fixes it |
| #60, #61, #63, #64 | The review notes in #56, #58 and #59: scaling edge cases, Instagram id rules, the nutrition filter, a retried recipe save, pack import messages, the offline switch, test helpers and browser scripts |
| #65, #66 | Fixes from a code audit of `main`: a race in the queue helper that could empty `data/queue.json`, duplicate queue ids in the validator, scripts started through a symlink, and the website hero while three.js is loading (#66 builds on #64) |

## Next

1. Merge #60 to #66 after their reviews, then the remaining website-check and staging notes (a check that fails on
   requests to unexpected hosts, staging that refuses files out of sync with `site/data/`).
2. When the owner orders it, publish the website on Cloudflare Pages at https://recipe-bank-site.pages.dev
   (`npm run site:stage`, then upload `dist-site/`; the steps are in
   [site/README.md](../site/README.md#what-a-deploy-needs)), and redeploy the read-only dashboard copy at
   https://recipe-bank.pages.dev from `main` (`npm run deploy`), which the website's Live demo link opens.
3. After the first deploy, open the live site once: check the 3D mark with the real three.js download on a real
   graphics card. The automated check covered only its fallback poster and a local copy.
4. Close the older review issues that round 2 fixed, and keep the rest as small follow-ups.
5. Items that wait on the owner: canonical video URLs in the contract (#14), the notched-phone inset (#20) and the hero
   toggle (#24). Roadmap items still planned: household purchase amounts in the dashboard, local prices, queueing from
   the static copy, and a community list for self-hosters.

## Decided

- **6 Dec: the website links to the read-only dashboard copy** ("Live demo", #48). The copy is redeployed from `main`
  before or together with the website.
- **6 Dec: rounds 1 and 2 merged** (#3 to #55), each part reviewed by another model family.
- **6 Dec: checks run on the project's own runner outside GitHub.** The GitHub workflow runs only when started by
  hand, so pull requests no longer show a failed check with no run behind it.

## Known gaps

- `thai-chicken-satay-sandwich` is `partial`: the method was not available from the video.
- Local prices and deals have groundwork only; no price source is connected.
