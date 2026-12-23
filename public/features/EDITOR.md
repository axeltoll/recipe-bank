# Recipe editor

`recipe-editor.mjs` is a self-contained form for creating and editing a recipe without hand-written JSON. It writes
`recipes/<id>.json` through the contract in `lib/recipe.mjs`, via the local server's `POST /api/recipes` and
`PUT /api/recipes/<id>`. It brings its own stylesheet (`recipe-editor.css`, loaded by the module on first mount) and
does not depend on `app.js`, `index.html` or `styles.css`.

The form logic lives in `lib/draft.mjs` (pure functions, tested in `test/draft.test.mjs`); the module is the DOM
around it.

## Mount it

```js
import { mount } from '/features/recipe-editor.mjs';

const editor = mount(element, { recipe, video, readOnly, recipes, explainDisabled, copyButton });
// later, when the view changes:
editor.destroy();
```

| Option | What |
|---|---|
| `recipe` | A recipe object to edit (as returned by `GET /api/recipes`). Saving does `PUT /api/recipes/<id>`. The id is read-only. |
| `video` | For a new recipe only: a video URL, a parsed video (`{ platform, id, url }`) or a queue entry from `GET /api/queue`. A queue entry also fills in the title and creator from its oEmbed data. |
| `readOnly` | No saving: the form offers **Download JSON** instead. Defaults to `true` on the static build (`<html data-static="1">`), `false` on the local server. |
| `recipes` | The bank's recipes, if the host already has them. Used for filter-key suggestions, the auto id and duplicate checks. Without it the editor fetches `/api/recipes` (or `/api/recipes.json` on the static build). |
| `explainDisabled` | `rb.explainDisabled` from the dashboard: a step's gray ▶ stays focusable and says "Add a time like 1:23 to this step". Without it the button is natively `disabled`. |
| `copyButton` | Optional `(button, text, said) => Promise<copied>`; the dashboard passes `rb.copyButton`. Copy JSON then reports the copy on the button and shows the text when the clipboard is blocked. Without it, the status line and the JSON preview do. |

`mount` returns `{ destroy(), isDirty(), getRecipe() }`. `destroy()` removes the form, aborts pending requests and
drops its listeners. `isDirty()` is true when the form differs from what was loaded or last saved; use it to ask before
leaving. `getRecipe()` returns the recipe object the form currently describes.

### From the dashboard

`editor-feature.js` does the wiring: it registers the routes `#/new`, `#/new/<queueId>` and `#/edit/<id>` with
`rb.addRoute`, and adds the **New recipe** button to the home tools. A queue entry's page links to `#/new/<queueId>`
("Write it up yourself") and a recipe page to `#/edit/<id>` ("Edit"). `app.js` needs no change.

On another page with its own hash routes, the same wiring is a few lines:

```js
import { mount } from '/features/recipe-editor.mjs';

let editor = null;
function renderEditor({ recipe, video }) {
  editor?.destroy();
  view.innerHTML = '<a class="back" href="#/">← All recipes</a><div id="editor"></div>';
  editor = mount(document.getElementById('editor'), { recipe, video, recipes: state.recipes });
}

// in route():
//   #/new             → renderEditor({})
//   #/new/<queueId>   → renderEditor({ video: state.queue.find((q) => q.id === queueId) })
//   #/edit/<id>       → renderEditor({ recipe: state.recipes.find((r) => r.id === id) })
// and call editor?.destroy(); editor = null; before rendering any other view.
```

On the static build the same routes work: the form explains that this copy can't save and offers the JSON download.

## Events

Both events are `CustomEvent`s dispatched on the mount element with `bubbles: true`, so a listener on `document` works.

| Event | `detail` | When |
|---|---|---|
| `recipe-bank:recipe-saved` | `{ id, created, recipe, dequeued }` | After a successful save. `created` is true for a new recipe; `dequeued` lists the queue entry ids the server removed because the recipe's video was queued. The editor stays mounted and switches to edit mode. |
| `recipe-bank:editor-cancel` | `{ id, dirty }` | The user pressed **Cancel**. `id` is the recipe being edited, or `null` for a new one; `dirty` says whether there are unsaved changes. The host decides what to do (for example confirm, then go back). |

A typical host reaction:

