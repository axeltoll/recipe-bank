// The one helper module shared by every feature module in this folder (week plan, shopping
// list, scaling, filters, household, budget, packs, recipe editor). Keep it independent of
// app.js: feature modules must also work on a standalone page (household-demo.html).
// No DOM access at import time, so the modules can be imported (and their render functions
// tested) in Node.

/** HTML-escape anything that came from a data file, oEmbed or the user. */
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** ' selected' when a and b are equal, for <option> markup. */
export const selected = (a, b) => (a === b ? ' selected' : '');

/** A form control's value by name, or '' when it is missing. */
export const field = (form, name) => form.elements.namedItem(name)?.value ?? '';

/** A form control's value as a number; NaN when blank. */
export const numberField = (form, name) => (field(form, name).trim() === '' ? NaN : Number(field(form, name)));

/**
 * A small decimal from a text field, with a point or a comma ("0.8", "0,8"); NaN when blank or not a number. Fields
 * where a decimal is normal are `type="text" inputmode="decimal"`: a number field takes its decimal sign from the
 * browser's language, and may drop the other one, so "0,8" would become 8.
 */
export const decimalField = (form, name) => {
  const typed = field(form, name).trim();
  return /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(typed) ? Number(typed.replace(',', '.')) : NaN;
};

/** Say what is wrong at the form control itself, in the browser's own message; allowResubmit takes it off again. */
export function refuseField(control, message) {
  const section = control?.closest?.('details');
  if (section) section.open = true; // the message cannot show in a closed section
  control?.setCustomValidity?.(message);
  control?.reportValidity?.();
}

/** For `input` events: a browser does not submit a form with a refused control, so any change in the form clears it. */
export const allowResubmit = (event) => {
  for (const control of event.target.form?.elements ?? []) control.setCustomValidity?.('');
};

/**
 * Redraw a page part with `draw`. What the reader has typed stays, except in the form `sent` that was just used, and an
 * open section stays open, except after a CSV import, which is done with it. Keyboard focus in a form stays too: another
 * tab can cause the redraw.
 */
export function keepTyped(element, draw, sent) {
  const fields = () => [...element.querySelectorAll('form input, form select, form textarea')];
  const typed = fields().map((f) => {
    const initial = f.defaultValue ?? [...(f.options ?? [])].find((o) => o.defaultSelected)?.value;
    return f.value === initial || (sent && f.form?.dataset.rbForm === sent) ? null : f.value;
  });
  const controls = () => [...element.querySelectorAll('form input, form select, form textarea, form button')];
  const focused = controls().indexOf(element.ownerDocument?.activeElement);
  const detailsOpen = sent !== 'shops-csv' && element.querySelector('details')?.open;
  draw();
  fields().forEach((f, i) => { if (typed[i] !== null) f.value = typed[i]; });
  if (detailsOpen) element.querySelector('details').open = true;
  controls()[focused]?.focus();
}

/**
 * Redraw with `draw` and keep the text field the reader is typing in. The focused field is found again by its
 * `data-keep` value and gets back its selection and keyboard focus. What the reader typed (a value that differs from the
 * one the last draw gave, `defaultValue`) is put back too, also when the redraw brought another value (another tab
 * stored one): the typed text is the reader's. A field the reader did not change takes the redraw's value, so a stale
 * number is never written over a newer one. A closed `<details>` around it opens. `sent` is the `data-keep` of a field
 * whose form was just submitted: it shows what the redraw gives, and its caller moves focus.
 */
export function keepFocusedField(element, draw, sent = null) {
  const at = (element.ownerDocument ?? globalThis.document)?.activeElement;
  const key = at && at !== element && element.contains?.(at) ? at.dataset?.keep : undefined;
  const typed = key != null && key !== sent
    ? { changed: at.value !== at.defaultValue, value: at.value, start: at.selectionStart, end: at.selectionEnd, direction: at.selectionDirection }
    : null;
  draw();
  if (!typed) return;
  const field = [...(element.querySelectorAll?.('[data-keep]') ?? [])].find((f) => f.dataset?.keep === key);
  if (!field) return; // it went with the redraw (its recipe left the plan)
  if (typed.changed) field.value = typed.value;
  const section = field.closest?.('details');
  if (section) section.open = true;
  field.focus?.();
  if (typed.start == null) return;
  try {
    field.setSelectionRange?.(typed.start, typed.end ?? typed.start, typed.direction ?? 'none');
  } catch {
    // a field without a text selection
  }
}

