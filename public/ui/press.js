// The button patterns of docs/design/BUTTONS.md in the DOM: "Copied", gray with a reason, and Undo.
// The timing is in /lib/press.mjs. Feature modules get these through `rb`.
import { createFlash, createUndo, writeClipboard } from '/lib/press.mjs';

const CHECK = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';

// A modal dialog makes the rest of the page inert, so whatever is shown or announced goes inside an open one.
const layerOf = (el) => el?.closest?.('dialog[open]') ?? document.body;
// The phone's filter sheet (ui/home.js) is modal without being a <dialog>: a screen reader may ignore what is outside
// it, so announcements go inside. What is only seen stays on the page, above the sheet: inside, `position: fixed`
// would be relative to the sheet while that slides in.
const regionLayerOf = (el) => el?.closest?.('dialog[open], [aria-modal="true"]') ?? document.body;

const sayTimers = new WeakMap(); // live region → the message it is about to say

/** Say `text` once to a screen reader, from a hidden live region near `el`. */
export function announce(text, el = null) {
  const layer = regionLayerOf(el);
  let region = layer.querySelector(':scope > .press-live');
  if (!region) {
    region = document.createElement('div');
    region.className = 'press-live sr-only';
    region.setAttribute('role', 'status');
    layer.append(region);
  }
  region.textContent = '';
  // A region that was just added, or that holds the same text, is only read when the text changes afterwards.
  clearTimeout(sayTimers.get(region)); // a newer message replaces one that was not said yet
  sayTimers.set(region, setTimeout(() => { region.textContent = text; }, 50));
}

// ---------- "Copied" ----------
const flashes = new WeakMap(); // button → its flash
const boxes = new WeakMap(); // button → the labelled text box shown when the clipboard is blocked
let boxCount = 0;

function flashFor(btn) {
  let label = null;
  return createFlash({
    show() {
      label = [...btn.childNodes];
      btn.style.minWidth = `${btn.offsetWidth}px`; // the button never gets narrower under the pointer
      btn.classList.add('is-copied');
      btn.innerHTML = `${CHECK}<span>Copied</span>`;
    },
    hide() {
      btn.replaceChildren(...label);
      btn.classList.remove('is-copied');
      btn.style.minWidth = '';
    },
  });
}

/** Give `btn` its own label back now, when it reads "Copied". Call it before writing another label on the button. */
export function endCopied(btn) {
  flashes.get(btn)?.end();
}

function closeBox(btn) {
  boxes.get(btn)?.remove();
  boxes.delete(btn);
}

function openBox(btn, text) {
  closeBox(btn);
  const box = document.createElement('div');
  const label = document.createElement('label');
  const field = document.createElement('textarea');
  const close = document.createElement('button');
  box.className = 'press-copy-box';
  field.id = `press-copy-${++boxCount}`;
  label.htmlFor = field.id;
  label.textContent = 'Copying is blocked here. Copy this text yourself:';
  field.readOnly = true;
  field.rows = 3;
  field.value = text;
  close.type = 'button';
  close.textContent = 'Close';
  const leave = () => {
    closeBox(btn);
    btn.focus();
  };
  close.addEventListener('click', leave);
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // Escape closes the box, not the dialog around it
    e.stopPropagation();
    leave();
  });
  box.append(label, field, close);
  btn.after(box);
  boxes.set(btn, box);
  field.focus();
  field.select();
}

/**
 * Copy `text` and say so on the button itself for a moment, plus one announcement (`said`). When the clipboard is
 * blocked, the text appears selected in a box after the button. Resolves to true when it was copied.
 * Call it straight from the click: browsers only allow the clipboard then.
 */
export async function copyButton(btn, text, said = 'Copied') {
  const ok = await writeClipboard(text);
  // The answer can come late (a permission question): nothing is shown on a button that has gone, or in a closed dialog.
  const there = btn.isConnected && !btn.closest?.('dialog:not([open])');
  if (!ok) {
    endCopied(btn); // from a copy just before
    if (there) openBox(btn, text);
    return false;
  }
  closeBox(btn);
  if (there) {
    if (!flashes.has(btn)) flashes.set(btn, flashFor(btn));
    flashes.get(btn)();
  }
  announce(said, btn);
  return true;
}

// ---------- gray with a reason ----------
const reasons = new WeakMap(); // button → the hidden element that holds its reason
let reasonId = 0;
let bubble = null;
let bubbleFor = null;
let bubbleTimer = null;
const grayOf = (target) => target?.closest?.('[aria-disabled="true"][data-why]') ?? null;

function hideWhy() {
  clearTimeout(bubbleTimer);
  bubble?.remove();
  bubble = null;
  bubbleFor = null;
}

function showWhy(btn) {
  hideWhy();
  bubble = document.createElement('div');
  bubble.className = 'press-why';
  bubble.setAttribute('aria-hidden', 'true'); // the button's description already says it
  bubble.textContent = btn.dataset.why;
  layerOf(btn).append(bubble);
  bubbleFor = btn;
  placeWhy();
  // With keyboard focus it stays until the focus moves. After a tap or a click it goes by itself.
  bubbleTimer = setTimeout(() => { if (!btn.matches(':focus-visible')) hideWhy(); }, 4000);
}

function placeWhy() {
  const b = bubbleFor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = bubble;
  const edge = 8;
  bubble.style.left = `${Math.max(edge, Math.min(b.left + (b.width - w) / 2, document.documentElement.clientWidth - w - edge))}px`;
  bubble.style.top = `${b.top - h - edge >= edge ? b.top - h - edge : b.bottom + edge}px`;
}

