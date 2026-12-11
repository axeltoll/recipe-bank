// Accessibility of the dashboard that can be read from the files (docs/design/DESIGN.md, Accessibility): what a focus
// ring, forced colours, a 320px window and a reader without JavaScript meet. No browser runs here, so a claim about a
// width is a claim about the rules that apply at that width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installUiResolver, installBrowser } from './helpers/ui-dom.mjs';
import { makeRecipe } from './helpers/bank.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const html = await read('public/index.html');
const css = await read('public/styles.css');

/** Every rule as { media, selectors, style }, in order; `media` is '' outside a media query. */
function rulesOf(source) {
  const rules = [];
  const walk = (text, media) => {
    for (let at = 0; ;) {
      const open = text.indexOf('{', at);
      if (open < 0) return;
      let depth = 1;
      let end = open + 1;
      for (; depth && end < text.length; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
      const head = text.slice(at, open).trim();
      const body = text.slice(open + 1, end - 1);
      if (head.startsWith('@media')) walk(body, head);
      else if (!head.startsWith('@')) {
        const style = Object.fromEntries(body.split(';').filter((d) => d.includes(':'))
          .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim().replace(/\s+/g, ' ')]));
        rules.push({ media, selectors: head.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), style });
      }
      at = end;
    }
  };
  walk(source.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  return rules;
}

/** What the rules for exactly `selector` give `prop` in a window `width` wide. Later rules win, as they do here. */
function styleAt(rules, selector, prop, width = 390) {
  let value;
  for (const { media, selectors, style } of rules) {
    const from = /^@media \(min-width: (\d+)px\)$/.exec(media);
    if (media && !(from && width >= Number(from[1]))) continue;
    if (selectors.includes(selector) && prop in style) value = style[prop];
  }
  return value;
}
const styles = rulesOf(css);

installUiResolver();
const dom = installBrowser(['view', 'toast', 'stats', 'cook']);
document.dispatchEvent = () => {};
const view = dom.get('view');
const count = (markup, tag) => markup.split(new RegExp(`<${tag}[\\s>]`)).length - 1;

test('without JavaScript the page says so, instead of a loading skeleton that never ends', () => {
  const [head, main] = [html.slice(0, html.indexOf('</head>')), html.slice(html.indexOf('<main'), html.indexOf('</main>'))];
  const message = /<noscript>([\s\S]*?)<\/noscript>/.exec(main)?.[1] ?? '';
  assert.match(message, /<h1>[^<]+<\/h1>\s*<p>[^<]*JavaScript/);
  const style = /<noscript><style>([\s\S]*?)<\/style><\/noscript>/.exec(head)?.[1] ?? '';
  const hidden = rulesOf(style).filter((r) => /^none/.test(r.style.display)).flatMap((r) => r.selectors);
  // The skeletons, and the controls that only a script makes work.
  for (const one of ['.skel-list', '.skel-detail', '#theme-toggle', '#open-add', '.footer .switch']) {
    assert.ok(hidden.includes(one), `${one} still shows without JavaScript`);
  }
});

test('a page that is only a message has an h1, like every other page', async () => {
  const { renderMissing, renderError, stateBlock } = await import('../public/ui/states.js');
  for (const kind of ['recipe', 'queue']) {
    renderMissing(kind);
    assert.deepEqual([count(view.innerHTML, 'h1'), count(view.innerHTML, 'h2')], [1, 0], `unknown ${kind}`);
  }
  renderError(() => {});
  assert.deepEqual([count(view.innerHTML, 'h1'), count(view.innerHTML, 'h2')], [1, 0], 'load error');
  // In the recipe grid the same block is a section of a page that has its h1.
  assert.deepEqual([count(stateBlock({ title: 'No recipe matches' }), 'h1'), count(stateBlock({ title: 'x' }), 'h2')], [0, 1]);
  assert.ok(styleAt(styles, '.state h1', 'font') && styleAt(styles, '.state h1', 'font') === styleAt(styles, '.state h2', 'font'));
});

test('a load that fails is announced, and Try again does not lose keyboard focus', async () => {
  const { renderError } = await import('../public/ui/states.js');
  const did = [];
  view.focus = () => did.push('focus main');
  renderError(() => did.push('retry'));
  assert.match(view.innerHTML, /<div class="state" role="alert">/);
  dom.get('retry').dispatchEvent({ type: 'click' });
  assert.deepEqual(did, ['focus main', 'retry'], 'focus moves before the pressed button is taken away');
});

test('the focus ring of the section links is drawn inside them: the nav row clips what sticks out', () => {
  assert.equal(styleAt(styles, '.nav', 'overflow-x'), 'auto');
  // Scrolling one way clips both ways. From desktop the row is exactly as tall as its links.
  assert.equal(styleAt(styles, '.nav', 'min-height', 1280), '0');
  assert.match(styleAt(styles, '.nav a:focus-visible', 'outline-offset') ?? '', /^-/);
  assert.equal(styleAt(styles, '.nav a:focus-visible', 'box-shadow'), 'none');
});

