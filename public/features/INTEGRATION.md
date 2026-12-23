# Feature modules: integration guide

Five self-contained UI modules for the dashboard. The dashboard mounts them through small installers listed in `features/index.js` (`filters-feature.js`, `scale-feature.js`, `plan-feature.js`, `today-feature.js`; see section 5 of `docs/design/MOUNT-POINTS.md`), and `public/styles.css` maps their `--rbf-*` properties to the design tokens. They also work on any other page. Each one:

- is a plain ES module with a `mount(element, options)` function that renders into `element` and returns a small controller (`update`, `destroy`, …);
- brings its own small stylesheet: the dashboard's `index.html` links it (in the background, unless Home or a recipe needs it), and on any other page the module adds it (pass `css: false` to skip that and style it yourself);
- takes its colours and spacing from CSS custom properties (below), so it follows whatever theme the page sets;
- keeps its logic in `lib/` (`plan.mjs`, `filter.mjs`, `scale.mjs`, `today.mjs`), which is tested with `npm test`;
- escapes every string that comes from a recipe file;
- keeps browser storage to conveniences, with every read and write in try/catch.

| Module | What it does | Logic | Stylesheet | Storage key | Event |
|---|---|---|---|---|---|
| `week-plan.mjs` | Pick recipes for the days of the week | `lib/plan.mjs` | `week-plan.css` | `rb:week-plan` | `rb:plan-change` |
| `shopping-list.mjs` | One shopping list for the week, merged by ingredient key | `lib/plan.mjs` | `shopping-list.css` | `rb:shopping-ticks`; with `household`, also `rb:pantry` and `rb:serves-estimates` | `rb:shopping-check`, `rb:shopping-copy`; with `household`, also `rb:pantry-change` and `rb:serves-estimates-change` |
| `scale.mjs` | Scale one recipe's amounts by servings or by a factor | `lib/scale.mjs` | `scale.css` | none | `rb:scale-change` |
| `filters.mjs` | *Without* (exclude ingredients), tags, minimum protein and maximum calories | `lib/filter.mjs` | `filters.css` | `rb:filters-extra` | `rb:filter-change` |
| `today.mjs` | The Today card on Home: today's planned meal and Start cooking | `lib/today.mjs` | `today.css` | reads `rb:week-plan` | none |

All events are `CustomEvent`s that bubble from the mounted element (so you can listen on the element or on `document`), with the payload in `event.detail`. `week-plan.mjs`, `scale.mjs` and `filters.mjs` also take an `onChange` callback if you prefer that.

The modules import `lib/` with relative paths (`../../lib/plan.mjs`), which resolve to `/lib/…` both on `npm start` and in the static build (`npm run build` copies `public/features/` and `lib/`).

## Data the modules need

All five take `recipes`: the array from `GET /api/recipes` (`/api/recipes.json` in the static build), i.e. `(await res.json()).recipes`. The dashboard already holds it as `state.recipes`. `scale.mjs` takes one recipe object instead.

## week-plan.mjs

```js
import { mount, addRecipeToWeek } from '/features/week-plan.mjs';

const week = mount(document.querySelector('#week'), { recipes: state.recipes });
// later, when the recipes reload:
week.update({ recipes: state.recipes });
```

Options: `recipes` (required); `plan` (start from this plan instead of the stored one); `persist` (default `true`); `storageKey` (default `'rb:week-plan'`); `href(recipe)` (link for a planned recipe, default `#/r/<id>`); `showEmptyDays` (default `false`: days with no meal are not drawn, and an empty week draws no day list at all); `title` (default `'Week plan'`); `css`; `onChange(plan)`; `undoToast(label, { undo })` (called after **Remove** and **Clear week**, to offer Undo; `rb.undoToast` in the dashboard, no Undo without it).

Controller: `getPlan()`, `setPlan(plan)`, `add(recipeId, day)`, `update({ recipes, plan, … })`, `destroy()`.

Event `rb:plan-change`, `detail: { plan, source }`.

Undo puts the meals back on their day in their old order and keeps what was planned, moved or removed since (`undoPlanChange` in `lib/plan.mjs`). It can come after `destroy()`: then it changes the stored plan and fires `rb:plan-change` on `document`, or it changes the week plan that has been mounted on the same storage meanwhile.

A plan is `{ version: 1, items: [{ recipe: '<recipe id>', day: 'mon' … 'sun' | null }] }`; `null` means "this week, any day". The same recipe can be on several days (cook it twice); the shopping list counts that. Recipes that are no longer in the bank are hidden, not deleted from storage.

