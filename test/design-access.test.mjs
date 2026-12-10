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
