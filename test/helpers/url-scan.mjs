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

/**
 * True when the code after a line break carries on the expression before it: either side has an operator.
 * Comments at the start of `after` are skipped, so a comment line between a call and `|| fallback` is no end.
 */
function continues(before, after) {
  const code = after.replace(/^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/, '');
  return /(?:[-+*/%&|^!~?:,<>=.]|\?\?)\s*$/.test(before) || /^(?!\/[/*])(?:[-+*/%&|^?:,<>=.]|\?\.)/.test(code);
}

/**
 * Index where the statement starting at `i` ends: a `;`, a bracket it did not open, or a line break that does
 * not carry the expression on. Strings, templates and brackets are skipped whole, line breaks inside them
 * included; a `//` comment is not part of the value.
 */
function statementEnd(src, i) {
  let line = i;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    const comment = c === '/' && src[j + 1] === '/';
    if (c === '\n' || comment) {
      const eol = comment ? src.indexOf('\n', j) : j;
      if (eol < 0) return j;
      if (src.slice(i, j).trim() && !continues(src.slice(line, j), src.slice(eol + 1))) return j;
      j = eol;
      line = j + 1;
    } else if (c === '"' || c === "'") {
      j = endOfString(src, j);
      if (src[j] === '\n') j--; // an unclosed string stops at the line break, which is still read next
    } else if (c === '`') j = endOfTemplate(src, j);
    else if (CLOSERS[c]) {
      j = closing(src, j);
      if (j < 0) return src.length;
    } else if (c === ';' || c === ')' || c === ']' || c === '}') return j;
  }
  return src.length;
}

/**
 * Every bracket pair in the source, as `{ open, close, ch }`, brackets inside a template's `${…}` included.
 * Strings, comments and template text are skipped; a `${…}` itself is recorded with `ch: '${'`.
 */
function bracketPairs(src) {
  const pairs = [];
  const stack = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (stack.at(-1)?.ch === '`') {
      if (c === '\\') i++;
      else if (c === '`') stack.pop();
      else if (c === '$' && src[i + 1] === '{') stack.push({ ch: '${', open: ++i });
    } else if (c === '"' || c === "'") i = endOfString(src, i);
    else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      const end = src[i + 1] === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i + 2) + 1;
      i = end <= 0 ? src.length : end;
    }
    else if (c === '`' || CLOSERS[c]) stack.push({ ch: c, open: i });
    else if (c === ')' || c === ']' || c === '}') {
      const top = stack.at(-1);
      if (top && top.ch !== '`' && (CLOSERS[top.ch] ?? '}') === c) pairs.push({ ...stack.pop(), close: i });
    }
  }
  return pairs;
}

/**
 * True when the `=` of an assignment to a name at `at` is a default in a destructuring pattern or a parameter
 * list (`{ link = f(x) } = r`, `function g(link = f(x))`), read from the brackets around it: a pattern's closing
 * bracket is followed by `=`, `of` or `in`, or the pattern sits in another pattern or a parameter list; a
 * parameter list is followed by `=>`, or by `{` when no `if`, `for`, `while`, `switch` or `with` opens it (`catch (…)`
 * takes only a binding, so its brackets are a parameter list).
 */
function isDefault(src, pairs, at) {
  const inside = (pos) => pairs.filter((p) => p.open < pos && pos < p.close).reduce((a, p) => (!a || p.open > a.open ? p : a), null);
  const params = (p) => p.ch === '(' && (/^\s*=>/.test(src.slice(p.close + 1))
    || (/^\s*\{/.test(src.slice(p.close + 1)) && !/\b(?:if|for|while|switch|with)\s*$/.test(src.slice(0, p.open))));
  const pattern = (p) => {
    if (!p || (p.ch !== '{' && p.ch !== '[')) return false;
    if (/^\s*(?:=(?![=>])|(?:of|in)\b)/.test(src.slice(p.close + 1))) return true;
    const outer = inside(p.open);
    return !!outer && (pattern(outer) || params(outer));
  };
  const p = inside(at);
  return !!p && (pattern(p) || params(p));
}

/** `value` up to its first comma outside brackets, strings and templates: where a default ends. */
function untilComma(value) {
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '"' || c === "'") i = endOfString(value, i);
    else if (c === '`') i = endOfTemplate(value, i);
    else if (CLOSERS[c]) {
      i = closing(value, i);
      if (i < 0) return value;
    } else if (c === ',') return value.slice(0, i);
  }
  return value;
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
 * when every assignment to that name in the file is from a builder in the same way, and at least one of them is a
 * plain `=` (a destructured or parameter binding has none, so it never passes; nor is a default in either one,
 * `{ link = safeUrl(x) } = r`, which applies only when the value is undefined).
 */
export function rawUrlAttributes(src) {
  // Assignments to a local of that name, `||=`, `??=` and `&&=` included; any other compound assignment
  // (`+=`) adds to the value, so it never counts as built. `href="…"` in a template is attribute text, not an
  // assignment, so a quoted right-hand side is skipped (a string literal is code, not data from a file).
  // The right-hand side is read to the end of its statement, across line breaks (`= f(v)\n  || v.url`).
  // A destructuring or parameter default keeps any value that is not undefined, like `??=`: it is no plain `=`,
  // and its value ends at the next comma.
  let pairs;
  const assignments = (name) =>
    [...src.matchAll(new RegExp(`(?<![\\w$.])${name}\\s*(\\|\\||\\?\\?|&&|\\*\\*|<<|>>>?|[-+*/%&|^])?=(?![=>])(?!\\s*(?:["']|\\$\\{))`, 'g'))]
      .map((m) => {
        const start = m.index + m[0].length;
        const value = src.slice(start, statementEnd(src, start));
        if (!m[1] && isDefault(src, (pairs ??= bracketPairs(src)), m.index)) return { plain: false, value: untilComma(value) };
        return { plain: !m[1], value: !m[1] || ['||', '??', '&&'].includes(m[1]) ? value : `(${value}) + ${name}` };
      });
  // `||=` and `??=` keep a value that is already there (a parameter, a destructured binding), so a local is
  // safe only when at least one plain `=` gives it a built value, and every assignment, logical ones included,
  // is built.
  const checked = (name) => {
    const all = assignments(name);
    return all.some((a) => a.plain && built(a.value)) && all.every((a) => built(a.value));
  };
  // A browser trims the value before it reads the scheme, so a `${…}` after leading spaces starts the value,
  // and so does one after another `${…}` (which may be empty): `href=" ${a}"`, `href="${safeUrl(a)}${b}"`.
  const expressions = [...src.matchAll(/\b(?:href|src)\s*=\s*(["']?)\s*\$\{/gi)].flatMap((m) => {
    const found = [];
    let open = m.index + m[0].length - 1;
    for (;;) {
      const close = closing(src, open);
      found.push({ expr: src.slice(open + 1, close < 0 ? src.length : close), closed: close >= 0 });
      const next = close < 0 ? null : src.slice(close + 1).match(m[1] ? /^\s*\$\{/ : /^\$\{/);
      if (!next) return found;
      open = close + next[0].length;
    }
  });
  // An unclosed `${` cannot be read, so it is never safe; the rest of the source stands in for it.
  return expressions.filter(({ expr, closed }) => {
    if (!closed) return true;
    if (built(expr)) return false;
    const local = unwrapEsc(expr);
    return !(/^[A-Za-z_$][\w$]*$/.test(local) && checked(local));
  }).map(({ expr }) => expr);
}
