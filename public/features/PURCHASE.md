# Purchase amounts for your household

How much chicken, rice or cheese to buy for the week, for the people in the household profile. It builds on the week plan and combined shopping list (`lib/plan.mjs`), serving scaling (`lib/scale.mjs`) and the household profile (`lib/household.mjs`). In the dashboard it is on the Plan page (`#/plan`): once a household profile is saved, a **Creator's amounts / For your household** switch above the shopping list turns it on and off (`public/features/plan-feature.js`, stored as a convenience under `rb:plan-amounts`). Without a household the page shows the plain list and its tip says that setting one up gives the amounts to buy.

| Part | File |
|---|---|
| Logic, pure | `lib/purchase.mjs`: `purchaseList`, `purchaseListText`, `householdLine`, `parseMeasure`, `unitKey`, `normalizePantry`, `planCostEstimate`, `DEFAULT_PANTRY`, `FLAGS`, and for the owner's own serving number `parseEstimate`, `formatEstimate`, `normalizeEstimates`, `setEstimate`, `undoEstimate`, `pruneEstimates`, `needsServesEstimate`, `scalableAmounts`, `estimateChangesLittle`, `feedsLabel` |
| UI | the purchase option of `public/features/shopping-list.mjs` (`mount(el, { household: true })`) |
| On the Plan page | `public/features/plan-feature.js` (the switch above the list; `update({ household })`) |
| Tests | `test/purchase.test.mjs`, `test/estimates.test.mjs`, `test/purchase-ui.test.mjs`, `test/estimates-ui.test.mjs`, the `#/plan` tests in `test/feature-installers.test.mjs` |
| Prices groundwork | `lib/prices.mjs`, `test/prices.test.mjs`, [docs/PRICES.md](../../docs/PRICES.md) |

## In the dashboard

```js
import { mount } from '/features/shopping-list.mjs';

// Same module and the same week plan as the plain shopping list, with purchase amounts on top.
const shop = mount(document.querySelector('#shop'), { recipes: state.recipes, household: true });
// Switch back to the creator-amounts view at any time:
shop.update({ household: false });
```

With `household: true` the module:

