// The button state machines behind "Copied" and Undo (docs/design/BUTTONS.md), without a DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFlash, createUndo, writeClipboard, COPIED_MS, UNDO_MS } from '../lib/press.mjs';

/** A clock the test moves by hand. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimer(fn, ms) { timers.set(next, { at: now + ms, fn }); return next++; },
    clearTimer(id) { timers.delete(id); },
    tick(ms) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now && timers.delete(id)) t.fn();
    },
  };
}
function undoWith(c) {
  const log = [];
  const shown = [];
  const queue = createUndo({ ...c, onChange: (open) => shown.push(open?.label ?? null) });
  const offer = (label) => queue.offer({ label, undo: () => log.push(`undo ${label}`), commit: () => log.push(`commit ${label}`) });
  return { queue, offer, log, shown };
}

test('undo: the action is committed once, when the time runs out', () => {
  const c = clock();
  const { queue, offer, log, shown } = undoWith(c);
  offer('a');
  c.tick(UNDO_MS - 1);
  assert.deepEqual(log, []);
  c.tick(1);
  assert.deepEqual(log, ['commit a']);
  assert.deepEqual(shown, ['a', null]);
  assert.equal(queue.undo(), false, 'too late');
  assert.equal(queue.flush(), false);
  assert.deepEqual(log, ['commit a']);
});

test('undo: undoing in time never commits, and works once', () => {
  const c = clock();
  const { queue, offer, log } = undoWith(c);
  offer('a');
  assert.equal(queue.undo(), true);
  assert.equal(queue.undo(), false);
  c.tick(UNDO_MS * 2);
  assert.deepEqual(log, ['undo a']);
});

test('undo: a second action commits the first and gets its own full time', () => {
  const c = clock();
  const { queue, offer, log } = undoWith(c);
  offer('a');
  c.tick(UNDO_MS - 100);
  offer('b');
  assert.deepEqual(log, ['commit a']);
  c.tick(UNDO_MS - 100);
  assert.equal(queue.undo(), true);
  assert.deepEqual(log, ['commit a', 'undo b']);
});

test('undo: a commit that throws does not lose the next action', () => {
  const c = clock();
  const { queue, offer, log } = undoWith(c);
  queue.offer({ label: 'bad', undo() {}, commit() { throw new Error('no'); } });
  assert.throws(() => offer('b'), /no/);
  assert.equal(queue.undo(), true);
  assert.deepEqual(log, ['undo b']);
});

test('undo: hovering or focusing holds the time; it runs on when both are over', () => {
  const c = clock();
  const { queue, offer, log } = undoWith(c);
  offer('a');
  c.tick(UNDO_MS - 1000);
  queue.hold('hover');
  queue.hold('focus');
  c.tick(60_000);
  queue.release('hover');
  c.tick(60_000);
  assert.deepEqual(log, [], 'still focused');
  queue.release('focus');
  c.tick(999);
  assert.deepEqual(log, []);
  c.tick(1);
  assert.deepEqual(log, ['commit a']);
});

test('undo: flush (page hidden) commits at once; an action without a commit is fine', () => {
  const c = clock();
  const { queue, offer, log } = undoWith(c);
  offer('a');
  assert.equal(queue.flush(), true);
  assert.deepEqual(log, ['commit a']);
  queue.offer({ label: 'local', undo() {} });
  assert.equal(queue.flush(), true);
});

test('undo: an action can be finished early, and only that one', () => {
  const c = clock();
  const { queue, log } = undoWith(c);
  const action = (label) => ({ label, undo: () => log.push(`undo ${label}`), commit: () => log.push(`commit ${label}`) });
  const [a, b] = [action('a'), action('b')];
  queue.offer(a);
  assert.equal(queue.flush(a), true);
  queue.offer(b);
  assert.equal(queue.flush(a), false, 'a is over: b stays open');
  assert.equal(queue.undo(), true);
  assert.deepEqual(log, ['commit a', 'undo b']);
});

test('flash: shows once, a second press keeps it up for its full time, then it reverts', () => {
  const c = clock();
  const log = [];
  const flash = createFlash({ ...c, show: () => log.push('show'), hide: () => log.push('hide') });
  flash();
  c.tick(COPIED_MS - 1);
  flash();
  c.tick(COPIED_MS - 1);
  assert.deepEqual(log, ['show']);
  c.tick(1);
  assert.deepEqual(log, ['show', 'hide']);
  flash();
  assert.deepEqual(log, ['show', 'hide', 'show']);
});

test('flash: end() reverts at once, only while it shows, and the next press shows again', () => {
  const c = clock();
  const log = [];
  const flash = createFlash({ ...c, show: () => log.push('show'), hide: () => log.push('hide') });
  flash.end();
  assert.deepEqual(log, []);
  flash();
  flash.end();
  assert.deepEqual(log, ['show', 'hide']);
  c.tick(COPIED_MS);
  assert.deepEqual(log, ['show', 'hide'], 'its time no longer runs');
  flash();
  c.tick(COPIED_MS);
  assert.deepEqual(log, ['show', 'hide', 'show', 'hide']);
});

test('clipboard: copied, refused, or missing (an http page has none)', async () => {
  const wrote = [];
  assert.equal(await writeClipboard('x', { writeText: async (t) => { wrote.push(t); } }), true);
  assert.deepEqual(wrote, ['x']);
  assert.equal(await writeClipboard('x', { writeText: async () => { throw new Error('denied'); } }), false);
  assert.equal(await writeClipboard('x', undefined), false);
});