**"Add to week" from a recipe page.** `addRecipeToWeek(recipeId, day = null)` adds to the stored plan and fires `rb:plan-change` on `document`, so a mounted week plan and shopping list update at once. It returns the plan that is stored now; when storage does not keep the change, that is the previous plan and no event fires (a mounted week plan shows a notice instead of a change it could not save):

```js
button.addEventListener('click', () => addRecipeToWeek(r.id));
```

`readPlan()` and `writePlan(plan)` are exported too (both safe when storage is blocked).

## today.mjs

The Today card at the top of Home. `mount(el, { recipes, onStart, now, setTimer, clearTimer, storage, storageKey, css })` reads the stored week plan, picks the meal with `pickToday` (`lib/today.mjs`: the first meal planned for today; with none, the first "any day" meal, labelled as from this week's plan; with neither, the mount stays empty) and draws the recipe's title and one button, "Start cooking" (a link, "Open the recipe", when the recipe has no steps). `onStart(id)` is called by the button; in the dashboard `today-feature.js` opens `#/r/<id>` and then presses the page's own Start cooking. The card follows `rb:plan-change` and the `storage` event, and escapes every title. It moves on to the next day at local midnight (one timer, set with `msUntilMidnight` from `lib/today.mjs` and set again each time) and when the page is seen again on a later day (`visibilitychange`), because a phone can sleep through midnight; `destroy` clears the timer. Returns `{ update, destroy }`.

## shopping-list.mjs

```js
import { mount } from '/features/shopping-list.mjs';

const shop = mount(document.querySelector('#shop'), { recipes: state.recipes });
```

By default it follows the stored week plan and re-renders on every `rb:plan-change` (from this tab) and on `storage` events (from other tabs). Pass `plan` to show a fixed set instead, for example "shopping list for these two recipes": `{ plan: { items: [{ recipe: 'a', day: null }, { recipe: 'b', day: null }] }, persist: false }`. A fixed list never clears ticks of the stored week: unticking there, one box or all, takes back only what was ticked for its own meals. A list that follows the stored plan does the same for the meals of the week.

Options: `recipes` (required); `plan`; `household` (default `false`: purchase amounts for the household profile, see [PURCHASE.md](PURCHASE.md)); `persist` (default `true`, ticks in `'rb:shopping-ticks'`: per ingredient key, the ids of the planned meals it was bought for; a key shows as ticked while every planned meal that needs it is in its list, see [PURCHASE.md](PURCHASE.md); the old `'rb:shopping-checked'` is removed once); `planKey`; `checkedKey`; `title`; `href(recipeId)`; `copyChecked` (default `false`: ticked items are left out of the copied text); `copyButton` (optional `(button, text, said) => Promise<copied>`; the dashboard passes `rb.copyButton`, so the Copy list button reports the copy itself and shows the text when the clipboard is blocked); `css`; `undoToast(label, { undo })` (called after **Untick all**, after the pantry's × and **Reset**, and after **Forget** on your number, to offer Undo; works like the week plan's, and keeps what was ticked since); `announce(text)` (optional: says a saved "feeds N, your number" once to a screen reader; the list redraws all of its markup, so the line that says it must be outside the mount point: the Plan page passes one that empties its own `role="status"` line and sets the words 50 ms later).

Controller: `getList()` (the structure from `shoppingList()` in `lib/plan.mjs`), `getText()`, `update({ recipes, plan })`, `destroy()`.

**Copied text.** A line whose ingredient says more than its key (`Chicken breasts` under `chicken`) names the product first, as the creator wrote it, then the amount: `    Chicken breasts: 600g, Feta & Chicken Pasta Bake`. `productName(item, key)` in `lib/plan.mjs` gives '' when the item has no word the key lacks (case, accents and a plural are ignored; the plural rule is search's `stem()` in `lib/words.mjs`, so `Bay leaves` under `bay leaf` adds nothing). Only the copied text changes, not the page.

Events: `rb:shopping-check`, `detail: { checked: [keys] }`; `rb:shopping-copy`, `detail: { text, copied }`. Without `copyButton`, the list shows the text in a read-only box of its own when the clipboard is blocked.

A redraw (another tab, the week plan, the household) keeps what the reader is typing in the pantry field or a "feeds N" field: `keepFocusedField` in `shared.mjs` finds the focused field again by its `data-keep` value and puts back the selection and focus, and the text when the reader changed it (it differs from `defaultValue`), also when the stored value changed meanwhile; an unchanged field takes the new value. A form that was just sent shows the saved value instead.

When storage is full or blocked, ticks, pantry changes and your numbers still work and last until the reader leaves the page. The list says so once, in the place where the week plan says that it could not save (a status line under the heading), and takes it back when a later change is stored. With `persist: false` there is nothing to say.

A stored week plan, pantry, set of numbers or set of ticks that is not JSON (cut off) is never written over: `writePlan()`, `writePantry()` and `writeEstimates()` return false, and the module shows the text in a read-only box (`renderDamaged()` in `shared.mjs`) with a **Start again** button. It asks first (the `confirm(words)` mount option, default the browser's own), deletes the text and stores what was changed on the page meanwhile. `makeStore(storage, { keepDamaged: true })` is the store that keeps such text; the filters, a mere convenience, use the plain one.

What it shows: ingredients merged by their `key` and grouped by aisle (fruit and veg, meat and fish, dairy and eggs, bread and wraps, pasta/rice/baking, oils/sauces/tins, spices, drinks, other, and "check the cupboard" for salt, pepper, oil and water). Under each ingredient, on the default list, every recipe's amount stays **in the creator's own words**: amounts are never added up or converted, and an unstated amount reads "amount not given". With `household` set, the list shows purchase amounts; see [PURCHASE.md](PURCHASE.md). The aisle of a new key comes from the table in `lib/plan.mjs` (`AISLE_KEYS`), then from word rules; add new keys to the table.

## scale.mjs

```js
import { mount } from '/features/scale.mjs';

const scaler = mount(document.querySelector('#scale'), { recipe: r });
```

If the recipe's `serves` is a single plain number (`"4"`, `"10 bowls"`, `"about 12 nuggets"`) it shows − / + servings; otherwise (`null`, `"2 thighs per person"`, two different numbers) it offers ×½ ×1 ×2 ×3.

Options: `recipe` (required); `factor` (default `1`); `list` (default `true`: render the scaled ingredient list; set `false` to render only the control and use the event to update your own list); `factors` (default `[0.5, 1, 2, 3]`); `title`; `css`; `onChange(factor, scaledRecipe)`; `explainDisabled(btn, reason)` (the dashboard passes `rb.explainDisabled`).

At the lowest amount − is gray. With `explainDisabled` it stays focusable and says why in the words of the label ("Already at 1 serving", "Already at 1 large batch"); without it, it is natively `disabled`. A change of factor updates the control in place: the live serving count is announced and the pressed button keeps focus. "Original amounts" goes when it is pressed and hands focus to + (or ×1). `setFactor()` and `update()` never move focus.

Controller: `getFactor()`, `setFactor(f)`, `getRecipe()` (scaled copy), `update({ recipe, factor })` (a new recipe resets to ×1), `destroy()`.

Event `rb:scale-change`, `detail: { factor, recipe }`: `recipe` is a scaled copy. Each ingredient in it has `amount` (what to show), `originalAmount` (the creator's words), `scaled` (boolean) and `scaleReason` (`scaled`, `same`, `words`, `per-unit` or `unstated`).

**Scale to your household** (`scale-feature.js`, only with a saved household profile): one button sets the factor to the household's servings per meal divided by the recipe's plain serving count. A recipe without such a count uses the reader's own number from `rb:serves-estimates` and says so ("This recipe feeds 7 (your number)."); without a number there is a link to the Plan page, where it is typed. See [PURCHASE.md](PURCHASE.md), *Your number*.

Using your own ingredient list: listen for the event (or call `scaleRecipe(recipe, factor)` from `/lib/scale.mjs`) and render each amount with the exported `amountHtml(ingredient, factor)`, which marks scaled amounts (badge plus "creator: …") and amounts kept in words ("not scaled").

What gets scaled: plain numbers and units, including fractions (`1/2`, `½`), mixed numbers (`1 1/2`, `1½`), decimals (`1.5`, `1,5`) and ranges (`2–3`, `1/2–1`, `2 to 3`); count words agree (`1 can` → `2 cans`). A scaled count, package, spoon or cup is shown to the nearest quarter with "about" (`3 cloves` × 0.65 → `about 2 cloves`), unless it is exact in halves, thirds or quarters, an exact eighth under one cup or spoon (`3/4 cup` × 0.5 → `3/8 cup`), or under 0.2; weights and metric volumes are not. Kept as written: words (`a good amount`, `a couple`, `½ a garlic head`), rates (`2 per person`, `20 g per roll`), percentages and pack sizes (`2 x 400g`: only the 2 scales). Steps and nutrition are never changed.

## filters.mjs

```js
import { mount } from '/features/filters.mjs';
import { matchesFilter } from '/lib/filter.mjs';

let extra = {};
mount(document.querySelector('#more-filters'), {
  recipes: state.recipes,
  onChange: (f) => { extra = f; update(); },
});
// in the dashboard's update(): one call covers search, Has all / Has any and these filters
const list = state.recipes.filter((r) => matchesFilter(r, { ...state, ...extra }));
```

The dashboard's own search and *Has all* / *Has any* already run through `matchesFilter` (`lib/catalog.mjs` delegates to `/lib/filter.mjs`), so merging the extra fields into the same object is all that is needed. In the dashboard, `filters-feature.js` mounts one section per filter mount point (`sections: ['without']` and so on) with one shared state, and registers each section with `rb.addFilter`.

Options: `recipes` (required); `filter` (initial; default the stored one); `persist` (default `true`, in `'rb:filters-extra'`); `storageKey`; `sections` (any of `'without'`, `'tags'`, `'nutrition'`; default all three; the summary and **Clear these** cover only these sections' fields); `limit` (chips before "Show all", default 16); `css`; `onChange(filter)`.

Controller: `getFilter()`, `setFilter(filter)`, `update({ recipes, filter })`, `destroy()`.

Event `rb:filter-change`, `detail: { filter }` where `filter` is `{ without: [keys], tags: [tags], minProtein: number | null, maxCalories: number | null }`.

Behaviour: *Without* hides a recipe that lists any of the chosen ingredient keys (exact keys, so it is not an allergy check, and the UI says so). Tags must all be present. The nutrition filters only pass recipes that **state** the value; values are per `nutrition.per` as the creator gives them (per serving, per nugget, per bar, for the whole recipe) and never converted, so a limit compares the figures as they stand; the panel says what they can be per, and how many recipes state macros at all.

## Theming

Set any of these on the mount element or an ancestor. Each falls back to the dashboard's current token (`--accent`, `--line`, …) and then to a plain default, so the modules look right with no setup.

| Property | Used for | Falls back to |
|---|---|---|
| `--rbf-fg` | text | `--ink` |
| `--rbf-fg-2` | softer text | `--rbf-fg` (most modules), then `--ink-2` |
| `--rbf-muted` | secondary text | `--muted` |
| `--rbf-line` | borders | `--line-strong` |
| `--rbf-rule` | dividers | `--rbf-line`, then `--line` |
| `--rbf-surface` | cards, inputs, buttons | `--surface` |
| `--rbf-inset` | inset panels | `--surface-2` |
| `--rbf-accent` | primary button, selected chips | `--accent` |
| `--rbf-accent-strong` | the same fills on hover | `--rbf-accent` (most modules), then `--accent-strong` |
| `--rbf-accent-text` | accent-coloured text | `--rbf-accent` (most modules), then `--accent-text` |
| `--rbf-focus` | focus ring | `--rbf-fg`, then `--focus` |
| `--rbf-accent-ink` | text on the accent colour | `--accent-ink` |
| `--rbf-accent-soft` | scaled-amount highlight | `--accent-soft` |
| `--rbf-warn` | "amount not given" | `--warn` |
| `--rbf-warn-soft` | background behind a warning | `--warn-soft` |
| `--rbf-radius` | panel corners | `--r-lg` |
| `--rbf-control-radius` | button and input corners | `--r-md` |
| `--rbf-gap` | spacing unit | `--s-3`, then `12px` |
| `--rbf-font` | `font` shorthand for the module | inherited |

Class names all start with `rbf-` and are scoped under the module's root class (`.rbf-week`, `.rbf-shop`, `.rbf-scale`, `.rbf-filters`, `.rbf-today`), so they don't collide with the dashboard's styles. Buttons and inputs are at least 44 px tall (filter chips are 36 px from 1280 px wide with a fine pointer).

## Example page wiring

```js
import { mount as mountWeek, addRecipeToWeek } from '/features/week-plan.mjs';
import { mount as mountShop } from '/features/shopping-list.mjs';

// a #/week route: plan on the left, list on the right
view.innerHTML = '<div class="week-layout"><div id="week"></div><div id="shop"></div></div>';
const week = mountWeek(view.querySelector('#week'), { recipes: state.recipes });
const shop = mountShop(view.querySelector('#shop'), { recipes: state.recipes });
// before rendering another route:
week.destroy(); shop.destroy();
```

Call `destroy()` before replacing the element's parent: it removes the `document` and `window` listeners the modules add.
