// The one behaviour of every copy button on the site: the Copy buttons on code blocks (initCopy, started by
// main.js) and the showcase's Copy shopping list (showcase.js). On success the button itself reads "Copied" for a
// moment and a screen reader hears it once. Where the browser blocks the clipboard, the text appears selected in a
// box after the button, which Close or Escape takes away. The dashboard's version is public/ui/press.js; the two share
// no code.

/** How long a button reads "Copied". */
export const COPIED_MS = 1200;

const COPIED = '<svg class="i-check" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><span>Copied</span>';

const flashes = new WeakMap(); // button that reads "Copied" → its own label and the timer that brings it back
const boxes = new WeakMap(); // button → the box shown because copying is blocked
let boxCount = 0;
let sayTimer = null;

/** Called again while the button reads "Copied", it only starts the time over. */
function flash(button) {
  let shown = flashes.get(button);
  if (shown) {
    clearTimeout(shown.timer);
  } else {
    shown = { label: [...button.childNodes] };
    flashes.set(button, shown);
    button.style.minWidth = `${button.offsetWidth}px`; // never narrower under the pointer
    button.innerHTML = COPIED;
  }
  shown.timer = setTimeout(() => endFlash(button), COPIED_MS);
}

/** Back to the button's own label, if it reads "Copied". */
function endFlash(button) {
  const shown = flashes.get(button);
  if (!shown) return;
  clearTimeout(shown.timer);
  flashes.delete(button);
  button.replaceChildren(...shown.label);
  button.style.minWidth = '';
}

/** Say `text` once to a screen reader. It leaves the page again, so nobody comes across it later. */
function say(text) {
  let region = document.getElementById('copy-live');
  if (!region) {
    region = document.createElement('div');
    region.id = 'copy-live';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    document.body.append(region);
  }
  clearTimeout(sayTimer);
  region.textContent = '';
  // A region that was just added, or that holds the same text, is only read when the text changes afterwards.
  sayTimer = setTimeout(() => {
    region.textContent = text;
    sayTimer = setTimeout(() => { region.textContent = ''; }, COPIED_MS);
  }, 50);
}

function closeBox(button) {
  boxes.get(button)?.remove();
  boxes.delete(button);
}

function openBox(button, text) {
  endFlash(button); // "Copied" of the press before
  closeBox(button);
  const box = document.createElement('div');
  const label = document.createElement('label');
  const field = document.createElement('textarea');
  const close = document.createElement('button');
  box.className = 'copy-box';
  field.id = `copy-box-${++boxCount}`;
  label.htmlFor = field.id;
  label.textContent = 'Copying is blocked here. Copy this text yourself:';
  field.readOnly = true;
  field.rows = 3;
  field.value = text;
  close.type = 'button';
  close.className = 'btn btn-small';
  close.textContent = 'Close';
  const leave = () => {
    closeBox(button);
    button.focus();
  };
  close.addEventListener('click', leave);
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation(); // this Escape is for the box, not for an open docs menu
    leave();
  });
  box.append(label, field, close);
  button.after(box);
  boxes.set(button, box);
  field.focus();
  field.select();
}

/**
 * Copy `text` and show the result on a button. Call it straight from the click: browsers only allow the clipboard
 * then. `buttonNow()` is asked once the clipboard has answered; null means the page has moved on and nothing is
 * shown. `said` is what a screen reader hears.
 */
export async function copyText(text, buttonNow, said = 'Copied') {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false; // refused, or missing (a page that is not on https or localhost)
  }
  const button = buttonNow();
  if (!button) return;
  if (!copied) {
    openBox(button, text);
    return;
  }
  closeBox(button);
  flash(button);
  say(said);
}

/** The Copy buttons on code blocks. They are hidden in the HTML and shown here, once they work. */
export function initCopy() {
  for (const button of document.querySelectorAll('[data-copy-from]')) {
    const source = document.getElementById(button.dataset.copyFrom);
    if (!source) continue;
    button.hidden = false;
    button.addEventListener('click', () => { copyText(source.textContent.trim(), () => button); });
  }
}
