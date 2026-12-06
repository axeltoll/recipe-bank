// site/js/hero-boot.js run in Node: a stand-in DOM (test/helpers/site-dom.mjs) and a stub in place of hero.js,
// so the races between the three.js download and the visitor's settings can be replayed step by step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHeroStub, installSiteDom, resetHeroStub, settle } from './helpers/site-dom.mjs';

installHeroStub();
const { initHero } = await import('../site/js/hero-boot.js');

const REDUCE = '(prefers-reduced-motion: reduce)';

/**
 * A fresh page with the hero on screen, put back after test `t`; returns the DOM, the stub's controls and the
 * reduced-motion list.
 */
function startHero(t, { gate = null } = {}) {
  const dom = installSiteDom(['hero-slot', 'hero-stage', 'how-slot', 'hero-toggle']);
  t.after(dom.restore);
  dom.document.documentElement.setAttribute('data-theme', 'light');
  const stub = resetHeroStub();
  stub.gate = gate;
  const reduce = dom.media(REDUCE);
  initHero();
  const seen = dom.observers.at(-1);
  seen.callback([{ isIntersecting: true, target: dom.els['hero-slot'] }]); // the hero is on screen: boot
  return { dom, stub, reduce, live: () => dom.els['hero-slot'].classes.has('is-live') };
}

const flip = (list, matches) => { list.matches = matches; list.fire('change'); };

test('a theme change during the three.js download reaches the live mark', async (t) => {
  const { dom, stub, live } = startHero(t);
  await settle();
  assert.equal(stub.mounts.length, 1);
  assert.equal(stub.mounts[0].theme, 'light');
  dom.document.documentElement.setAttribute('data-theme', 'dark');
  dom.document.dispatchEvent(new CustomEvent('rb:theme', { detail: 'dark' }));
  stub.mounts[0].resolve();
  await settle();
  assert.ok(live(), 'the live mark is up');
  assert.equal(stub.mounts[0].api.theme, 'dark', 'the mark follows the page theme, not the one it was mounted with');
});

test('reduced motion switched on and off while the mark mounts still ends with the live mark', async (t) => {
  const { stub, reduce, live } = startHero(t);
  await settle();
  assert.equal(stub.mounts.length, 1);
  flip(reduce, true);
  flip(reduce, false);
  stub.mounts[0].resolve();
  await settle();
  assert.ok(stub.mounts[0].api.disposed, 'the interrupted mount is disposed');
  assert.equal(stub.mounts.length, 2, 'the boot runs once more');
  stub.mounts[1].resolve();
  await settle();
  assert.ok(live(), 'the live mark comes back without another change of the setting');
  assert.equal(stub.mounts[1].api.disposed, false);
});

test('a renderer that cannot start is not tried again on its own', async (t) => {
  const { stub, live } = startHero(t);
  stub.fail = true;
  await settle();
  assert.equal(stub.mounts.length, 1, 'one failed mount, no retry');
  assert.ok(!live());
});

test('reduced motion switched on and off during a mount that fails: one retry, never a loop', async (t) => {
  const { stub, reduce, live } = startHero(t);
  await settle();
  assert.equal(stub.mounts.length, 1);
  flip(reduce, true);
  flip(reduce, false);
  stub.fail = true; // from here on the renderer cannot start
  stub.mounts[0].reject();
  await settle(50);
  assert.equal(stub.mounts.length, 2, 'the request made during the boot gets exactly one more try');
  assert.ok(!live());
});

test('reduced motion switched on during the three.js download: no mount at all', async (t) => {
  let open;
  const { stub, reduce, live } = startHero(t, { gate: new Promise((resolve) => { open = resolve; }) });
  await settle();
  flip(reduce, true);
  open();
  await settle();
  assert.equal(stub.mounts.length, 0, 'mountHero is not called once reduced motion is on');
  assert.ok(!live());
});

for (const [cause, end] of [
  ['reduced motion switched on', ({ reduce }) => flip(reduce, true)],
  ['the WebGL context lost', ({ stub }) => stub.mounts[0].onLost()],
]) {
  test(`${cause} while the mark gets ready: the poster stays`, async (t) => {
    const hero = startHero(t);
    const { dom, stub, live } = hero;
    stub.holdReady = true;
    await settle();
    stub.mounts[0].resolve();
    await settle();
    end(hero); // teardown while `ready` is still pending
    stub.mounts[0].ready();
    await settle();
    assert.ok(!live(), 'no live mark: the poster stays');
    assert.equal(dom.els['hero-toggle'].hidden, true, 'no toggle for a disposed mark');
    assert.ok(stub.mounts[0].api.disposed);
  });
}