/** A length of the stylesheet in px, without a notch: tokens are looked up, calc() is worked out. */
function px(value, width) {
  const plain = value.replace(/env\([^)]*\)/g, '0')
    .replace(/var\((--[\w-]+)\)/g, (_, name) => px(styleAt(styles, ':root', name, width), width)).replace(/calc|px/g, '');
  assert.match(plain, /^[\d\s().+*/-]+$/, value);
  return Function(`return ${plain}`)();
}

test('what Tab brings into view stops above the bars stuck to the bottom of the window', async () => {
  const editor = rulesOf(await read('public/features/recipe-editor.css'));
  assert.equal(styleAt(styles, '.recipe-actions', 'position'), 'sticky', 'the recipe page has a bar on a phone');
  assert.equal(styleAt(editor, '.re-actions', 'position', 768), 'sticky', 'the editor has one from tablet');
  const room = (width) => px(styleAt(styles, 'html', 'scroll-padding-bottom', width), width);
  const [tap, gap, line] = [44, 12, 1];
  assert.ok(room(390) > line + gap + tap + gap, 'the recipe actions: one row');
  // The editor's status line and its four buttons do not fit one row on a tablet held upright: the bar wraps to two.
  // The status is one line of text, or as tall as a tap target when it holds a link.
  assert.equal(styleAt(editor, '.re-actions', 'flex-wrap'), 'wrap');
  const twoRows = gap + line + gap + tap + gap + tap + gap + line;
  for (const width of [768, 820]) assert.ok(room(width) >= twoRows, `${room(width)}px for a save bar of ${twoRows}px`);
  for (const width of [390, 768, 1280]) assert.match(styleAt(styles, 'html', 'scroll-padding-bottom', width), /safe-area-inset-bottom/);
});

test('the filter rail beside the recipes starts under the page title, not at the bottom of the window', () => {
  assert.equal(styleAt(styles, '.filters', 'bottom'), '0', 'on a phone it is a sheet at the bottom');
  assert.equal(styleAt(styles, '.filters', 'position', 1280), 'sticky');
  for (const side of ['right', 'bottom', 'left']) assert.equal(styleAt(styles, '.filters', side, 1280), 'auto', side);
});