- reads the household profile the household module saved (`recipe-bank:household`) and re-renders on its `recipe-bank:household-change` event and on `storage` events from other tabs. Pass `profile` to use a fixed profile instead (then the events are ignored; the same goes for `update({ profile })`, and `update({ profile: null })` follows the household again);
- shows "For 2 adults, 1 child aged 6-10 (2.6 servings per meal)" above the list;
- shows, per ingredient, the amount to buy, a **check** badge when part of it could not be scaled, and under it every creator amount it came from (`800g → 520g`, or the creator's words);
- says where an amount comes from in small muted text, in the recipe page's words (`spoken`, `on screen`, `description`; `BASIS_SHORT` in `lib/format.mjs`), and why it is marked *check*: once beside the total when every source shares it, else on each source's line. The plain list names the source too. The copied text leaves the source out;
- lists recipes that were not scaled and why ("Not scaled: Banana milk (servings not stated, shown as written)"), and asks how many adult portions they make (see *Your number* below);
- leaves the **pantry** out and says so: "Left out: you have these: salt, black pepper." The pantry is editable in place (remove a chip, add keys, reset to the default) and stored under `rb:pantry` (default `salt`, `black pepper`, `cooking oil`); every read and write is in try/catch, the list says once when a change was not kept, and an emptied pantry stays empty. With the `undoToast` option, removing a chip and the reset can be undone; keys added since are kept;
- copies the purchase list as text (grouped by aisle, flags spelled out; each line names the product when the item says more than the key: one product is `- chicken: 620 g (Chicken breasts)`, several are the total followed by one indented line per product that has an amount, then `amount not given: …`; a product with some amounts given and some not ends its line in `+ amount not given`, as in `Light butter: 100 g + amount not given`; with creator sources on, each source line starts with its product) and has a **Print** button; the print stylesheet hides the buttons and the pantry editor.

Without the option nothing changes: the module renders and copies the plain shopping list, and it does not read the household or pantry keys (`test/purchase-ui.test.mjs` checks this).

Extra options: `profile`, `pantry` (initial list), `householdKey`, `pantryKey`, `estimatesKey`, `announce(text)`. Extra controller methods: `getPurchase()` (the `purchaseList()` result, `null` when the option is off), `getPantry()`, `setPantry(keys)`, `getEstimates()`, `setServesEstimate(recipeId, value)`. Extra events: `rb:pantry-change`, `detail: { pantry }`; `rb:serves-estimates-change`, `detail: { estimates }`. Checkboxes share `rb:shopping-ticks` with the plain list, because both are keyed by ingredient key. Added lines in the module and its stylesheet are marked `purchase option`.

## How amounts are worked out

`purchaseList(plan, recipes, profile, { pantry, aisles, servesOverride })`:

1. **Servings.** The household's servings per meal come from `servingsPerMeal(profile)` (age factors and portion size already applied). A recipe is scaled by *servings per meal ÷ what it serves × times planned*. Only a plain number of servings counts: `"4"`, `"4 servings"`, `"10 bowls"`. Not scaled, and flagged:
   - `serves: null`: *servings not stated, shown as written*;
   - a rate or two numbers (`"2 thighs per person"`, `"2 large or 4 smaller"`): *servings not a plain number*;
   - items rather than servings (`"12 nuggets"`, `"9 rolls"`, `"7 burritos"`): *recipe makes items, not servings*. How many nuggets one person eats is not ours to guess. The owner may type how many adult portions the recipe feeds ("feeds 7"); see *Your number* below. The caller passes it as `servesOverride: { 'air-fried-chicken-nuggets': 4 }`; nothing fills it in automatically.
2. **Reading an amount.** `parseMeasure` reads one number or range and a unit: `800g`, `1.5dl`, `1,5 dl`, `1 1/2 cups`, `1½ cups`, `¾ tbsp`, `2–3 cloves`, `2 to 3 cloves`, `about 1 cup` (kept as *about*), `½ cup (about 110 g)` (text in brackets is ignored), `Juice of 1/2 lime` (½ lime), `1 large`, `2 whole garlic bulbs`. Everything else keeps the creator's words.
3. **Adding up.** Amounts with the same unit are added. Exact metric relations are used: g and kg, ml/cl/dl/l, oz and lb. Nothing else is converted, so grams and cups, spoons and millilitres, and `1 large` and `2` stay separate parts of one line: `rice: 1½ cups + 200 g`. A total is shown in the largest unit a creator used that it reaches, and grams and millilitres move up to kg and l at 1000: `800g` twice plus `1 kg` reads `2.6 kg`.
4. **Flags.** A source amount that could not be scaled is shown as written, after the totals (`chicken: 520 g + 2 per person`), and the line is flagged with one of `FLAGS`: `words` (*given in words*), `unparsed` (*could not read the amount*, e.g. `1/0 cup`), `per-unit` (*given per person or per item*; a rate already follows the servings), `unstated` (*amount not given*), `serves-unstated`, `serves-unclear`, `serves-items`. An amount that scales but has two measures or a pack size (`200g / 2dl`, `2 x 400g tins`) is scaled as text (`100g / 1dl`) and kept apart, without a flag.
5. **Pantry.** Keys in `pantry` are removed and listed in `leftOut`. Singular and plural are the same thing: `eggs` leaves out `egg`. It is all or nothing: the pantry holds no amounts, so do not add a thing you have only part of.

The result keeps everything the UI needs to show where a number came from:

```js
{
  servings: 2.6, household: '2 adults, 1 child aged 6-10', people: 3, meals: 4,
  recipes: [{ id, title, times, days, serves, servesCount, factor, flag, estimate }],
  groups: [{ aisle, label, items: [{
    key: 'chicken', amount: '520 g + 2 per person', flags: ['serves-unstated'], flagged: true,
    parts: [{ kind: 'total', unit: 'g', lo: 520, hi: 520, approx: false, text: '520 g', sources: [0] },
            { kind: 'text', unit: null, text: '2 per person', flag: 'serves-unstated', sources: [1] }],
    products: [{ name: 'Chicken thighs', product: 'Chicken thighs', amount: '520 g' }],  // per distinct item; product '' when the item adds nothing to the key
    sources: [{ recipeId, title, item, original: '800g', amount: '520g', status: 'added', factor: 0.65, times: 1, … }, …],
  }] }],
  leftOut: ['salt'], itemCount, flaggedCount,
}
```

Amounts are scaled and added up exactly; `parts[].lo` and `hi` keep the exact numbers, and `lib/prices.mjs` works on those. Only what is shown is rounded (`quarters()` in `lib/scale.mjs`, the same rule as the recipe page and cook mode): a scaled count, package, spoon or cup goes to the nearest quarter with "about", so 1.95 cloves read `about 2 cloves` and 0.65 can reads `about ¾ can`. A result that is exact in halves, thirds or quarters gets no "about", nor does an exact eighth under one cup or spoon (`⅜ cup`: a half would be a third too much), an amount under 0.2 stays exact (`0.08 cup`: a quarter would be three times too much), and a range that rounds to one number shows one. An "about" the creator gave is not repeated. Weights and metric volumes are not rounded this way, and neither is a sum in which nothing was scaled.

**buy N**: an amount that is a bare count or a package or item word (`can`, `tin`, `jar`, `packet`, `bag`, `block`, `pot`, `carton`, `bottle`, `tortilla`, `wrap`, `bun`, `egg`, singular or plural) and is not whole as shown, after all meals are added up, gets ` (buy N)` with N rounded up: `about ½ can (buy 1)`, `about 3¼ (buy 4)`. Two recipes with `½ can` each give `1 can` and no hint; 1.01 cans read `about 1 can`, also without one. The hint follows the number shown, so up to an eighth of a can may be missing without a word: 1.11 cans read `about 1 can`. Grams, millilitres, pounds, cups and spoons never get it. It is in the part text, the line's `amount`, the products and the copied text; the pantry and the *check* flag work as before.

## Your number: how many it feeds

A recipe whose `serves` is no plain serving count (`needsServesEstimate(recipe)`: items such as `"7 burritos"`, a rate, or nothing) cannot be scaled. The owner may type how many adult portions it feeds, "feeds 7". It is kept per recipe in this browser only, under `rb:serves-estimates` as `{ "<recipe id>": 7 }`, and never in a recipe file, a pack or a link.

- `parseEstimate(text)`: above 0 and at most 100; `"4"`, `"2.5"` and `"2,5"` are valid, anything else (empty, `0`, `-1`, `lots`, `1e3`, `4 people`, `1,000`) gives `null`. `formatEstimate(n)` writes it back.
- `normalizeEstimates(raw)` is for what is read from storage: it drops invalid numbers and ids that are not safe recipe ids (`__proto__`, `constructor`, `prototype`, spaces, capitals). `setEstimate(estimates, id, value)` returns a new object; an empty or invalid value removes the entry.
- Pass the stored object as `servesOverride`. The recipe is then scaled like any other and its entry in `recipes` has `estimate: true`; `purchaseListText` writes `High-Protein Beefy 5-Layer Burritos (feeds 7, your number)` (`feedsLabel(n)`). **The creator's number always wins:** a recipe that states a plain serving count ignores a stored estimate, which is kept, not deleted.
- Every amount scaled with the reader's number is marked: such a source has `estimate: true` and the item that includes one has `estimate: true` too. The page shows "(your number)" on the source line and "uses your number" beside the item's amount (a quiet word, not the *check* badge); the copied text writes `- beef: 400 g (uses your number)`, marks the product line under it that was scaled with it (`    Chicken thighs: 340 g (your number)`) and, with sources, `    700g, <recipe> (your number)` (`YOURS_ITEM`, `YOURS_SOURCE`). The creator's own numbers carry no mark.
- Words, rates (`1 per roll`, `20 g per roll`) and missing amounts stay as written and flagged *check*; they are the creator's words, so they carry no "your number".
- **On the recipe page** the same number drives *Scale to your household*: `householdFactor(recipe, servings, estimates)` gives `{ factor, estimate }`, with `estimate: null` for the creator's own count, which always wins. The line above the button then says "This recipe feeds 7 (your number)." Without a number there is no button, and a line points to the Plan page, where it is typed. Blocked or damaged storage counts as no number. The page reads the number when it opens.
- `pruneEstimates(estimates, recipeIds)` keeps only the numbers of recipes in the bank.

Example, 2 adults and 2 children aged 6-10 (3.2 portions per meal) and `7 burritos` set to 7: `2 lb` of mince becomes `0.91 lb`, `7` tortillas become `about 3¼ (buy 4)`.

### The form

In the dashboard the number is typed on the Plan page, with **For your household** chosen (so only once a household is saved). Under the *Meals* line, a box "Your number: how many it feeds" has one small form per planned recipe for which `needsServesEstimate` is true; a recipe that states a plain serving count never gets one.

- Each form is labelled with the recipe's title and **How many adult portions does this make?**, and the field is described by what the recipe says ("The recipe says: 7 burritos", or "The recipe doesn’t say how many it makes."). The field is a text field with the decimal keyboard (`inputmode="decimal"`), so a comma works; field and buttons are 44 px targets, and the field's text is at least 16 px so a phone does not zoom.
- When a number would scale few of the recipe's amounts (`estimateChangesLittle`: fewer than 4 and fewer than half of them, as for pho or cold-pan chicken), the form says "Most amounts are not given, so this changes little." and still asks.
- **Save** (or Enter) stores the number, redraws the list with it, keeps focus on that form's Save button and says "High-Protein Beefy 5-Layer Burritos: feeds 7, your number. The list is updated." once through `announce` (on the Plan page, a `role="status"` line beside the list that the list's redraws never replace). *Meals* then shows `(feeds 7, your number)` beside the title, and so does the copied text.
- A number that is not valid (`0`, `101`, `lots`, `4 people`) changes nothing: the field keeps what was typed, gets `aria-invalid` and the error "Type a number above 0 and at most 100, such as 4 or 2.5." under it (`role="alert"`, the error state of DESIGN.md), and focus goes back to the field. The last good number stays. A redraw (another tab, the household) keeps the error at its field without saying it again; it goes when that number is saved, forgotten or set by the page (`setServesEstimate`), when the recipe leaves the plan or now states a serving count, and when the reader comes back from the creator's amounts.
- **Forget**, or saving an empty field, removes the number, with the normal 6 s Undo ("Your number removed: …"). Undo also works after leaving the page; a number typed for the recipe since is kept. Focus goes to that form's Save button, not to the field, which would open a phone's keyboard. With nothing to forget (an empty field, or another tab removed it) focus stays on the field.
- A valid number that storage cannot keep is not announced as saved: an id that cannot be a key gives "Not saved: this recipe cannot keep a number in this browser." At 500 numbers, those of recipes no longer in the bank are dropped first; if all 500 are real recipes, "Not saved: this browser already keeps 500 numbers. Forget one first." Both show as the field error.
- Every title and `serves` text is escaped. Storage is read and written in try/catch: junk is dropped when it is read (`normalizeEstimates`); when storage is blocked or full the number works until the reader leaves the page and the list's notice says so once. Stored text that is not JSON is kept until **Start again** ([INTEGRATION.md](INTEGRATION.md)). A number saved in another tab redraws the list (`storage` event). Ticks do not change when a number does.
- A redraw while a number is being typed (another tab, the plan, the household) keeps the typed text, its selection and focus, even when another tab stored a different number for that recipe (`keepFocusedField`). A focused field the reader did not change takes the newer number, so Enter never writes a stale one back.
- The form is not printed.

