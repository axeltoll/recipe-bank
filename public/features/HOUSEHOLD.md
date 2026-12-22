# Household and budget features

These standalone modules use plain ES modules, with no dependencies, requests or server writes. Load the two CSS files once. A local preview is at `/features/household-demo.html` after `npm start`; the static build includes the same page.

```js
import { mount as mountHousehold } from '/features/household.mjs';
import { mount as mountBudget } from '/features/budget.mjs';

const householdElement = document.querySelector('#household');
const householdUI = mountHousehold(householdElement);
const budgetUI = mountBudget(document.querySelector('#budget'), { householdElement });
// Before replacing either container:
householdUI.destroy();
budgetUI.destroy();
```

Each `mount(element, options = {})` renders only inside its container and returns `destroy()` to remove its listeners and markup. Household accepts `profile` as an optional initial override. Budget accepts `household`, `today` (`YYYY-MM-DD`), `locale` (Intl locale), `householdElement` to listen for profile changes, and `undoToast(label, { undo })`. It also returns `setHousehold(profile)` for explicit integration. Mount the household first if supplying a saved profile yourself, and pass that same profile to budget. No stylesheet or dashboard script is imported by the modules.

Both accept `storage`, a Storage-compatible object for embedding/tests; `storage: null` explicitly disables persistence. Otherwise they access localStorage lazily inside try/catch. Missing storage, security errors and quota failures leave forms usable in memory and show a notice. Saved text that is not JSON (`readStoredState()` in `shared.mjs` reports it as `damaged`, apart from `unavailable`) is kept as it is: the notice says so, the text is shown in a read-only box to copy, and nothing is written over it. **Start again** asks first (`confirm`, an optional mount option, default the browser's own), then deletes that text and stores what was entered meanwhile. Until then, and while storage is blocked or full, a change lasts until the reader leaves the page: the module goes with it.

Both write their record whole through `openRecord()` in `shared.mjs`, which knows the text it last read or wrote. When another tab has saved since (this tab missed it, because a write of its own had failed), the newer record is loaded instead of replaced, and the status line says so: the budget adds the shops entered here to it, any other change has to be made again. Keys:

- `recipe-bank:household`: the normalized profile.
- `recipe-bank:budget`: `{ budget, shops }`, written together when settings or shops change.

Only documented fields are persisted. Changing a currency retains all shops; amounts are never converted. Invalid saved shops are skipped with a visible warning. The household and the budget, open in two tabs, follow what the other tab saves (the `storage` event), so neither tab puts old data back: the form shows the saved values, and what is typed but not saved stays. A `profile` or `household` passed in is not replaced. No change event fires for it; the mounted budget counts the new people by itself. There is no account, backend, or automatic collection of costs. Optional shop notes are short, device-local purchase notes; the household has no names or free-text person fields.

## Household contract and week-plan integration

`lib/household.mjs` exports `defaultProfile()`, `validateProfile(p)` (array of problems), `normalizeProfile(p)`, `servingsPerMeal(p)` and `describeProfile(p)`. A profile has this shape:

```js
{
  people: { adult: 2, teen: 0, child11to13: 0, child6to10: 1, child2to5: 0, toddler: 0 },
  portionSize: 'normal', // light | normal | hearty
  vegetarianDays: 0,
  cookingDays: 5,
  portionFactors: {
    age: { adult: 1, teen: 1, child11to13: 0.8, child6to10: 0.6, child2to5: 0.4, toddler: 0.2 },
    size: { light: 0.8, normal: 1, hearty: 1.2 }
  }
}
```

Counts are integers 0–100 per group, with at least one person. Days are integers 0–7; vegetarian days and cooking days are independent (a vegetarian day need not be home-cooked). Factors are numbers 0.1–3. Missing factors use the single exported `DEFAULT_PORTION_FACTORS` table. They are rough common adult-equivalent estimates, not a precise dietary scale. Every factor can be changed in the form. Normalization fills defaults, clamps and rounds counts/days, discards unknown fields and replaces an all-zero household with one adult. Validation rejects invalid inputs rather than silently clamping them.

The week plan should use `servingsPerMeal(profile)` for the estimated number of adult-equivalent servings **per meal**, a number rounded to one decimal with a minimum of `0.1` so small custom factors still give a usable target. Do not multiply again by the number of people or by cooking days. The function already applies age factors and portion size. Cooking/vegetarian days are planning preferences, not serving multipliers. For example, two adults and a child aged 6–10 at normal size gives `2.6` servings.

```js
import { defaultProfile, normalizeProfile, servingsPerMeal } from '/lib/household.mjs';
import { HOUSEHOLD_KEY } from '/features/household.mjs';
import { readStored } from '/features/shared.mjs';

// Reads, including access to the storage getter, must stay inside try/catch.
let profile = normalizeProfile(readStored(() => localStorage, HOUSEHOLD_KEY, defaultProfile()).value);
let targetServings = servingsPerMeal(profile);
householdElement.addEventListener('recipe-bank:household-change', (event) => {
  profile = event.detail.profile;
  targetServings = event.detail.servingsPerMeal;
  // Pass targetServings to the week plan and serving scaling.
  // Recompute its combined shopping list; preserve amounts that cannot be scaled.
});
```

The event bubbles from the mounted element after a valid save, even if storage fails: `recipe-bank:household-change`, detail `{ profile, servingsPerMeal }`. Initial mount does not emit an event. Read initial state or supply a shared profile as above. The household module itself changes no routes and no recipe quantities. In the dashboard, `features/household-target.js` reads the saved profile and hands the serving target to serving scaling and the week plan.

## Budget contract

`lib/budget.mjs` exports `readAmount`, `validateBudget`, `validateShop`, `periodOf`, `summary`, `toMinor`, `formatMoney`, `currencyDigits`, `isCurrency` and `isDate`.

- Budget: `{ period: 'week' | 'month', amount: '100.00', currency: 'SEK' }`. Amounts can be decimal strings or finite numbers, non-negative, and must fit in safe integer minor units. A zero budget (the default) works as a spend tracker: the summary has no *Remaining* tile and never says *Over budget*. The summary is drawn only once a budget is set or a shop is recorded, and a tile without a value (remaining, per meal, per person) is left out.
- Shop: `{ date: '2026-11-11', total: '25.50', currency: 'SEK', meals: 2, note: 'pantry' }`. `meals` is optional; if present it is a positive safe integer. `note` is optional, single-line, at most 200 characters. Dates must be real calendar dates in years 0001–9999. Currency must be an uppercase ISO 4217 currency supported by the runtime's `Intl.supportedValuesOf('currency')`; arbitrary three-letter strings are rejected.
- `toMinor` uses decimal half-up rounding at the currency's minor-unit precision (JPY: 0, SEK: 2, KWD: 3). All sums use safe integer minor units. Overflow throws a visible error instead of losing precision. `formatMoney` uses Intl and preserves minor units even near the safe integer limit.
- `readAmount(text, currency, { pointIsDecimal })` reads an amount as a person types it and returns `{ amount }`, the plain decimal that is stored, or `{ problem }`. The form and the CSV import both use it. `12.50`, `12,50` and `12,5` are decimals (a comma needs one or two digits after it); spaces, also the no-break ones, may separate thousands (`1 250,50`). `1,250` and `1.250` could be a thousand or a decimal, so they are refused with a message, in every currency, with one exception: the point is a decimal where three decimals are normal (`1.250` KWD). The amount fields are text fields with `inputmode="decimal"`, because a number field takes its decimal sign from the browser's language and may drop the other one, which makes 1250 of `12,50`. The message shows at the field and above the form. The portion factors in the household form take a comma the same way; counts of people, days and meals are whole and stay number fields.
- `periodOf(date, period)` returns `{ key, start, end }`, inclusive date boundaries. Weeks start Monday, with ISO week numbers and week-years (January 1 can belong to the previous year); months are calendar months. Dates use UTC arithmetic without daylight-saving shifts. Period boundaries and requested history must stay within years 0001–9999; otherwise an error is thrown rather than returning a truncated expanded-year date.
- `summary(budget, shops, { household, today, periods = 8 })` returns the current period's `key`, `start`, `end`, `currency`, `amountMinor`, `spendMinor`, `remainingMinor`, `shopCount`, `meals`, `mealSpendMinor`, `perMealMinor`, `perPersonMinor`, `otherCurrencies`, plus `people`, `invalidShops` and `history`. `history` is the last 1–52 periods in chronological order, including the current period and empty periods. `today` defaults to the device's local calendar date.
- Per-meal cost divides only spend from same-currency shops with explicit meal counts by those recorded meals. Other shops are included in spend, but excluded from that denominator and numerator. Per-person cost divides period spend by the current actual head count, **not** adult-equivalent servings. Ratios round to the nearest minor unit, half-up, and return `null` if unavailable. No meal count is inferred from cooking days. Current household/settings apply to historical rows; past profiles or budgets are not reconstructed. All dated shops within a period are counted, even dates later than today in the current period.
- `otherCurrencies` contains `{ currency, spendMinor, shopCount }` per foreign currency for that period. They are flagged and excluded from budget spend, remaining and ratios. `invalidShops` reports input indexes/problems, without treating bad records as zero. Invalid budgets or options throw. The UI sanitizes persisted data and shows warnings.

After a budget save, shop addition/removal, or CSV import, the element emits the bubbling `recipe-bank:budget-change` event with `{ budget, shops, summary }`. The summary can be `null` if aggregate amounts overflow or period dates are out of range; a rendered error explains the problem. Payloads are copies, so listeners cannot mutate stored state. With `undoToast` (`rb.undoToast` in the dashboard), **Remove** and **Import shops** offer Undo: the shop is back on its row, or the imported rows are out again, shops recorded since stay, and so does what is typed in the forms. Undo fires the same event; after `destroy()` it changes what is stored and fires on `document`, or changes the budget mounted on the same storage meanwhile. Saving one form, or removing a shop, redraws the budget and keeps what is typed in the other forms. Updating the household refreshes only the summary, preserving unfinished form entries and CSV text; it does not change budget data or emit a budget-change event.

`renderHousehold` and `renderBudget` are pure HTML renderers used by mount and node tests. All dynamic strings, including notes, status text, amounts and labels, are escaped by `shared.mjs`, which does not import app.js.

## CSV and chart

`exportShopsCsv(shops)` and `importShopsCsv(text)` in `lib/budget.mjs` use the exact header `date,total,currency,meals,note`. Export uses CRLF and quoted fields, escaping quotes by doubling them. Decimal inputs and literal notes are preserved. Import accepts LF/CRLF and an optional UTF-8 BOM, reads semicolons between the cells, as a spreadsheet saves them in many locales, and totals through `readAmount` (in a file with commas between the cells a point is always the decimal sign), skips blank lines and rows whose cells are all empty, validates every row, and rejects the entire import on invalid dates, amounts (also `1,250`, and `1.250` in a semicolon file), currencies, meals, notes or quoting (row numbers in the message count blank lines, so they match the file). Limits are 1,000,000 text characters and 10,000 shops per import. The UI offers copy/paste export and append-only import; importing the same file twice creates duplicate records. No currency conversion or deduplication is implied. Export puts one apostrophe in front of a note that starts with `=`, `+`, `-` or `@` (after any apostrophes already there), so a spreadsheet shows it as text instead of running it as a formula; import removes that apostrophe again, so every note comes back unchanged.

Currencies come from the runtime's ISO 4217 list (`Intl.supportedValuesOf`), or a short fallback list in browsers without it; codes that are not money (`XAU`, `XTS`, `XXX` and the other `NON_MONEY` codes in `lib/budget.mjs`) are refused. The default budget currency is `SEK`; change it in the form.

`renderSpendChart(history, { locale })` in `public/features/budget.mjs` renders a dependency-free SVG bar chart, themed with the same text/accent variables. Each bar has its period and right-aligned exact amount above it, leaving room for large totals. In the UI, the chart keeps a readable minimum width inside a keyboard-focusable scrolling region on narrow screens. The adjacent table is the exact-value and assistive-technology alternative, including per-person/per-meal values and foreign-currency totals. The chart shows only spend in the budget currency.

## Theme properties

Every colour, spacing and radius is read through a custom property with a fallback. Both stylesheets scope rules to their own feature class. Set these on a parent or root; there are no global theme changes.

| Property | Falls back to | Purpose |
|---|---|---|
| `--rb-text` | `--ink`, then `#1f1a16` | Main text |
| `--rb-text-2` | `--rb-text`, `--ink-2`, then `#4a423b` | Softer text |
| `--rb-muted` | `--muted`, then `#655b53` | Secondary text |
| `--rb-surface` | `--surface`, then `#fff` | Feature surface |
| `--rb-inset` | `--surface-2`, then `transparent` | Inset panels |
| `--rb-input` | `--bg`, then `#faf6f0` | Form field background |
| `--rb-border` | `--line-strong`, then `#8f8378` | Borders |
| `--rb-rule` | `--rb-border`, `--line`, then `#e6ddd1` | Separators |
| `--rb-accent` | `--accent`, then `#c2410c` | Buttons and chart bars |
| `--rb-accent-strong` | `--rb-accent`, `--accent-strong`, then `#a83a0b` | Hovered buttons |
| `--rb-accent-text` | `--rb-accent`, `--accent-text`, then `#9a3412` | Accent-coloured text |
| `--rb-on-accent` | `--accent-ink`, then `#fff` | Button text |
| `--rb-focus` | `--focus`, then `#1f1a16` | Visible keyboard focus |
| `--rb-danger` | `--danger`, then `#b3261e` | Errors and excluded-currency warning |
| `--rb-danger-soft` | `--danger-soft`, then `transparent` | Background of errors |
| `--rb-radius` | `--r-lg`, then `18px` | Feature corners |
| `--rb-control-radius` | `--r-md`, then `12px` | Input/button corners |
| `--rb-space-xs` | `4px` | Smallest gaps |
| `--rb-space-sm` | `8px` | Small gaps/cell padding |
| `--rb-space-md` | `16px` | Form gaps and margins |
| `--rb-space-lg` | `24px` | Feature padding |
| `--rb-font` | `--font-body`, then `system-ui, sans-serif` | Font family |

Use a dark palette for text, surface, inputs and borders together. The preview includes a light/dark selector; a chart always has a textual table with exact values.