test('the ingredient columns of the editor give way when the browser text is set larger than they fit', async () => {
  const editor = rulesOf(await read('public/features/recipe-editor.css'));
  const columns = styleAt(editor, '.re-ing', 'grid-template-columns', 768);
  const least = [...columns.matchAll(/minmax\(min\((\d+)rem, \(100% - 3 \* var\(--re-s2\)\) \* (\d+) \/ (\d+)\), [\d.]+fr\)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(least.length, 4, columns);
  const all = least.reduce((sum, [, share]) => sum + share, 0);
  for (const [rem, share, of] of least) {
    assert.equal(rem, share, 'at the usual text size the columns are as before');
    assert.equal(of, all, 'the shares fill the row and no more');
  }
});

const steps = [{ text: 'Pat the chicken dry.', t: 17 }, { text: 'Simmer for 10 minutes.', t: 40 }];
const dish = makeRecipe('dish', 1, { components: [{ name: 'Main', ingredients: [], steps }] });
async function cookMarkup() {
  const { openCook, closeCook } = await import('../public/ui/cook.js');
  const cook = dom.get('cook');
  Object.assign(cook, { querySelector: () => ({}), querySelectorAll: () => [], contains: () => false });
  openCook(dish, { canWatch: true });
  const found = { markup: cook.innerHTML, watch: dom.get('cook-watch') };
  return { ...found, close: closeCook };
}

test('cook mode below desktop: no control under the open ingredient list can be reached; the step is still announced', () => {
  const stage = ".cook-ings[data-open='true'] + .cook-stage";
  for (const width of [390, 768]) {
    assert.equal(styleAt(styles, '.cook-ings', 'position', width), 'absolute', 'the list lies over the step');
    assert.equal(styleAt(styles, stage, 'visibility', width), 'hidden');
    assert.equal(styleAt(styles, `${stage} > [aria-live]`, 'visibility', width), 'visible');
  }
  assert.equal(styleAt(styles, stage, 'visibility', 1280), 'visible', 'on a desktop the list is beside the step');
});

test('cook mode: a long step can be scrolled with the keyboard, and a low window keeps room for it', async () => {
  const { markup, close } = await cookMarkup();
  close();
  assert.equal(styleAt(styles, '.cook-stage', 'overflow-y'), 'auto');
  assert.match(markup, /<section class="cook-stage" aria-label="[^"]+" tabindex="0">/);
  assert.match(styleAt(styles, '.cook-stage:focus-visible', 'outline-offset') ?? '', /^-/, 'the bars above and below would cover a ring outside it');
  // Plain `center` lets a step that is taller than the stage stick out at the top, where nothing scrolls to it.
  assert.equal(styleAt(styles, '.cook-stage', 'align-content'), 'safe center');
  // At 400% zoom (1280 × 720) the bar and the foot alone are taller than the window: the dialog scrolls, the step stays.
  assert.match(styleAt(styles, '.cook-body', 'min-height'), /^[1-9]\d*rem$/);
});

test('cook mode says where you are when it opens, and has a heading', async () => {
  const { markup, close } = await cookMarkup();
  close();
  assert.match(html, /<dialog class="cook" id="cook" aria-label="Cook mode" aria-describedby="cook-where cook-text">/);
  for (const id of ['cook-where', 'cook-text']) assert.ok(markup.includes(`id="${id}"`), id);
  assert.match(markup, /<h2 class="cook-recipe">/, 'the parts in the ingredient list are h3');
});

test('cook mode: Watch step answers to the words on it, and no button there cuts its words off', async () => {
  const { watch, close } = await cookMarkup();
  const [words, name] = [/<span>([^<]+)<\/span>/.exec(watch.innerHTML)[1], watch.getAttribute('aria-label')];
  close();
  assert.equal(words, 'Watch step (0:17)');
  assert.ok(name.startsWith(words), `"${name}" does not hold "${words}", which is what a reader says to press it`);
  for (const prop of ['overflow', 'text-overflow']) assert.equal(styleAt(styles, '.cook-tools .btn span', prop), undefined);
  assert.equal(styleAt(styles, '.cook-tools .btn', 'white-space'), 'normal', 'the words wrap inside the button');
  // The switch gives way before the Exit button leaves the window.
  assert.notEqual(styleAt(styles, '.cook-bar .switch', 'white-space'), 'nowrap');
  assert.notEqual(styleAt(styles, '.cook-bar .switch', 'flex'), 'none');
});

test('forced colours: the current section and a pressed filter or factor are marked, not only filled', async () => {
  const marked = async (file, selector) => rulesOf(await read(file))
    .some((r) => r.media === '@media (forced-colors: active)' && r.selectors.includes(selector) && /Highlight/.test(r.style.border ?? ''));
  for (const [file, selector] of [
    ['public/styles.css', ".nav a[aria-current='page']"],
    ['public/features/filters.css', '.rbf-filters .rbf-chip[aria-pressed="true"]'],
    ['public/features/scale.css', '.rbf-scale .rbf-btn[aria-pressed="true"]'],
  ]) assert.ok(await marked(file, selector), `${selector} looks like the others`);
});

test('in a 320px window a name keeps a column of its own beside a long amount, creator or status', async () => {
  const packs = rulesOf(await read('public/features/packs.css'));
  for (const [rules, selector] of [[styles, '.ing'], [packs, '.rb-packs .pk-row']]) {
    const columns = styleAt(rules, selector, 'grid-template-columns');
    assert.match(columns, /^\S+ minmax\(6\.5em, 1fr\) auto$/, `${selector}: ${columns}`);
  }
  assert.notEqual(styleAt(packs, '.rb-packs .pk-badge', 'white-space'), 'nowrap', '"Already in your bank" wraps');
  // The title's column leaves about 78px: a creator who is one long word ("Elburritomonster") must break there too,
  // or the list scrolls sideways.
  assert.equal(styleAt(packs, '.rb-packs .pk-row .pk-sub', 'overflow-wrap'), 'anywhere');
  const shop = rulesOf(await read('public/features/shopping-list.css'));
  assert.equal(styleAt(shop, '.rbf-purchase .rbf-pantry-edit .rbf-btn', 'white-space'), 'normal', '"Reset to salt, black pepper, cooking oil" wraps');
});

test('a pack: the link to the recipe you already have is a 44px target on a touch screen', async () => {
  const packs = rulesOf(await read('public/features/packs.css'));
  assert.equal(styleAt(packs, '.rb-packs .pk-sub a', 'min-height'), 'var(--pk-tap)');
  assert.match(styleAt(packs, '.rb-packs .pk-sub a', 'display'), /flex/);
});

test('a page that could not be drawn, and an editor route with nothing to edit, have an h1 too', async () => {
  const app = await read('public/app.js');
  const failed = app.slice(app.indexOf('function renderFailed('), app.indexOf('function renderCustom('));
  assert.match(failed, /stateBlock\(\{\s*page: true,/);
  const { install } = await import('../public/features/editor-feature.js');
  const routes = new Map();
  install({
    addRoute: (name, def) => routes.set(name, def), on() {}, queue: () => [], recipe: () => undefined, recipes: () => [], esc: (s) => s, icon: () => '',
  });
  for (const [name, param] of [['edit', 'no-such-recipe'], ['new', 'gone-queue-id']]) {
    const root = { innerHTML: '' };
    routes.get(name).render(root, param);
    assert.deepEqual([count(root.innerHTML, 'h1'), count(root.innerHTML, 'h2')], [1, 0], `#/${name}/${param}`);
  }
});