let listening = false;
function listenForGray() {
  if (listening) return;
  listening = true;
  // On the way down, before any handler of the button or of a list around it.
  document.addEventListener('click', (e) => {
    const btn = grayOf(e.target);
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    showWhy(btn);
    announce(btn.dataset.why, btn);
  }, true);
  document.addEventListener('focusin', (e) => {
    const btn = grayOf(e.target);
    if (btn?.matches(':focus-visible')) showWhy(btn);
    else if (bubbleFor !== e.target) hideWhy();
  });
  document.addEventListener('focusout', hideWhy);
  document.addEventListener('pointerdown', (e) => { if (grayOf(e.target) !== bubbleFor) hideWhy(); }, true);
  // Tabbing to a button can scroll it into view: its reason moves along. Otherwise a scroll closes it.
  document.addEventListener('scroll', () => {
    if (bubbleFor?.matches(':focus-visible')) placeWhy();
    else hideWhy();
  }, true);
  addEventListener('hashchange', hideWhy);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideWhy(); });
}

/** Put `id` in the button's list of descriptions, or take it out; the ones it has of its own stay. */
function describe(btn, id, add) {
  const ids = (btn.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((one) => one && one !== id);
  if (add) ids.push(id);
  if (ids.length) btn.setAttribute('aria-describedby', ids.join(' '));
  else btn.removeAttribute('aria-describedby');
}

/**
 * Gray out `btn` with a `reason`, or make it usable again with `null`. It stays focusable: focus or a tap shows the
 * reason, and its click never reaches the app. Safe to call on every redraw.
 */
export function explainDisabled(btn, reason) {
  if (!btn) return;
  listenForGray();
  if (!reason) {
    const old = reasons.get(btn);
    if (old) {
      describe(btn, old.id, false);
      old.remove();
      reasons.delete(btn);
    }
    btn.removeAttribute('aria-disabled');
    delete btn.dataset.why;
    if (bubbleFor === btn) hideWhy();
    return;
  }
  let note = reasons.get(btn);
  if (!note?.isConnected) {
    if (note) describe(btn, note.id, false);
    note = document.createElement('span');
    note.hidden = true; // a hidden element still describes the button
    note.id = `press-why-${++reasonId}`;
    btn.after(note);
    reasons.set(btn, note);
  }
  note.textContent = reason;
  btn.dataset.why = reason;
  btn.setAttribute('aria-disabled', 'true');
  describe(btn, note.id, true);
  if (bubbleFor === btn && bubble.textContent !== reason) {
    bubble.textContent = reason;
    placeWhy();
  }
}

// ---------- Undo ----------
let undoBar = null;
let undoQueue = null;
const TEXT_FIELD = 'textarea, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range])';

function undoNow() {
  const cameFrom = undoBar.contains(document.activeElement) ? undoBar.returnTo : null;
  undoQueue.undo();
  // The undo may have moved focus itself; only a focus that would be lost goes back.
  const at = document.activeElement;
  if (cameFrom?.isConnected && (!at || at === document.body || undoBar.contains(at))) cameFrom.focus();
}

function setUpUndo() {
  undoBar = document.createElement('div');
  undoBar.className = 'toast undo-toast';
  undoBar.inert = true;
  undoBar.innerHTML = '<span class="undo-label"></span><button type="button" class="undo-btn">Undo</button>';
  document.querySelector('#toast').before(undoBar); // the plain toast moves up while this one shows (styles.css)
  undoQueue = createUndo({
    onChange(open) {
      undoBar.classList.toggle('show', Boolean(open));
      undoBar.inert = !open;
      if (open) undoBar.querySelector('.undo-label').textContent = open.label;
    },
  });
  undoBar.querySelector('.undo-btn').addEventListener('click', undoNow);
  undoBar.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') undoQueue.hold('hover'); });
  undoBar.addEventListener('pointerleave', () => undoQueue.release('hover'));
  undoBar.addEventListener('focusin', (e) => {
    if (e.relatedTarget && !undoBar.contains(e.relatedTarget)) undoBar.returnTo = e.relatedTarget;
    undoQueue.hold('focus');
  });
  undoBar.addEventListener('focusout', () => undoQueue.release('focus'));
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key?.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (!undoQueue.isOpen() || e.target.closest?.(TEXT_FIELD)) return; // a text field has its own undo
    if (document.querySelector('dialog[open]')) return; // the bar is behind it: nobody sees what would come back
    e.preventDefault();
    undoNow();
  });
  // The page is going away: finish now. A commit that calls the server uses fetch with `keepalive`.
  addEventListener('pagehide', () => undoQueue.flush());
}

/**
 * Offer Undo for something that was just removed: "Week cleared  [Undo]", for 6 seconds, longer while hovered or
 * focused; Ctrl+Z or ⌘Z works too. `undo` puts it back. `commit` (optional) does the part that cannot be taken back,
 * when the time is up, when the next removal comes, or when the page closes. Returns a function that ends the offer
 * now, with its `commit`; it does nothing once the offer is over.
 */
export function undoToast(label, { undo, commit } = {}) {
  if (!undoQueue) setUpUndo();
  undoBar.returnTo = undoBar.contains(document.activeElement) ? undoBar.returnTo : document.activeElement;
  const action = { label, undo, commit };
  undoQueue.offer(action);
  announce(`${label}. Undo is available.`);
  return () => undoQueue.flush(action);
}
