// State machines for the button patterns in docs/design/BUTTONS.md, without a DOM: the "Copied" flash and Undo.
// public/ui/press.js draws them.

/** How long a button reads "Copied". */
export const COPIED_MS = 1200;
/** How long an action can be undone. */
export const UNDO_MS = 6000;

const CLOCK = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
};

/** Write to the clipboard. Resolves to false when it is refused or missing (a page that is not on https or localhost). */
export async function writeClipboard(text, clipboard = globalThis.navigator?.clipboard) {
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A function that calls `show`, then `hide` after `ms`. Called again in between, it only starts the time over.
 * Its `end()` hides now, when it shows.
 */
export function createFlash({ show, hide, ms = COPIED_MS, setTimer = CLOCK.setTimer, clearTimer = CLOCK.clearTimer }) {
  let timer = null;
  const flash = () => {
    if (timer == null) show();
    else clearTimer(timer);
    timer = setTimer(() => { timer = null; hide(); }, ms);
  };
  flash.end = () => {
    if (timer == null) return;
    clearTimer(timer);
    timer = null;
    hide();
  };
  return flash;
}

/**
 * One undoable action at a time. `offer({ label, undo, commit? })` opens it: `undo()` takes it back, and `commit()` is
 * called once when the time runs out, when another action is offered, or on `flush()` (the page is going away);
 * `flush(action)` does nothing when another action is open by then.
 * `hold(reason)` stops the time (hovered, focused) until every reason is released. `onChange(open | null)` redraws.
 */
export function createUndo({ ms = UNDO_MS, onChange = () => {}, now = CLOCK.now, setTimer = CLOCK.setTimer, clearTimer = CLOCK.clearTimer } = {}) {
  let open = null;
  let timer = null;
  let left = 0;
  let since = 0;
  const holds = new Set();

  function run() {
    if (!open || holds.size || timer != null) return;
    since = now();
    timer = setTimer(() => { timer = null; flush(); }, left);
  }
  function stop() {
    if (timer == null) return;
    clearTimer(timer);
    timer = null;
    left = Math.max(0, left - (now() - since));
  }
  function take() {
    const action = open;
    stop();
    open = null;
    return action;
  }
  function flush(only = open) {
    if (!open || open !== only) return false;
    const action = take();
    holds.clear();
    onChange(null);
    action.commit?.();
    return true;
  }
  return {
    offer(action) {
      const before = take();
      open = action;
      left = ms;
      run();
      onChange(open);
      before?.commit?.(); // last, so a commit that throws cannot lose the new action
    },
    undo() {
      const action = take();
      if (!action) return false;
      holds.clear();
      onChange(null);
      action.undo();
      return true;
    },
    flush,
    hold(reason) { if (open) { holds.add(reason); stop(); } },
    release(reason) { holds.delete(reason); run(); },
    isOpen: () => open != null,
  };
}
