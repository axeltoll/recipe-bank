// The dashboard's selectors for the browser checks (scripts/smoke.mjs, scripts/device-check.mjs), in one place so a
// redesign has one file to update. test/selectors.test.mjs checks that every id and class named here is rendered
// somewhere in public/. Pure data: importing this file starts nothing.

export const SELECTORS = {
  // home (public/ui/home.js)
  cards: '#grid .card .card-link', // one link per card; its hash is #/r/<id>
  emptyState: '#grid .state', // what the grid shows instead of cards: an empty bank, or no match
  chips: '#chips .chip', more: '#more',
  all: '[data-mode="all"]', any: '[data-mode="any"]', clear: '#clear', search: '#search',
  filterToggle: '#filter-toggle', filtersOpen: '#filters[data-open="true"]',
  withoutChips: '#mount-filter-exclude .rbf-chip',
  // recipe page (public/ui/recipe.js)
  ingredients: '.ing-list .ing-name', steps: '.steps li', timestamp: 'button.ts', player: '.player iframe',
  scale: '#mount-recipe-scaling .rbf-scale', addToWeek: '[data-plan-add]',
  // add dialog (public/index.html, public/ui/add.js)
  add: '#open-add', url: '#add-url', hint: '#add-detect', cancel: '#add-cancel', web: '#add-web',
  // feature routes (public/features/*-feature.js)
  nav: '#nav a',
  weekPlan: '.rbf-week', shoppingList: '.rbf-shop',
  household: '.rb-household', budget: '.rb-budget',
  packs: '.rb-packs .pk-section',
  editor: '.re-body', editorSave: '.re [data-action="save"]', editorDownload: '.re [data-action="download"]',
  // shopping ticks and cook mode (scripts/ticks-check.mjs)
  weekAddForm: '.rbf-week [data-add]', weekClear: '.rbf-week [data-clear]', cookOpen: '#cook-open', cook: '#cook',
  cookNext: '#cook-next', cookClose: '#cook-close', recipeTick: '.recipe-ingredients input[data-check]',
  undoToast: '.undo-toast', undoLabel: '.undo-toast .undo-label', undoButton: '.undo-toast .undo-btn',
  // parameterised
  editorFor: (id) => `.feature-page:has(.back[href="#/r/${encodeURIComponent(id)}"]) .re-body`, // #/edit/<id>, not #/new
  card: (id) => `#grid .card-link[href="#/r/${encodeURIComponent(id)}"]`,
  shopTick: (key) => `.rbf-shop input[data-key=${JSON.stringify(key)}]`,
  chip: (key) => `#chips .chip[data-key=${JSON.stringify(key)}]`,
  timestampAt: (t) => `button.ts[data-t="${t}"]`,
};

/** Copy the checks read back. test/selectors.test.mjs checks that each text is still in the view that shows it. */
export const TEXT = {
  unsupportedLink: 'Not a supported video link yet', // public/ui/add.js, the Add dialog hint
};

/** Pages the device check measures: [name, hash, selector that says the page has rendered]. `recipe` gets an id. */
export const PAGES = [
  ['home', '#/', SELECTORS.cards],
  ['recipe', (id) => `#/r/${encodeURIComponent(id)}`, SELECTORS.steps],
  ['plan', '#/plan', SELECTORS.weekPlan],
  ['household', '#/household', SELECTORS.budget],
  ['packs', '#/packs', SELECTORS.packs],
  ['editor', '#/new', SELECTORS.editor],
];
