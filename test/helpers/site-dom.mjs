// Just enough of a browser for the website's page scripts (site/js/main.js, copy.js, hero-boot.js) in node:test:
// elements by id, matchMedia lists that can be switched, IntersectionObserver instances the test drives by
// hand, and window events. installHeroStub() swaps hero-boot.js's `import('./hero.js')` (three.js from a CDN)
// for test/helpers/hero-stub.mjs, so the boot path runs without WebGL or a network.

import { registerHooks } from 'node:module';

/** Adds addEventListener / dispatchEvent and `fire(type)` to a plain object. */
function events(target) {
  const listeners = {};
  target.addEventListener = (type, fn) => (listeners[type] ??= []).push(fn);
  target.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); };
  target.dispatchEvent = (event) => { for (const fn of listeners[event.type] ?? []) fn(event); return true; };
  target.fire = (type) => target.dispatchEvent({ type });
  return target;
}

function element(id, tagName = 'div') {
  const classes = new Set();
  const attrs = {};
  const node = events({
    id,
    tagName,
    hidden: false,
    dataset: {},
    // Children are elements or { textContent }; an innerHTML is kept as one node with its tags taken out.
    childNodes: [],
    get textContent() { return this.childNodes.map((n) => n.textContent).join(''); },
    set textContent(text) { this.childNodes = text === '' ? [] : [{ textContent: String(text) }]; },
    set innerHTML(html) { this.childNodes = [{ html, textContent: html.replace(/<[^>]*>/g, '') }]; },
    append(...nodes) { for (const n of nodes) { n.parentNode = this; this.childNodes.push(n); } },
    replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); },
    after(node) { node.parentNode = this.parentNode; this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this) + 1, 0, node); },
    focus() { globalThis.document.activeElement = this; },
    select() { this.selected = true; },
    style: { removeProperty() {} },
    offsetParent: {},
    classes,
    attrs,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => ((force ?? !classes.has(c)) ? classes.add(c) : classes.delete(c)),
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    removeAttribute: (k) => { delete attrs[k]; },
    toggleAttribute: (k, force) => { if (force) attrs[k] = ''; else delete attrs[k]; },
    appendChild(child) { this.append(child); return child; },
    remove() {
      if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((n) => n !== this);
      this.parentNode = null;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }),
  });
  // Not enumerable: a failed assert.equal on an element prints every enumerable link, and with links in both
  // directions that can fill the memory. An inspect.custom method does not help, assert ignores it. Compare elements
  // with assert.ok(a === b, '…').
  return Object.defineProperty(node, 'parentNode', { value: null, writable: true });
}

/**
 * Installs a fresh document, window (globalThis), matchMedia and IntersectionObserver with one element per id.
 * Returns { els, document, media(query), observers, restore() }: `media` is the installed matchMedia, and
 * restore() puts back every global the install replaced (call it in t.after, so tests can share a process).
 */
export function installSiteDom(ids) {
  const els = Object.fromEntries(ids.map((id) => [id, element(id)]));
  const lists = {};
  const observers = [];
  class IntersectionObserver {
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    unobserve() {}
    disconnect() {}
  }
  const body = element('body');
  const document = events({
    readyState: 'complete',
    activeElement: null,
    body,
    documentElement: element('html'),
    getElementById: (id) => els[id] ?? body.childNodes.find((n) => n.id === id) ?? null,
    createElement: (tag) => element('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  document.documentElement.scrollHeight = 5000;
  const matchMedia = (query) => (lists[query] ??= events({ matches: false, media: query }));
  const globals = events({
    window: globalThis,
    document,
    matchMedia,
    IntersectionObserver,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    requestIdleCallback: (fn) => fn(),
    scrollX: 0,
    scrollY: 0,
    innerHeight: 800,
  });
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
  return { els, document, media: matchMedia, observers, restore };
}

/** Lets pending promises and dynamic imports finish. */
export async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
}

let stubInstalled = false;

/**
 * Makes hero-boot.js load test/helpers/hero-stub.mjs instead of hero.js, as a fresh module on every import (so
 * a test can hold each import pending). Returns the stub's controls, reset for each test with resetHeroStub().
 */
export function installHeroStub() {
  if (!stubInstalled) {
    stubInstalled = true;
    const stub = new URL('./hero-stub.mjs', import.meta.url).href;
    let n = 0;
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier === './hero.js' && context.parentURL?.includes('/site/js/hero-boot.js')) {
          return { url: `${stub}?n=${++n}`, shortCircuit: true };
        }
        return next(specifier, context);
      },
    });
  }
  return resetHeroStub();
}

/**
 * Controls of the stub: `gate` (a promise the next import waits for), `webgl` (webgl2Available's answer),
 * `fail` (mountHero rejects at once), `holdReady` (the mounted api's `ready` waits for the record's ready()),
 * and `mounts`, one record per mountHero call: { theme, reduce, onLost, resolve(), reject(), ready(), api }.
 */
export function resetHeroStub() {
  globalThis.__heroStub = { gate: null, webgl: true, fail: false, holdReady: false, mounts: [] };
  return globalThis.__heroStub;
}

/** Replaces setTimeout and clearTimeout for one test. Returns tick(ms), which runs what is due, in order. */
export function installClock(t) {
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  t.after(() => Object.assign(globalThis, saved));
  const timers = new Set();
  let now = 0;
  globalThis.setTimeout = (fn, ms = 0) => { const timer = { fn, at: now + ms }; timers.add(timer); return timer; };
  globalThis.clearTimeout = (timer) => { timers.delete(timer); };
  return (ms) => {
    const end = now + ms;
    for (;;) {
      const [next] = [...timers].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at);
      if (!next) break;
      timers.delete(next);
      now = next.at;
      next.fn();
    }
    now = end;
  };
}
