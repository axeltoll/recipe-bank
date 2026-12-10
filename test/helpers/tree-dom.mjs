// A small element tree for tests that drive a whole form: innerHTML is parsed, events bubble, and focus is lost
// when the focused element leaves the page or is disabled. Selectors are single compound ones (tag, #id, .class,
// [attr], [attr="v"], [attr^="v"], :disabled, :not(…)), which is all the recipe editor uses.

const VOID = new Set(['input', 'link', 'br', 'img']);
const unescapeHtml = (s) => s.replace(/&(lt|gt|quot|#39|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[e]);
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function matches(el, sel) {
  const parts = sel.match(/:not\([^)]*\)|:disabled|\[[^\]]*\]|[#.]?[\w-]+/g) ?? [];
  if (parts.join('') !== sel) throw new Error(`unsupported selector ${sel}`);
  return parts.every((p) => {
    if (p.startsWith(':not(')) return !matches(el, p.slice(5, -1));
    if (p === ':disabled') return el.disabled;
    if (p[0] === '#') return el.attrs.id === p.slice(1);
    if (p[0] === '.') return (el.attrs.class ?? '').split(/\s+/).includes(p.slice(1));
    if (p[0] !== '[') return el.tag === p;
    const [, name, op, value] = p.match(/^\[([\w-]+)(?:(\^?=)"(.*)")?\]$/);
    const has = el.attrs[name];
    const want = value?.replace(/\\(.)/g, '$1');
    return has !== undefined && (!op || (op === '=' ? has === want : has.startsWith(want)));
  });
}

class Element {
  constructor(page, tag, attrs = {}) {
    Object.assign(this, { tag, attrs, nodes: [], listeners: {}, typed: undefined });
    // Not enumerable: a failed assert.equal on an element follows every enumerable link, and these two lead to the
    // whole page again from every element (test/stand-in-dom.test.mjs). Compare elements with assert.ok(a === b, '…').
    Object.defineProperty(this, 'page', { value: page });
    Object.defineProperty(this, 'parentElement', { value: null, writable: true });
    this.dataset = new Proxy({}, {
      get: (_, k) => this.attrs[`data-${kebab(String(k))}`],
      set: (_, k, v) => { this.attrs[`data-${kebab(k)}`] = String(v); return true; },
    });
    this.classList = { toggle() {} };
    if (tag === 'template') this.content = new Element(page, 'fragment');
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  get children() { return this.nodes.filter((n) => typeof n !== 'string'); }
  get textContent() { return this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(v) { this.empty(); this.nodes = [String(v)]; }
  set innerHTML(html) {
    if (this.content) { this.content.innerHTML = html; return; }
    this.empty();
    let at = this;
    for (const [, text, close, tag, attrs] of html.matchAll(/([^<]+)|<(\/?)([a-z][\w]*)((?:"[^"]*"|[^>"])*)>/g)) {
      if (text) at.nodes.push(unescapeHtml(text));
      else if (close) at = at.parentElement ?? this;
      else {
        const el = new Element(this.page, tag, Object.fromEntries([...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], unescapeHtml(m[2] ?? '')])));
        at.append(el);
        if (!VOID.has(tag)) at = el;
      }
    }
  }

  get value() {
    if (this.typed !== undefined) return this.typed;
    if (this.tag === 'textarea') return this.textContent;
    if (this.tag === 'select') return (this.all('[selected]')[0] ?? this.children[0])?.attrs.value ?? '';
    return this.attrs.value ?? '';
  }
  set value(v) { this.typed = String(v); }

  append(...els) { this.insert(this.nodes.length, els); }
  before(...els) { this.parentElement.insert(this.parentElement.nodes.indexOf(this), els); }
  after(...els) { this.parentElement.insert(this.parentElement.nodes.indexOf(this) + 1, els); }
  insert(i, els) {
    for (const el of els) { el.remove(); el.parentElement = this; }
    this.nodes.splice(i, 0, ...els);
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.nodes.splice(this.parentElement.nodes.indexOf(this), 1);
    this.parentElement = null;
  }
  empty() { for (const el of this.children) el.parentElement = null; this.nodes = []; }

  all(sel) { return this.children.flatMap((el) => [...(matches(el, sel) ? [el] : []), ...el.all(sel)]); }
  querySelectorAll(sel) { return this.all(sel); }
  querySelector(sel) { return this.all(sel)[0] ?? null; }
  closest(sel) { return matches(this, sel) ? this : this.parentElement?.closest(sel) ?? null; }
  contains(el) { for (let o = el; o; o = o.parentElement) if (o === this) return true; return false; }

  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  dispatchEvent(event) {
    Object.defineProperty(event, 'target', { value: this });
    for (let el = this; el; el = event.bubbles ? el.parentElement : null) for (const fn of el.listeners[event.type] ?? []) fn(event);
    return true;
  }
  focus() { if (!this.disabled && this.page.body.contains(this)) this.page.focused = this; }
  scrollIntoView() {}
}
for (const name of ['disabled', 'hidden', 'open', 'readOnly']) {
  const attr = name.toLowerCase();
  Object.defineProperty(Element.prototype, name, {
    get() { return attr in this.attrs; },
    set(v) { if (v) this.attrs[attr] = ''; else delete this.attrs[attr]; },
  });
}
for (const [name, attr] of [['className', 'class'], ['id', 'id'], ['href', 'href'], ['rel', 'rel']]) {
  Object.defineProperty(Element.prototype, name, {
    get() { return this.attrs[attr] ?? ''; },
    set(v) { this.attrs[attr] = String(v); },
  });
}

/** Installs `document` (and the few other globals the editor reads) and returns it. */
export function installTreeDom() {
  const page = {};
  page.body = new Element(page, 'body');
  page.head = new Element(page, 'head');
  page.documentElement = new Element(page, 'html');
  page.createElement = (tag) => new Element(page, tag);
  page.querySelector = (sel) => page.head.querySelector(sel) ?? page.body.querySelector(sel);
  Object.defineProperty(page, 'activeElement', {
    get: () => (page.focused && !page.focused.disabled && page.body.contains(page.focused) ? page.focused : page.body),
  });
  globalThis.document = page;
  globalThis.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, '\\$&') };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  return page;
}
