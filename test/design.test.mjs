// Static checks on the dashboard: there is no browser in CI, so these read the files and verify that the design
// contract (docs/design/DESIGN.md), the mount-point contract (docs/design/MOUNT-POINTS.md) and the module wiring hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { MOUNTS, REPEATED_MOUNTS, EVENTS } from '../lib/hub.mjs';
import { BREAKPOINTS } from '../lib/nav.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const PUBLIC = join(ROOT, 'public');
const read = (...parts) => readFile(join(ROOT, ...parts), 'utf8');
const exists = (path) => access(path).then(() => true, () => false);

const css = await read('public', 'styles.css');
const html = await read('public', 'index.html');
const mountDoc = await read('docs', 'design', 'MOUNT-POINTS.md');
const designDoc = await read('docs', 'design', 'DESIGN.md');

// Every script the browser loads from public/: path relative to public/ → source.
const scripts = new Map();
for (const dir of ['', 'ui', 'features']) {
  for (const f of await readdir(join(PUBLIC, dir))) {
    if (f.endsWith('.js')) scripts.set(join(dir, f), await read('public', dir, f));
  }
}
const allJs = [...scripts.values()].join('\n');

/** The text between the braces that follow the first occurrence of `selector {`. */
function block(source, selector) {
  const start = source.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no rule for ${selector}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`unbalanced braces after ${selector}`);
}

/** Declarations of a rule body as a Map of property → value. */
function declarations(body) {
  const map = new Map();
  for (const m of body.matchAll(/([a-z0-9-]+)\s*:\s*([^;]+);/g)) map.set(m[1], m[2].trim().replace(/\s+/g, ' '));
  return map;
}

const light = declarations(block(css, ':root'));
const darkSystem = declarations(block(css, ":root:not([data-theme='light'])"));
const darkChosen = declarations(block(css, ":root[data-theme='dark']"));

// Raw colours are allowed only where tokens are defined: the light rule, the two dark rules and the print palette.
const PALETTE_RULES = [
  ':root',
  ":root:not([data-theme='light'])",
  ":root[data-theme='dark']",
  ":root, :root[data-theme], :root:not([data-theme='light'])",
];
const componentCss = PALETTE_RULES.reduce((rest, selector) => rest.replace(block(css, selector), ''), css);

// ---------- tokens ----------

test('the light theme defines every token the contract names', () => {
  const required = [
    '--bg', '--surface', '--surface-2', '--surface-3', '--ink', '--ink-2', '--muted', '--line', '--line-strong',
    '--accent', '--accent-ink', '--accent-text', '--accent-soft', '--ok', '--ok-soft', '--warn', '--warn-soft',
    '--info', '--info-soft', '--danger', '--danger-soft', '--focus', '--stage', '--scrim',
    '--shadow-1', '--shadow-2', '--shadow-3',
    '--font-display', '--font-body', '--text-xs', '--text-sm', '--text-md', '--text-lg', '--text-xl', '--text-2xl',
    '--text-3xl', '--text-cook', '--lh-tight', '--lh-snug', '--lh-body', '--measure',
    '--s-1', '--s-2', '--s-3', '--s-4', '--s-5', '--s-6', '--s-7', '--s-8',
    '--r-sm', '--r-md', '--r-lg', '--r-pill', '--dur-1', '--dur-2', '--dur-3', '--ease',
    '--z-bar', '--z-sheet', '--z-toast', '--tap', '--gutter', '--content-max', '--bar-h',
  ];
  for (const name of required) assert.ok(light.has(name), `${name} is not defined on :root`);
  assert.equal(light.get('--tap'), '44px');
  assert.equal(light.get('--text-md'), '1rem', 'inputs and body stay at 16px');
  assert.equal(light.get('--measure'), '72ch');
  assert.equal(light.get('color-scheme'), 'light');
});

test('the two dark palettes (system preference and the toggle) are identical and only override light tokens', () => {
  assert.deepEqual([...darkSystem], [...darkChosen]);
  assert.equal(darkChosen.get('color-scheme'), 'dark');
  assert.ok(darkChosen.size > 20);
  for (const name of darkChosen.keys()) assert.ok(light.has(name), `${name} has no light value`);
});

test('every custom property used in the stylesheet is defined', () => {
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1]));
  assert.ok(used.size > 40);
  for (const name of used) assert.ok(defined.has(name), `${name} is used but never defined`);
});

test('component rules use tokens, not raw colours', () => {
  assert.ok(componentCss.length < css.length);
  const raw = componentCss.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? [];
  assert.deepEqual(raw, []);
});

// ---------- contrast (WCAG 2 relative luminance) ----------

