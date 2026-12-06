// Stand-in for site/js/hero.js in node:test (installed by installHeroStub in ./site-dom.mjs). It records each
// mountHero call and leaves the mount pending until the test resolves it, like a three.js download in flight.
// With `holdReady` set, the mounted api's `ready` also stays pending until the test calls the record's ready().

const controls = globalThis.__heroStub;
if (controls.gate) await controls.gate;

export const webgl2Available = () => controls.webgl;

export function mountHero(container, { theme = 'light', onLost } = {}) {
  const call = { theme, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, onLost, api: null };
  controls.mounts.push(call);
  return new Promise((resolve, reject) => {
    call.reject = () => reject(new Error('the renderer could not start'));
    if (controls.fail) { call.reject(); return; }
    call.resolve = () => {
      const api = {
        theme,
        disposed: false,
        ready: controls.holdReady ? new Promise((resolve) => { call.ready = () => resolve(true); }) : Promise.resolve(true),
        setProgress() {},
        toggle() {},
        setTheme(next) { api.theme = next; },
        dispose() { api.disposed = true; },
      };
      call.api = api;
      resolve(api);
    };
  });
}
