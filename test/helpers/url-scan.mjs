// The raw-URL attribute scan behind test/safe-url.test.mjs. Not a test file itself.
// A static scan of source text: it finds every `${…}` written into an href or src attribute and keeps the
// ones it cannot prove come from a safe builder.

const BUILDER_NAMES = ['safeUrl', 'watchUrl', 'embedUrl', 'thumbnailUrl', 'recipeHash', 'queueHash'];
const CLOSERS = { '(': ')', '[': ']', '{': '}' };

/** Index of the quote that ends the string opening at `i`, or the end of the source. */
function endOfString(src, i) {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '\\') j++;
    else if (src[j] === src[i] || src[j] === '\n') return j;
  }
  return src.length;
}

/** Index of the backtick that ends the template opening at `i`. A `${…}` inside it is skipped whole. */
function endOfTemplate(src, i) {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '\\') j++;
    else if (src[j] === '`') return j;
    else if (src[j] === '$' && src[j + 1] === '{') {
      j = closing(src, j + 1);
      if (j < 0) return src.length;
    }
  }
  return src.length;
}

/** Index of the bracket that closes the one at `open`, skipping strings and nested templates; -1 if none. */
function closing(src, open) {
  const stack = [CLOSERS[src[open]]];
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") i = endOfString(src, i);
    else if (c === '`') i = endOfTemplate(src, i);
    else if (CLOSERS[c]) stack.push(CLOSERS[c]);
    else if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return i;
    }
  }
  return -1;
}

/** The arguments when `value` is one call to `name` and nothing else (`f(a) || b` is not), else null. */
function wholeCall(value, names) {
  const m = value.match(new RegExp(`^(?:${names.join('|')})\\s*\\(`));
  if (!m) return null;
  return closing(value, m[0].length - 1) === value.length - 1 ? value.slice(m[0].length, -1).trim() : null;
}

/** `esc(x)` → `x`; anything else as it is. */
const unwrapEsc = (value) => wholeCall(value.trim(), ['esc']) ?? value.trim();

/**
 * True when a builder makes the whole value: `safeUrl(x)`, `esc(safeUrl(x))`, or a guard such as
 * `v && embedUrl(v)`. A fallback (`embedUrl(v) || v.url`) or anything after the call is not.
 */
function built(value) {
  const v = unwrapEsc(value).replace(/^[\w$.]+\s*&&\s*/, '');
  return wholeCall(v, BUILDER_NAMES) != null;
}

/**
 * The href/src template expressions that do not pass their value through a safe builder: safeUrl or
 * watchUrl; embedUrl or thumbnailUrl (lib/video.mjs), which write the scheme and host themselves; or
 * recipeHash or queueHash (lib/nav.mjs), which write an in-page `#/` route. The builder must make the
 * whole value. Every expression counts, whatever its name (`esc(r.video)` names no URL but is one), and
 * each is read to its matching `}`, nested templates included. A plain local (`esc(videoUrl)`) passes only
 * when every assignment to that name in the file is from a builder in the same way.
 */
export function rawUrlAttributes(src) {
  // Assignments to a local of that name. `href="…"` in a template is attribute text, not an assignment, so a
  // quoted right-hand side is skipped (a string literal is code, not data from a file).
  const assignments = (name) =>
    [...src.matchAll(new RegExp(`(?<![\\w$.])${name}\\s*=(?![=>])(?!\\s*(?:["']|\\$\\{))([^;\\n]*)`, 'g'))].map((m) => m[1]);
  const checked = (name) => {
    const all = assignments(name);
    return all.length > 0 && all.every(built);
  };
  const expressions = [...src.matchAll(/\b(?:href|src)\s*=\s*["']?\$\{/gi)].map((m) => {
    const open = m.index + m[0].length - 1;
    const close = closing(src, open);
    return { expr: src.slice(open + 1, close < 0 ? src.length : close), closed: close >= 0 };
  });
  // An unclosed `${` cannot be read, so it is never safe; the rest of the source stands in for it.
  return expressions.filter(({ expr, closed }) => {
    if (!closed) return true;
    if (built(expr)) return false;
    const local = unwrapEsc(expr);
    return !(/^[A-Za-z_$][\w$]*$/.test(local) && checked(local));
  }).map(({ expr }) => expr);
}