function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `${hex} is not a 6-digit hex colour`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('the contrast formula matches known values', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
  assert.ok(Math.abs(contrast('#767676', '#ffffff') - 4.54) < 0.02);
});

const TEXT_PAIRS = [
  ['--ink', '--bg'], ['--ink', '--surface'], ['--ink-2', '--bg'], ['--ink-2', '--surface-2'],
  ['--muted', '--bg'], ['--muted', '--surface'], ['--muted', '--surface-2'], ['--muted', '--surface-3'],
  ['--accent-ink', '--accent'], ['--accent-text', '--accent-soft'], ['--accent-text', '--bg'], ['--accent-text', '--surface'],
  ['--ok', '--ok-soft'], ['--warn', '--warn-soft'], ['--info', '--info-soft'],
  ['--danger', '--danger-soft'], ['--danger', '--surface'],
  ['--bg', '--ink'],
];
const BOUNDARY_PAIRS = [['--line-strong', '--bg'], ['--line-strong', '--surface'], ['--focus', '--bg'], ['--focus', '--surface']];

for (const [themeName, theme] of [['light', light], ['dark', new Map([...light, ...darkChosen])]]) {
  test(`${themeName} theme: text pairs meet WCAG AA (4.5:1) and control boundaries meet 3:1`, () => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const ratio = contrast(theme.get(fg), theme.get(bg));
      assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
    for (const [fg, bg] of BOUNDARY_PAIRS) {
      const ratio = contrast(theme.get(fg), theme.get(bg));
      assert.ok(ratio >= 3, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  });
}

test('the current section has a bar in the strong accent, inside its link', () => {
  const link = declarations(block(css, '.nav a'));
  assert.equal(link.get('position'), 'relative', 'the bar is placed in the link');
  const bar = declarations(block(css, ".nav a[aria-current='page']::after"));
  assert.equal(bar.get('content'), "''");
  assert.equal(bar.get('position'), 'absolute');
  assert.equal(bar.get('height'), '3px');
  assert.equal(bar.get('background'), 'var(--accent-text)');
  // The row scrolls sideways and clips what sticks out of a link, so the bar sits on or above the link's lower edge.
  assert.match(bar.get('bottom') ?? '', /^(?:0|var\(--s-\d\)|\d+px)$/);
  for (const theme of [light, new Map([...light, ...darkChosen])]) {
    assert.ok(contrast(theme.get('--accent-text'), theme.get('--accent-soft')) >= 3, 'the bar shows on the fill');
  }
  const forced = block(css, '@media (forced-colors: active)');
  assert.match(forced, /\.nav a\[aria-current='page'\] \{ border: 2px solid Highlight; \}/);
});

test('a gray button stays readable: its own colours at full strength, in both themes', () => {
  const body = block(css, ".btn:disabled, .btn[aria-disabled='true']");
  const gray = declarations(body);
  assert.deepEqual([...gray], [
    ['border-color', 'var(--line)'], ['background', 'var(--surface-2)'], ['color', 'var(--muted)'], ['cursor', 'not-allowed'],
  ]);
  for (const [name, theme] of [['light', light], ['dark', new Map([...light, ...darkChosen])]]) {
    const ratio = contrast(theme.get('--muted'), theme.get('--surface-2'));
    assert.ok(ratio >= 4.5, `${name}: ${ratio.toFixed(2)}:1`);
  }
  // Same weight as the variants, so it must come after them to win over primary, danger and a pressed button.
  const at = css.indexOf(".btn:disabled, .btn[aria-disabled='true'] {");
  for (const other of ['.btn-primary {', '.btn-quiet {', '.btn-danger {', ".btn[aria-pressed='true'] {"]) assert.ok(css.indexOf(other) < at, other);
  assert.match(block(css, '@media (forced-colors: active)'), /\.btn:disabled, \.btn\[aria-disabled='true'\] \{ border-color: GrayText; color: GrayText; \}/,
    'without the fills, gray is a system colour');
});

// ---------- layout contract ----------

test('the stylesheet is mobile-first with exactly the contract breakpoints', () => {
  const widths = new Set([...css.matchAll(/@media[^{]*\(min-width:\s*(\d+)px\)/g)].map((m) => Number(m[1])));
  assert.deepEqual([...widths].sort((a, b) => a - b), Object.values(BREAKPOINTS));
  assert.doesNotMatch(css, /@media[^{]*max-width/, 'no max-width media queries: each step adds to the one below');
});

test('the shell paints to the edge and caps content with padding, not width', () => {
  assert.match(block(css, 'html'), /background:\s*var\(--bg\)/);
  assert.match(block(css, 'body'), /background:\s*transparent/);
  for (const selector of ['.topbar', 'main', '.footer']) {
    const body = block(css, selector);
    assert.doesNotMatch(body, /max-width/, `${selector} must not have a max-width`);
    assert.match(body, /padding-inline:[^;]*var\(--content-max\)/, `${selector} caps content with padding`);
    assert.match(body, /safe-area-inset-left/, `${selector} respects the side safe areas`);
  }
});

test('reduced motion, print, focus and safe areas are handled', () => {
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media print/);
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

/**
 * True when a declaration block hides the outline: `outline`, `outline-style` or `outline-width` with a `none`
 * or zero-width token (`outline: 0`, `outline: 0 none`, `outline-width: 0px`). Function arguments such as
 * `rgb(0 0 0)` are not tokens of the outline itself. Comments are dropped first, and CSS names and keywords are
 * read in any case (`OUTLINE: None`), as browsers do.
 */
const hidesOutline = (body) => [...body.replace(/\/\*[\s\S]*?\*\//g, ' ')
  .matchAll(/(?:^|;)\s*outline(?:-style|-width)?\s*:([^;]*)/gi)].some(([, value]) => {
  let v = value.replace(/!important/i, ' ');
  while (/[\w-]+\([^()]*\)/.test(v)) v = v.replace(/[\w-]+\([^()]*\)/g, ' ');
  return v.trim().split(/\s+/).some((t) => t.toLowerCase() === 'none' || /^[+-]?(?:0+\.?0*|\.0+)(?:[a-z]+)?$/i.test(t));
});

test('main keeps a visible focus ring for keyboard readers (#33)', () => {
  // main (tabindex="-1") takes focus from the skip link and on route changes. The browser only matches
  // :focus-visible there after a key press, so the ring shows for keyboard readers and not after a click or tap.
  for (const m of css.matchAll(/([^{}]*main[^{}]*:focus-visible[^{}]*)\{([^}]*)\}/g)) {
    assert.ok(!hidesOutline(m[2]), `${m[1].trim()} hides the focus ring`);
  }
  const ring = block(css, 'main:focus-visible');
  assert.match(ring, /outline-offset:\s*-/, 'the ring is drawn inside main, which spans the page');
  // DESIGN.md: never set outline: none on main. Only a click or tap focus may drop it, and only by name.
  for (const body of ['outline: none', 'outline:0', 'outline: 0 none', 'outline: none 0', 'outline: 0px solid red',
    'color: red;\n  outline: 0 !important', 'outline-style: none', 'outline-width: 0', 'outline-width: 0px',
    'outline: None', 'OUTLINE: 0', 'Outline-Style: NONE']) {
    assert.ok(hidesOutline(body), `${body} hides the ring`);
  }
  for (const body of ['outline: 2px solid var(--focus)', 'outline: 0.5px solid red', 'outline: 2px solid rgb(0 0 0)',
    'outline: 2px solid #000', 'outline-offset: 0', 'outline-offset: -2px',
    'outline: 2px /* none */ solid var(--focus)', 'outline: 2px /* 0 */ solid red']) {
    assert.ok(!hidesOutline(body), `${body} keeps the ring`);
  }
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!hidesOutline(body)) continue;
    for (const selector of selectors.split(',').map((s) => s.trim())) {
      const target = selector.split(/\s*[\s>+~]\s*/).at(-1);
      if (!/^main(?![\w-])/.test(target)) continue;
      assert.equal(target, 'main:focus:not(:focus-visible)', `${selector} hides main's focus ring`);
    }
  }
  assert.match(designDoc, /`main` shows the focus ring/, 'DESIGN.md records the rule');
});

test('controls take their minimum size from the tap token', () => {
  for (const selector of ['.btn', '.chip', '.segmented button', '.search input', '.ing', '.ts', '.back', '.nav a', '.switch']) {
    assert.match(block(css, selector), /min-height:\s*var\(--tap\)/, `${selector} needs min-height: var(--tap)`);
  }
});

// ---------- index.html ----------

test('index.html keeps what the static build, phones and the modules rely on', () => {
  assert.ok(html.includes('<html lang="en">'), 'scripts/build-static.mjs replaces this exact tag');
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
  assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
  assert.match(html, /<main id="view" tabindex="-1"/);
  const hosts = [...html.matchAll(/(?:src|href)="(https?:\/\/[^/"]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hosts)].sort(), ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
    'the only third-party hosts are the font ones the repo already used');
});

