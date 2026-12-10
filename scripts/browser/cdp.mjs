// Minimal Chrome DevTools Protocol driver. Node 22+, no packages.
import { accessSync, constants, rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export function findChrome({ env = process.env, platform = process.platform, exists = (file) => {
  try { accessSync(file, platform === 'win32' ? constants.F_OK : constants.X_OK); return true; } catch { return false; }
} } = {}) {
  // An explicit override is authoritative, including when it points at a missing binary.
  if (env.CHROME_PATH) return exists(env.CHROME_PATH) ? env.CHROME_PATH : null;
  const path = platform === 'win32' ? win32 : { join };
  const names = platform === 'win32' ? ['chrome.exe', 'chromium.exe', 'msedge.exe']
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];
  // An injected Windows environment may spell it "Path" (process.env itself is case-insensitive there).
  const candidates = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean)
    .flatMap((dir) => names.map((name) => path.join(dir, name)));
  if (platform === 'darwin') candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    join(env.HOME ?? '', 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'));
  if (platform === 'win32') for (const dir of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)) {
    candidates.push(win32.join(dir, 'Google/Chrome/Application/chrome.exe'), win32.join(dir, 'Chromium/Application/chrome.exe'));
  }
  return candidates.find(exists) ?? null;
}

export function devToolsUrl(line) {
  return line.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1] ?? null;
}

export class StderrParser {
  buffer = '';
  push(chunk) {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop();
    return lines.map(devToolsUrl).find(Boolean) ?? null;
  }
}

export class Connection {
  nextId = 0;
  closed = false;
  pending = new Map();
  listeners = new Set();
  constructor(socket, timeout = 10_000) {
    this.socket = socket;
    this.timeout = timeout;
    socket.addEventListener('message', ({ data }) => this.receive(JSON.parse(data)));
    socket.addEventListener('close', () => this.dispose(new Error('DevTools connection closed')));
    socket.addEventListener('error', () => this.dispose(new Error('DevTools connection failed')));
  }
  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('DevTools connection closed'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`DevTools timeout: ${method}`));
      }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (e) { this.receive({ id, error: { message: e.message } }); }
    });
  }
  receive(message) {
    if (message.id != null) {
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    } else for (const listener of this.listeners) listener(message);
  }
  dispose(error = new Error('DevTools connection closed')) {
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(error); }
    this.pending.clear();
  }
  close() { this.dispose(); this.socket.close(); }
}

/**
 * The smallest TrueType font Chrome's font sanitiser accepts: one glyph (a box), the ten tables it requires,
 * correct checksums. Built here so the browser checks need no font file and no network.
 */