```js
document.addEventListener('recipe-bank:recipe-saved', async (e) => {
  await load();                    // re-read /api/recipes and /api/queue
  location.hash = `#/r/${e.detail.id}`;
});
document.addEventListener('recipe-bank:editor-cancel', (e) => {
  if (!e.detail.dirty || confirm('Discard your changes?')) history.back();
});
```

In the dashboard, `editor-feature.js` also guards the other ways out while `isDirty()` is true: closing or reloading the
tab asks through `beforeunload`, and any route change away from the editor asks "Leave without saving?". The new view
is already drawn by then, so **Cancel** goes back to the editor's hash and puts the same editor (form, draft and undo)
back on the page. After a save it opens the recipe, unless something was typed while the save was under way: then the
form stays.

## Data

- **Reads**: `GET /api/recipes` (unless `recipes` is passed) for ids, video keys and ingredient keys, and again just
  before a `PUT`: when the recipe on disk is no longer the one that was opened (saved in another tab, analyzed again,
  or left failing the check by another writer), nothing is written, the status line says so, and a second **Save**
  replaces it. An answer from the offline worker instead of the server (its saved copy, `x-rb-saved`, or its empty
  stand-in, `x-rb-fallback`) says nothing about the disk: nothing is written, and the status line says the server is
  not answering. Nothing else is fetched; the
  embedded video player loads only when the user opens "Watch the video while you write" and stays open while rows
  are added, moved or removed.
- **Writes**: `POST /api/recipes` with the recipe as JSON → `201 { recipe, dequeued }`, or `200` when exactly that
  recipe is already on disk (a retry after a failed queue write: nothing is written, the queue entry is removed);
  `PUT /api/recipes/<id>` → `200 { recipe, dequeued }`. Errors: `400 { error, problems }` when `validateRecipe` or, after it, the JSON Schema finds problems, `409 { error,
  recipeId }` for a duplicate id or video, `404` for an unknown id on PUT. The JSON Schema's problems read
  `schema: <path>: <message>`. The editor shows server problems in plain words: the first three on the status line,
  then how many more, and all of them in its problem list. On a 409 it links to the existing recipe. A `404` on PUT
  means the file was deleted or renamed after the form opened: the status line says so and moves the focus to
  **Download JSON**; nothing re-creates the file by itself. The form keeps what was typed on every error, and what is
  typed while a save is under way stays as an unsaved change.
- **Never invents amounts.** A blank amount is saved as `amount: null, basis: "unstated"` ("amount not given"); the
  basis picker resets to "amount not given" when an amount is cleared, and an amount typed while the basis says
  "amount not given" is a problem to fix, as is the vague filler "some".
- **Nutrition** is only written when something is typed in it. A panel opened with **Add nutrition** and left blank
  is no nutrition: it is not a problem to fix and not an unsaved change.
- **Live problems** come from `checkDraft` (the contract plus form checks: duplicate id or video, amount/basis
  mismatch, unreadable times, non-numeric nutrition). Each problem is shown in plain words by `describeProblem` (`lib/draft.mjs`): what to do in the form, never a contract path or "must be". Each problem is a button that focuses its field. Saving is
  refused while any are left.
- **Round trip.** Fields the form doesn't show (anything outside the contract) are kept as they are, and a recipe
  saved without changes is identical to the file it came from (as data; the server writes two-space JSON, so a file
  written in a compact style is re-indented on its first save). One exception: an empty optional field the JSON Schema
  refuses (`"note": null`, `"handle": ""`) is left out, because the form can only show it as a blank field.
- **Ids** are filled in from the title (`slugify`: kebab-case ASCII, `-2`, `-3` … when taken) until the user types
  their own.
- **Times** are typed as `m:ss`, `h:mm:ss` or seconds and saved as seconds (`t`). The ▶ button beside a time plays the
  video from there; it is gray until the step has a time it can read, and follows the field as you type.
- Browser storage is not used.

## Accessibility

Every control has a label; repeated rows carry their number ("Ingredient 3 amount"). Add, remove and reorder are
buttons (↑ ↓ ✕), keyboard focus follows the row that moved or the next row after a removal, and **Undo** restores the
last removed ingredient, step, part, gap, note or nutrition block. All targets are at least 44 px. Every string from data or oEmbed is
escaped before it reaches the page.
