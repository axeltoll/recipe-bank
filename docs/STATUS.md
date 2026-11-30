# Status

Updated 2026-11-30. The project agent keeps this file true: what is happening now, what comes next, and what waits on
a decision by the owner. Plans and estimates live in [ROADMAP.md](../ROADMAP.md).

## Now

Round 1 is approved for merging and is in its last review. It is one line of stacked pull requests on today's `main`,
each based on the one before it. The stack is merged at its tip, so `main` never holds one part without the parts above
it that fix it.

| PR | Part |
|---|---|
| #3 | Recipe contract, more platforms (Facebook, Pinterest, X, web pages), JSON Schema, migration, recipe packs |
| #4 | Week plan and combined shopping list, Without / tag / nutrition filters, serving scaling, household profile, food budget, purchase amounts, local-prices groundwork, editor logic |
| #5 | Server API (recipe editor, pack import, write checks), static build, the self-hosted Recipe Agent |
| #6 | Dashboard feature modules (`public/features/`) |
| #7 | Dashboard redesign and design contract (`public/`, `docs/design/`) |
| #8 | Browser smoke test, device check at five widths, GitHub Actions CI |
| #9 | Public website: landing page (`site/`) |
| #10 | Public website: docs pages |
| #11 | README, CLAUDE.md, ROADMAP and changelog |
| #13 | Fixes from the whole-tree review |
| #35 | Probe tests and the bugs they found |
| #37 | Tests for behaviour that had none |
| #38 | Dashboard fixes: late results, Add video cancel, not-scaled marks, filter focus |
| #39 | Documentation corrections |
| #40 | Scaling and validator fixes |
| on top | The website, ready to publish: browser check, staging, publishing settings |

On 30 Nov the whole stack was brought up to date with `main`, which had gained four recipes. The new pho recipe now uses
the existing `coriander` key, and its other ingredients have shopping-list aisles. At the tip, `npm test` runs 837
tests: 835 pass, 0 fail. `npm run validate` and `npm run build` pass. The browser smoke test passes against the live
server and the static build. Every part is reviewed by a model from a different family from the one that wrote it.
The findings of the latest round are fixed with regression tests or filed as issues.

The website check (`npm run site:check`) visits every page at five widths in both themes. It finds no sideways scroll,
no unpainted edges and no console errors. The open findings are four table cells at 1280 px whose lines run long.

## Next

1. Merge the stack at its tip.
2. Publish the website on Cloudflare Pages at https://recipe-bank-site.pages.dev: `npm run site:stage`, then upload
   `dist-site/`. The steps are in [site/README.md](../site/README.md#what-a-deploy-needs).
3. After the first deploy, open the live site once: check the 3D mark with the real three.js download on a real
   graphics card. The automated check covered only its fallback poster and a local copy.
4. Round 2: the open issues (#14 to #34, #36, #41 to #43), the four wide table cells, and the roadmap items still
   planned.

## Waiting on a decision

- **Whether the website links to a public copy of the dashboard.** Until that is decided, the website shows the
  project and its documentation, and links only to GitHub and the recipe videos.
- **GitHub Actions jobs are not starting for this repository**, so each pull request shows a failed check with no
  run behind it. The same suite runs locally on every change until that is resolved.

## Known gaps

- `thai-chicken-satay-sandwich` is `partial`: the method was not available from the video.
- Local prices and deals have groundwork only; no price source is connected.