export function stubFont() {
  const table = (...fields) => {
    const size = { u8: 1, u16: 2, i16: 2, u32: 4 };
    const buf = Buffer.alloc(fields.reduce((n, [type]) => n + size[type], 0));
    let at = 0;
    for (const [type, value] of fields) {
      if (type === 'u8') buf.writeUInt8(value, at);
      if (type === 'u16') buf.writeUInt16BE(value, at);
      if (type === 'i16') buf.writeInt16BE(value, at);
      if (type === 'u32') buf.writeUInt32BE(value >>> 0, at);
      at += size[type];
    }
    return buf;
  };
  const u16 = (...v) => v.map((x) => ['u16', x]), i16 = (...v) => v.map((x) => ['i16', x]), u32 = (...v) => v.map((x) => ['u32', x]);
  const [W, H] = [500, 700]; // the one glyph: a W x H box, advance W, on a 1000-unit em
  const glyph = table(...i16(1, 0, 0, W, H), ...u16(3, 0), ['u8', 1], ['u8', 1], ['u8', 1], ['u8', 1],
    ...i16(0, 0, W, 0), ...i16(0, H, 0, -H), ...u16(0)); // 1 contour, 4 on-curve points, padded to an even length
  const family = Buffer.from('Stub', 'utf16le').swap16();
  const tables = {
    'OS/2': table(...u16(4), ...i16(W), ...u16(400, 5, 0), ...i16(650, 600, 0, 75, 650, 600, 0, 350, 50, 250, 0),
      ...Array(10).fill(['u8', 0]), ...u32(0, 0, 0, 0), ...u32(0x53545542), ...u16(0x40, 0x20, 0x20), ...i16(800, -200, 0),
      ...u16(800, 200), ...u32(1, 0), ...i16(0, H), ...u16(0, 0x20, 1)),
    cmap: table(...u16(0, 1, 3, 1), ...u32(12), ...u16(4, 24, 0, 2, 2, 0, 0, 0xffff, 0, 0xffff, 1, 0)),
    glyf: glyph,
    head: table(...u32(0x10000, 0x10000, 0, 0x5f0f3cf5), ...u16(0x000b, 1000), ...u32(0, 0, 0, 0), ...i16(0, 0, W, H),
      ...u16(0, 8), ...i16(2, 0, 0)),
    hhea: table(...u32(0x10000), ...i16(800, -200, 0), ...u16(W), ...i16(0, 0, W, 1, 0, 0, 0, 0, 0, 0, 0), ...u16(1)),
    hmtx: table(...u16(W), ...i16(0)),
    loca: table(...u16(0, glyph.length / 2)),
    maxp: table(...u32(0x10000), ...u16(1, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)),
    name: Buffer.concat([table(...u16(0, 1, 18, 3, 1, 0x409, 1, family.length, 0)), family]),
    post: table(...u32(0x30000, 0), ...i16(-100, 50), ...u32(0, 0, 0, 0, 0)),
  };
  const pad = (buf) => Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]);
  const checksum = (buf) => {
    const padded = pad(buf);
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
    return sum;
  };
  const tags = Object.keys(tables).sort(); // binary tag order: 'OS/2' first
  const log2 = Math.floor(Math.log2(tags.length));
  const header = table(...u32(0x10000), ...u16(tags.length, 16 * 2 ** log2, log2, tags.length * 16 - 16 * 2 ** log2));
  let offset = header.length + tags.length * 16;
  const records = [], bodies = [];
  for (const tag of tags) {
    records.push(Buffer.concat([Buffer.from(tag, 'latin1'), table(...u32(checksum(tables[tag]), offset, tables[tag].length))]));
    bodies.push(pad(tables[tag]));
    offset += bodies.at(-1).length;
  }
  const font = Buffer.concat([header, ...records, ...bodies]);
  const head = header.length + tags.length * 16 + bodies.slice(0, tags.indexOf('head')).reduce((n, b) => n + b.length, 0);
  font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, head + 8); // head.checkSumAdjustment
  return font;
}

// Stand-ins for remote assets: a small valid file of the right type, so Chrome logs no MIME or decode error, with
// Access-Control-Allow-Origin so a crossorigin font or stylesheet passes CORS. Anything else gets empty HTML.
const STUBS = {
  Image: ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#ddd"/></svg>'],
  Stylesheet: ['text/css', ''],
  Script: ['application/javascript', ''],
  Font: ['font/ttf', stubFont()],
};

/**
 * The CDP call that answers one paused request: local origins go through, a remote URL listed in `files`
 * (url -> { type, body }) is answered with that local copy, everything else gets a stub.
 */
export function fulfilment({ request, resourceType }, origins, files = new Map()) {
  let origin = 'null';
  try { origin = new URL(request.url).origin; } catch { /* not a URL: stub it */ }
  if (origins.has(origin)) return { method: 'Fetch.continueRequest', params: {} };
  const [type, body] = files.has(request.url) ? [files.get(request.url).type, files.get(request.url).body]
    : STUBS[resourceType] ?? ['text/html', ''];
  return { method: 'Fetch.fulfillRequest', params: {
    responseCode: 200, body: Buffer.from(body).toString('base64'),
    responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' }],
  } };
}

/** True for the error Chrome returns when the paused request was already canceled (a navigation mid-load). */
export const staleInterception = (error) => /invalid interception ?id|interception id|cancel/i.test(error?.message ?? '');