test('the page does not wait for the font host: on a weak signal it would stay blank until that request ends', () => {
  const always = html.replace(/<noscript>.*?<\/noscript>/gs, '');
  const links = [...always.matchAll(/<link\b[^>]*>/g)].map(([tag]) => tag).filter((tag) => /rel="stylesheet"/.test(tag));
  const remote = links.filter((tag) => /href="https?:/.test(tag));
  assert.equal(remote.length, 1);
  for (const tag of remote) assert.match(tag, / media="print" onload="this\.media='all'"/);
  assert.ok(links.some((tag) => /href="\/styles\.css"/.test(tag) && !/media=/.test(tag)), 'the own stylesheet does block: no unstyled page');
  assert.match(html, /<noscript><link href="https:\/\/fonts\.googleapis\.com[^>]* rel="stylesheet"><\/noscript>/);
});

test('the page links every feature stylesheet itself, after its first paint and before the app starts', async () => {
  // Added only when a page opened, its buttons were small and its lines unstyled until the file was in.
  const dir = join(ROOT, 'public', 'features');
  const added = new Set();
  for (const file of (await readdir(dir)).filter((f) => /\.m?js$/.test(f))) {
    const text = await readFile(join(dir, file), 'utf8');
    for (const m of text.matchAll(/new URL\(\s*'\.\/([^']+\.css)',\s*import\.meta\.url\s*\)/g)) added.add(m[1]);
  }
  assert.ok(added.size >= 9);
  const linked = [...html.matchAll(/<link rel="stylesheet" href="\/features\/([^"]+)"[^>]*>/g)];
  assert.deepEqual(linked.map((m) => m[1]).sort(), [...added].sort());
  const main = html.indexOf('<main id="view"');
  const app = html.indexOf('<script type="module" src="/app.js">');
  // Home and a recipe draw with these; a slow file of another page must not hold them up.
  const first = ['filters.css', 'today.css', 'scale.css'];
  for (const m of linked) {
    assert.ok(m.index > main && m.index < app, `${m[1]}: the loading page does not wait for it`);
    if (first.includes(m[1])) assert.doesNotMatch(m[0], /media=/, `${m[1]}: the app waits for it`);
    else assert.match(m[0], / media="print" onload="this\.media='all'">/, `${m[1]}: comes in the background`);
  }
  // The editor looks for its own mark before it adds the file.
  assert.match(html, /href="\/features\/recipe-editor\.css" data-recipe-editor-css /);
  // Another page opened first waits for its styles, but not for long.
  assert.match(scripts.get('app.js'), /if \(hub\.route\(parseRoute\(location\.hash, hub\.routeNames\(\)\)\.name\)\) await stylesIn\(1000\);\s*booted = true;/);
  // A stylesheet that failed is not asked for again by itself, so Try again asks with a fresh link.
  assert.match(scripts.get('app.js'), /renderError\(\(\) => \{ renderLoading\(\); askStylesAgain\(\); boot\(\); \}\);/);
  assert.match(scripts.get('app.js'), /if \(!link\.sheet\) link\.replaceWith\(link\.cloneNode\(\)\);/);
});

test('every element id the scripts and the stylesheet look up exists in the markup', () => {
  const defined = new Set([...`${html}\n${allJs}`.matchAll(/\bid="([a-z][a-z0-9-]*)"/g)].map((m) => m[1]));
  const fromJs = [...allJs.matchAll(/\$\(\s*['"`]#([a-z][a-z0-9-]*)/g)].map((m) => m[1]);
  const fromCss = [...componentCss.matchAll(/(?:^|[\s,>+~])#([a-z][a-z0-9-]*)/gm)].map((m) => m[1]);
  assert.ok(fromJs.length > 40);
  for (const id of new Set([...fromJs, ...fromCss])) assert.ok(defined.has(id), `#${id} is looked up but never rendered`);
});

// ---------- module wiring ----------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function exportsName(source, name) {
  const n = escapeRe(name);
  return new RegExp(`export\\s+(?:async\\s+)?(?:const|let|function|class)\\s+${n}(?![\\w$])`).test(source)
    || new RegExp(`export\\s*\\{[^}]*(?<![\\w$])${n}(?![\\w$])[^}]*\\}`).test(source);
}

function resolveImport(spec, fromFile) {
  if (spec.startsWith('/lib/')) return join(ROOT, spec);
  if (spec.startsWith('/')) return join(PUBLIC, spec);
  if (spec.startsWith('.')) return join(PUBLIC, dirname(fromFile), spec);
  return null;
}

test('exportsName recognises the export forms the code uses', () => {
  const sample = 'export const $ = 1;\nexport const $$ = 2;\nexport async function load() {}\nexport { ingredientKeys };\nconst hidden = 1;';
  assert.equal(exportsName(sample, '$'), true);
  assert.equal(exportsName(sample, '$$'), true);
  assert.equal(exportsName(sample, 'load'), true);
  assert.equal(exportsName(sample, 'ingredientKeys'), true);
  assert.equal(exportsName(sample, 'hidden'), false);
  assert.equal(exportsName(sample, 'loa'), false);
});

test('every import in public/ resolves to a file that exports the imported names; there are no dependencies', async () => {
  let checked = 0;
  for (const [file, raw] of scripts) {
    const source = raw.replace(/^\s*\/\/.*$/gm, '');
    const imports = [
      ...[...source.matchAll(/\bimport\s*(?:\{([^}]*)\}\s*from\s*)?['"]([^'"]+)['"]/g)].map((m) => [m[2], m[1] ?? '']),
      ...[...source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => [m[1], '']),
    ];
    for (const [spec, names] of imports) {
      const target = resolveImport(spec, file);
      assert.ok(target, `${file}: "${spec}" is a bare specifier; the dashboard has no dependencies`);
      assert.ok(await exists(target), `${file}: ${spec} does not exist`);
      const targetSource = await readFile(target, 'utf8');
      for (const name of names.split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        assert.ok(exportsName(targetSource, name), `${file}: ${spec} does not export ${name}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 60, `only ${checked} imported names were checked`);
});

test('the scripts keep the partial-recipe copy honest and avoid unsafe sinks', () => {
  // Partial can mean access failed, not that the creator withheld the method (see test/partial-copy.test.mjs).
  assert.doesNotMatch(allJs, /the creator held details back/i);
  // prompt() is the documented last-resort clipboard fallback and must stay the only one.
  assert.equal((allJs.match(/\bprompt\(/g) ?? []).length, 1);
  assert.doesNotMatch(allJs, /\beval\(|document\.write\(/);
});

// ---------- mount points ----------

test('every mount point is rendered and documented', () => {
  const markup = `${html}\n${allJs}`;
  for (const [name, id] of Object.entries(MOUNTS)) {
    assert.ok(markup.includes(`id="${id}"`), `mount "${name}": no element with id ${id}`);
    assert.ok(markup.includes(`data-mount="${name}"`), `mount "${name}": element lacks data-mount`);
    assert.ok(mountDoc.includes(`\`#${id}\``), `mount "${name}": #${id} is not in MOUNT-POINTS.md`);
    assert.ok(mountDoc.includes(`\`${name}\``), `mount "${name}" is not named in MOUNT-POINTS.md`);
  }
  for (const name of REPEATED_MOUNTS) {
    assert.ok(allJs.includes(`data-mount="${name}"`), `repeated mount "${name}" is not rendered`);
    assert.ok(mountDoc.includes(`[data-mount="${name}"]`), `repeated mount "${name}" is not in MOUNT-POINTS.md`);
  }
  assert.match(css, /\.mount:empty\s*\{\s*display:\s*none/);
});

test('every event is dispatched and documented', () => {
  for (const name of EVENTS) {
    assert.ok(allJs.includes(`emit('${name}'`), `rb:${name} is never dispatched`);
    assert.ok(mountDoc.includes(`\`rb:${name}\``), `rb:${name} is not in MOUNT-POINTS.md`);
  }
  const dispatched = new Set([...allJs.matchAll(/\bemit\('([a-z-]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...dispatched].sort(), [...EVENTS].sort(), 'no undocumented events');
});

test('the rb API documented for features is what app.js hands out', async () => {
  const app = scripts.get('app.js');
  const members = [
    'version', 'isStatic', 'recipes', 'recipe', 'unreadable', 'queue', 'filters', 'current', 'mount', 'mounts', 'on',
    'addFilter', 'refresh', 'addRoute', 'navigate', 'reload', 'confirmSaved', 'store', 'toast', 'copy', 'copyButton',
    'explainDisabled', 'undoToast', 'esc', 'icon',
  ];
  const api = block(app, 'const rb =');
  // Both ways: a member app.js hands out but this list leaves out goes untested (#33: reload was missing).
  const given = [...api.matchAll(/^ {2}([A-Za-z]+)\b/gm)].map((m) => m[1]);
  assert.deepEqual([...given].sort(), [...members].sort(), 'the members of rb in app.js');
  for (const m of members) {
    assert.match(api, new RegExp(`(?:^|\\n)\\s{2}${m}\\b`), `rb.${m} is missing from app.js`);
    assert.ok(mountDoc.includes(`rb.${m}`), `rb.${m} is not in MOUNT-POINTS.md`);
  }
  assert.equal((await read('public', 'features', 'index.js')).includes('export const features = ['), true);
});