## Cost estimate (from the food budget)

`planCostEstimate(purchase, summary)` multiplies the food budget's recorded spend per meal (`summary().perMealMinor` in `lib/budget.mjs`) by the number of planned meals, and divides by the head count for a per-person figure, the same way the budget counts people. It returns `null` until the budget has recorded shops with meal counts. It is a rough figure from past spending, not a price for this list; per-item prices are what `lib/prices.mjs` prepares for.

## What a tick means

A tick means "bought for the meals that were planned". Every planned meal has an `id` (made when it is added; a meal planned before ids counts as `<recipe>|<day>`, and the id travels with the meal when it moves to another day). `rb:shopping-ticks` keeps, per ingredient key, the ids of the meals it was bought for: `{ "chicken": ["k3x9ab", "k3xa0c"] }`. A key shows as ticked while every planned meal that needs it is in its list and at least one meal needs it (`tickedKeys` in `lib/plan.mjs`). Nothing has to untick anything when the plan changes, so it works when "Add to week" is pressed with no list on the page, and from another tab.

| Case | Chicken |
|---|---|
| A meal with that key is added, also the same recipe a second time | open |
| A meal without it is added; a meal moves to another day | stays ticked |
| One of two bought meals is removed | stays ticked |
| Meal A (bought) removed, meal B with chicken added | open (the safe side) |
| Clear week, then Undo, also when something was planned in between | ticked again for the old meals; open if a new one needs it |
| Clear week, plan the same recipe again | open |
| Recipe edited: ingredient added | that key is open |
| Recipe edited: amount changed; household or servings changed | stays ticked |
| New week without Clear week | stays ticked: the plan has no date. "Untick all" is for this |

Unticking takes away only what was ticked for the meals on that list, one box or "Untick all", so another tab's meal and a cleared week keep their ticks; the Undo of "Untick all" puts exactly those back, next to what was ticked since. Ids that are neither in the plan nor seen in this visit stay too, because they can be another tab's meals or a cleared week whose Undo is still open; past 200 of them the oldest are dropped when a tick is written. The old `rb:shopping-checked` (bare keys, nothing about meals) is removed once and ticks start empty. An old cached app version drops the ids when it writes the plan: ticks are open then, the safe side. On the recipe page, **Done** on the last step of cook mode clears that recipe's ingredient ticks and offers Undo (`openCook(…, { onDone })`); Exit, Escape and the browser's Back (a route change) keep them. These are the recipe page's own ticks, not the shopping list's.