/** Today's date in the browser's own time zone, as YYYY-MM-DD. */
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------- storage: every read and write is wrapped in try/catch (private mode, full quota, blocked storage) ----------

/** localStorage, or null when the browser blocks it. */
export function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * JSON get/set over a storage object (default: localStorage). With `keepDamaged`, set() never writes over stored text
 * that is not JSON: it returns false, as when storage is full, until the reader starts again (startAgain). Use it for
 * what the reader entered; a mere convenience (the filters) may be repaired by the next write.
 */
export function makeStore(storage = defaultStorage(), { keepDamaged = false } = {}) {
  const store = {
    /** The stored text when it is not JSON, else null (also when storage is blocked). */
    damaged(key) {
      let raw = null;
      try {
        raw = storage?.getItem(key) ?? null;
        if (raw !== null) JSON.parse(raw);
        return null;
      } catch {
        return raw;
      }
    },
    get(key, fallback) {
      try {
        const raw = storage?.getItem(key);
        return raw == null ? fallback : JSON.parse(raw) ?? fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      if (keepDamaged && store.damaged(key) !== null) return false;
      try {
        storage?.setItem(key, JSON.stringify(value));
        return Boolean(storage);
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        storage?.removeItem?.(key);
      } catch {
        // storage that refuses is left as it is
      }
    },
  };
  return store;
}

/**
 * A getter for the storage a module should use: `options.storage` when the caller passed one
 * (even null, meaning "no storage"), else localStorage. A getter, because reading
 * globalThis.localStorage can itself throw.
 */
export function storageFor(options) {
  return () => (Object.hasOwn(options, 'storage') ? options.storage : globalThis.localStorage);
}

/**
 * Read JSON through a storageFor() getter: { value, state }. Never throws. `state` is
 *   'ok'           read (nothing stored is ok too: value is the fallback)
 *   'unavailable'  no storage, or reading it threw (blocked, private mode)
 *   'damaged'      stored text that is not JSON. A module must not write over it: that would destroy what was saved.
 */
export function readStoredState(storage, key, fallback) {
  let text;
  try {
    const target = storage();
    if (!target) return { value: fallback, state: 'unavailable' };
    text = target.getItem(key);
  } catch {
    return { value: fallback, state: 'unavailable' };
  }
  try {
    return { value: JSON.parse(text) ?? fallback, state: 'ok' };
  } catch {
    return { value: fallback, state: 'damaged' };
  }
}

/** Read JSON through a storageFor() getter: { value, available }; `available` is false when blocked or damaged. */
export function readStored(storage, key, fallback) {
  const { value, state } = readStoredState(storage, key, fallback);
  return { value, available: state === 'ok' };
}

// How long an unsaved change lasts: a module keeps it in memory, and the dashboard removes the module with its page.
/** The notice for a module whose saved record could not be read (readStoredState 'damaged'). */
export const DAMAGED_NOTICE = 'Saved data on this device could not be read and is kept as it is. Changes last until you leave this page.';
/** The notice for a module whose storage is blocked or full. */
export const UNKEPT_NOTICE = 'Storage unavailable or unreadable. Changes last until you leave this page.';

/**
 * One saved record that a module keeps in memory and writes whole, through a storageFor() getter. It knows the text it
 * last read or wrote, so a write never replaces a record this module has not seen.
 *   read(fallback)  { value, state }, as readStoredState()
 *   write(value)    'saved' | 'failed' (blocked or full) | 'damaged' (text that cannot be read is kept)
 *                   | 'newer' (saved elsewhere since: read() it, then write again)
 *   store           its makeStore(), for damaged() and startAgain()
 */
export function openRecord(storage, key) {
  const store = makeStore({
    getItem: (k) => storage().getItem(k), setItem: (k, v) => storage().setItem(k, v), removeItem: (k) => storage().removeItem(k),
  });
  let seen = null;
  return {
    store,
    read(fallback) {
      try {
        seen = storage().getItem(key);
      } catch {
        seen = null;
      }
      return readStoredState(storage, key, fallback);
    },
    write(value) {
      if (store.damaged(key) !== null) return 'damaged';
      try {
        const now = storage().getItem(key);
        if (now != null && now !== seen) return 'newer';
        const text = JSON.stringify(value);
        storage().setItem(key, text);
        seen = text;
        return 'saved';
      } catch {
        return 'failed';
      }
    },
  };
}

/**
 * The saved texts that could not be read, each with its Start again button. `records`: [{ key, what, text }], where a
 * null text (makeStore().damaged) draws nothing. The line break after <textarea> is not part of its text in HTML.
 */
export const renderDamaged = (records) => records.filter((r) => r.text != null).map(({ key, what, text }) => `
    <div class="rb-damaged">
      <p class="rbf-muted">Your saved ${esc(what)} could not be read. Nothing is written over it until you start again. Its text, to copy what you want to keep:</p>
      <textarea readonly rows="3" aria-label="Saved text of your ${esc(what)}">
${esc(text)}</textarea>
      <button type="button" class="rbf-btn" data-rb-restart="${esc(key)}" aria-label="Start again with your ${esc(what)}">Start again</button>
    </div>`).join('');

/**
 * The Start again button: asks first (the text cannot be brought back), then removes the damaged text of `key` from
 * `store` (makeStore), so the module can write again. True when nothing damaged is left there. A record that another
 * tab has saved meanwhile stays.
 */
export function startAgain(store, key, what, ask = (words) => globalThis.confirm?.(words) === true) {
  if (!ask(`Start again with your ${what}? The saved text that could not be read is deleted. This cannot be undone.`)) return false;
  if (store.damaged(key) !== null) store.remove(key);
  return store.damaged(key) === null;
}

/** Write JSON through a storageFor() getter; false when storage is blocked or full. */
export function writeStored(storage, key, value) {
  try {
    storage().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ---------- DOM helpers (only called after mount) ----------

/** Add the module's stylesheet once. `href` is usually the module's own .css file resolved against import.meta.url. */
export function ensureStylesheet(href) {
  if (typeof document === 'undefined') return;
  for (const l of document.querySelectorAll('link[rel="stylesheet"]')) if (l.href === href) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

/**
 * Fire a bubbling CustomEvent from `target`. Uses the target's own window when it has one,
 * so it also works with test doubles and inside iframes.
 */
export function emit(target, name, detail) {
  const Event = target.ownerDocument?.defaultView?.CustomEvent ?? globalThis.CustomEvent;
  target.dispatchEvent(new Event(name, { detail, bubbles: true, composed: true }));
}

/** Copy text to the clipboard; resolves to true on success. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Say `words` in the status line (renderNotice) that a redraw has just put in `element`. A live region that arrives
 * with its words is not read out, so the line is emptied and the words go back in a moment later, as the dashboard's
 * announce() in ui/press.js does. A line that has been drawn again or written to since keeps what it has.
 */
export function sayStatus(element, words) {
  const line = element.querySelector?.('.rb-feature-status');
  if (!line || !words) return;
  line.textContent = '';
  setTimeout(() => {
    if (line.isConnected !== false && line.textContent === '') line.textContent = words;
  }, 50);
}

/** A status line plus an optional list of errors, escaped. */
export function renderNotice(message, errors = []) {
  return `<p class="rb-feature-status" role="status">${esc(message)}</p>${errors.length
    ? `<ul class="rb-feature-errors" role="alert">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
    : ''}`;
}
