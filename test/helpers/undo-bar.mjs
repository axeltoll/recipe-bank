// The Undo toast of public/ui/press.js on the stand-in page of ui-dom.mjs: the real module, with a bar a test can
// press. Call it after installBrowser() and before importing the views.

/** Returns { events, text(), open(), press(), closePage() }: the document's events, what the bar says, whether it shows. */
export function installUndoBar(dom) {
  const pageListeners = {};
  const events = [];
  const node = () => {
    const classes = new Set();
    const parts = new Map();
    const listeners = {};
    return {
      dataset: {}, className: '', textContent: '', innerHTML: '', inert: false, listeners,
      classList: {
        toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
        contains: (name) => classes.has(name),
      },
      setAttribute() {}, append() {}, contains: () => false,
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      querySelector(sel) { return parts.get(sel) ?? parts.set(sel, node()).get(sel); },
    };
  };
  let bar = null;
  dom.document.createElement = node;
  dom.document.dispatchEvent = (e) => { events.push(e); };
  dom.document.body = { append() {}, querySelector: () => null };
  dom.get('view').querySelectorAll = () => [];
  dom.get('toast').before = (el) => { bar = el; };
  globalThis.window = new EventTarget();
  globalThis.CSS = { escape: String };
  globalThis.addEventListener = (type, fn) => { (pageListeners[type] ??= []).push(fn); };
  return {
    events,
    text: () => bar?.querySelector('.undo-label').textContent ?? '',
    open: () => Boolean(bar?.classList.contains('show')),
    press() { for (const fn of bar.querySelector('.undo-btn').listeners.click) fn({}); },
    closePage() { for (const fn of pageListeners.pagehide) fn(); },
  };
}
