// Stand-in for site/js/hero.js in node:test (installed by installHeroStub in ./site-dom.mjs). It records each
// mountHero call and leaves the mount pending until the test resolves it, like a three.js download in flight.

const controls = globalThis.__heroStub;
if (controls.gate) await controls.gate;

export const webgl2Available = () => controls.webgl;

export function mountHero(container, { theme = 'light' } = {}) {
  const call = { theme, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, api: null };
  controls.mounts.push(call);
  return new Promise((resolve, reject) => {
    call.reject = () => reject(new Error('the renderer could not start'));
    if (controls.fail) { call.reject(); return; }
    call.resolve = () => {
      const api = {
        theme,
        disposed: false,
        ready: Promise.resolve(true),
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