/** The Fetch.requestPaused listener. A failure is recorded on `exceptions`, except for a canceled request. */
export function interceptor({ sessionId, send, origins, exceptions, files = () => undefined }) {
  return (event) => {
    if (event.sessionId !== sessionId || event.method !== 'Fetch.requestPaused') return;
    const { method, params } = fulfilment(event.params, origins(), files());
    return send(method, { requestId: event.params.requestId, ...params })
      .catch((e) => { if (!staleInterception(e)) exceptions.push(e.message); });
  };
}

/**
 * Kill the browser and every process it started (renderer, GPU, utility). Synchronous, so the 'exit' guard can
 * use it. POSIX: Chrome runs in its own process group (spawned detached), and the whole group gets SIGKILL;
 * the group outlives its leader, so this also reaps children of a parent that has already exited. Windows:
 * taskkill /t walks the tree.
 */
export function killTree(pid, { platform = process.platform, kill = process.kill, run = spawnSync } = {}) {
  if (!pid) return;
  if (platform === 'win32') {
    run('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try { kill(-pid, 'SIGKILL'); } catch {
    try { kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Start Chrome with a throw-away profile. Until close() has finished, the browser (with every process it started)
 * and its profile are cleaned up on every way out: close(), a failed start, Ctrl-C, SIGTERM or SIGHUP, which a
 * closed terminal sends (a second one too), an uncaught exception or unhandled rejection anywhere in the process
 * (exit code 1), and, as a last resort, process.exit() (a synchronous kill and profile removal in the 'exit' event).
 */
export async function launch({ headed = false, executable = findChrome(), graceMs = 1500, args = [] } = {}) {
  if (!executable) return null;
  const profile = await mkdtemp(join(tmpdir(), 'recipe-bank-chrome-'));
  let child, connection, closing;
  const alive = () => Boolean(child?.pid) && child.exitCode === null && child.signalCode === null;
  const onSignal = () => { close().catch(() => {}).finally(() => process.exit(130)); };
  const onFatal = (error) => {
    console.error(error);
    close().catch(() => {}).finally(() => process.exit(1));
  };
  const onExit = () => {
    // Synchronous only: the event loop is gone.
    try { killTree(child?.pid); } catch { /* already gone */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  const guards = [['SIGINT', onSignal], ['SIGTERM', onSignal], ['SIGHUP', onSignal],
    ['uncaughtException', onFatal], ['unhandledRejection', onFatal], ['exit', onExit]];
  for (const [event, fn] of guards) process.on(event, fn);
  // Each step has its own try, so a failing step never skips the next; the first error is rethrown.
  const close = () => closing ??= (async () => {
    const errors = [];
    const step = async (fn) => { try { await fn(); } catch (e) { errors.push(e); } };
    await step(async () => {
      if (!alive()) { killTree(child?.pid); return; }
      const exited = new Promise((resolve) => child.once('exit', resolve));
      // Ask Chrome to quit, so its renderer and GPU processes go with it; SIGKILL if it does not in time.
      if (connection && !connection.closed) connection.send('Browser.close').catch(() => {});
      let timer;
      const quit = await Promise.race([exited.then(() => true), new Promise((resolve) => { timer = setTimeout(resolve, graceMs, false); })]);
      clearTimeout(timer);
      if (!quit && alive()) {
        killTree(child.pid);
        await exited;
      }
      // Children that outlived a clean parent exit (or a parent that was killed) go too.
      killTree(child.pid);
    });
    await step(() => connection?.close());
    await step(() => rm(profile, { recursive: true, force: true, maxRetries: 3 }));
    for (const [event, fn] of guards) process.off(event, fn);
    if (errors.length) throw errors[0];
  })();
  try {
    child = spawn(executable, [
      ...(headed ? [] : ['--headless=new']), `--user-data-dir=${profile}`, '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-extensions',
      // Also prevent DNS/preconnect traffic before request interception is installed.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', ...args, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    const url = await new Promise((resolve, reject) => {
      const parser = new StderrParser();
      const timer = setTimeout(() => finish(new Error('Chrome startup timed out')), 15_000);
      const finish = (error, value) => {
        clearTimeout(timer);
        child.stderr.off('data', onData);
        child.off('error', onError);
        child.off('exit', onExit);
        error ? reject(error) : resolve(value);
      };
      const onData = (chunk) => { const found = parser.push(String(chunk)); if (found) finish(null, found); };
      const onError = () => finish(new Error('Chrome could not start'));
      const onExit = (code, signal) => finish(new Error(`Chrome exited during startup (${signal ?? code})`));
      child.stderr.on('data', onData);
      child.once('error', onError);
      child.once('exit', onExit);
    });
    child.stderr.resume();
    // A later 'error' (a failed kill, say) must not become an uncaught exception.
    child.on('error', () => {});
    const socket = new WebSocket(url);
    connection = new Connection(socket);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools WebSocket timed out')), 10_000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('DevTools WebSocket failed')); }, { once: true });
    });
    const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => connection.send(method, params, sessionId);
    const consoleMessages = [], exceptions = [], requests = [], loaded = new Set();
    let origins = new Set(), files = new Map(), intercepting = false;
    connection.listeners.add((event) => {
      if (event.sessionId !== sessionId) return;
      const p = event.params;
      if (event.method === 'Runtime.consoleAPICalled') consoleMessages.push({ type: p.type, text: p.args.map((a) => a.value ?? a.description ?? '').join(' ') });
      if (event.method === 'Runtime.exceptionThrown') exceptions.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
      if (event.method === 'Log.entryAdded' && p.entry.level === 'error') consoleMessages.push({ type: 'error', text: p.entry.text });
      if (event.method === 'Page.lifecycleEvent' && p.name === 'load') loaded.add(p.loaderId);
      // Every request the page makes passes through Fetch.requestPaused once localOnly() is on.
      if (event.method === 'Fetch.requestPaused') requests.push({ url: p.request.url, type: p.resourceType });
    });
    const page = {
      console: consoleMessages, exceptions, requests, send,
      async evaluate(fn) {
        const result = await send('Runtime.evaluate', {
          expression: typeof fn === 'function' ? `(${fn})()` : fn, awaitPromise: true, returnByValue: true,
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        return result.result.value;
      },
      async waitFor(selectorOrPredicate, timeout = 5000) {
        const expression = typeof selectorOrPredicate === 'string'
          ? `Boolean(document.querySelector(${JSON.stringify(selectorOrPredicate)}))` : selectorOrPredicate;
        const deadline = Date.now() + timeout;
        do {
          if (await page.evaluate(expression)) return;
          await pause(50);
        } while (Date.now() < deadline);
        throw new Error('Timed out waiting for page condition');
      },
      async goto(url) {
        const result = await send('Page.navigate', { url });
        if (result.errorText) throw new Error(`Navigation failed: ${result.errorText}`);
        const deadline = Date.now() + 10_000;
        while (result.loaderId && !loaded.has(result.loaderId)) {
          if (Date.now() > deadline) throw new Error('Navigation load timed out');
          await pause(50);
        }
      },
      async click(selector) {
        const point = await page.evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) throw new Error('Click target missing');
          el.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) throw new Error('Click target hidden');
          return {x: r.x + r.width / 2, y: r.y + r.height / 2};
        })()`);
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
      },
      async setViewport(width, height, mobile = false) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
        await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      },
      async screenshot(path) {
        const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, Buffer.from(data, 'base64'));
      },
      // Fulfil remote assets locally: tests must not call video, image or font services. `localFiles` maps a
      // remote URL to { type, body } for the rare asset a check needs for real (served from disk, not the network).
      async localOnly(origin, localFiles) {
        origins = new Set(Array.isArray(origin) ? origin : [origin]);
        if (localFiles) files = localFiles;
        if (intercepting) return;
        intercepting = true;
        connection.listeners.add(interceptor({ sessionId, send, origins: () => origins, exceptions, files: () => files }));
        await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      },
    };
    await send('Page.enable');
    await send('Page.setLifecycleEventsEnabled', { enabled: true });
    await send('Runtime.enable');
    await send('Log.enable');
    return { page, close };
  } catch (e) {
    // The startup error is the one worth reporting, not a cleanup error after it.
    await close().catch(() => {});
    throw e;
  }
}
