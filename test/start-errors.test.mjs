// What a newcomer reads when `npm start` or `npm run site` cannot start: one line that says what to change, no stack
// trace. Only loopback addresses are opened here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from './helpers/bank.mjs';

const listenModule = () => import('../scripts/listen.mjs');

/**
 * Runs a server script that should refuse to start; one that starts after all is stopped at its first line. The HOST
 * of the shell that runs the tests does not count.
 */
function start(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(ROOT, script)], { env: { ...process.env, HOST: undefined, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; child.kill(); });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** A port on 127.0.0.1 that is in use until the test ends. */
async function busyPort(t) {
  const holder = createServer();
  await new Promise((resolve, reject) => holder.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => holder.close(resolve)));
  return String(holder.address().port);
}

for (const [script, variable] of [['server.mjs', 'PORT'], ['scripts/serve-site.mjs', 'SITE_PORT']]) {
  test(`${script}: a port in use is one plain line that names the setting`, async (t) => {
    const port = await busyPort(t);
    const r = await start(script, { [variable]: port });
    assert.equal(r.code, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, `Port ${port} on 127.0.0.1 is already in use, perhaps by this same server in another terminal. `
      + `Stop that one, or set ${variable} to another port.\n`);
  });

  test(`${script}: a port that is not a port number is named`, async () => {
    for (const bad of ['abc', '99999', '-1', '47.5']) {
      const r = await start(script, { [variable]: bad });
      assert.equal(r.code, 1, bad);
      assert.equal(r.stderr, `${variable} must be a port number from 0 to 65535, not "${bad}".\n`);
    }
  });
}

test('an address this machine does not have names HOST', async () => {
  // 192.0.2.1 is reserved for documentation (RFC 5737): no machine has it.
  const r = await start('server.mjs', { HOST: '192.0.2.1', PORT: '0' });
  assert.equal(r.code, 1);
  assert.equal(r.stderr, 'HOST is "192.0.2.1", which is not an address of this machine. Unset HOST to use 127.0.0.1.\n');
});

test('other start problems say what to change, and an unknown one keeps its own message', async () => {
  const { startProblem } = await listenModule();
  const at = { host: '127.0.0.1', port: 80, portVar: 'PORT' };
  assert.match(startProblem({ code: 'EACCES' }, at), /^This user may not open port 80\. Set PORT to a port from 1024 up\.$/);
  for (const code of ['ENOTFOUND', 'EAI_AGAIN']) {
    assert.match(startProblem({ code }, { ...at, host: 'nope.invalid' }), /^HOST is "nope\.invalid", which is not an address/);
  }
  assert.equal(startProblem({ code: 'EMFILE', message: 'listen EMFILE' }, at), 'The server could not start: listen EMFILE');
});

test('an empty HOST or PORT means the default, never every interface or a random port', async () => {
  const { startSettings } = await listenModule();
  for (const unset of [undefined, '', ' ']) {
    assert.deepEqual(startSettings({ host: unset, port: unset, defaultPort: 4780 }), { host: '127.0.0.1', port: 4780 });
  }
  assert.deepEqual(startSettings({ host: '192.168.1.20', port: '8080', defaultPort: 4780 }), { host: '192.168.1.20', port: 8080 });
});

test('the printed address can be opened on this machine', async () => {
  const { pageUrl } = await listenModule();
  assert.equal(pageUrl('127.0.0.1', 4780), 'http://127.0.0.1:4780');
  assert.equal(pageUrl('kitchen.lan', 4780), 'http://kitchen.lan:4780');
  assert.equal(pageUrl('fd7a::1', 4780), 'http://[fd7a::1]:4780');
  // A wildcard is no address to open: the API refuses it as a host name (allowedHosts in server.mjs).
  assert.equal(pageUrl('0.0.0.0', 4780), 'http://127.0.0.1:4780');
  for (const any of ['::', '::0', '0:0:0:0:0:0:0:0']) assert.equal(pageUrl(any, 4780), 'http://[::1]:4780', any);
  assert.equal(pageUrl('::1', 4780), 'http://[::1]:4780');
  assert.equal(pageUrl('10.0.0.1', 4780), 'http://10.0.0.1:4780');
});

test('without HOST, or with an empty one, the server really listens on 127.0.0.1 only', async (t) => {
  const { startServer } = await listenModule();
  const saved = process.env.HOST;
  t.after(() => { if (saved === undefined) delete process.env.HOST; else process.env.HOST = saved; });
  t.mock.method(console, 'log', () => {});
  for (const unset of [undefined, '']) {
    if (unset === undefined) delete process.env.HOST;
    else process.env.HOST = unset;
    const server = createServer();
    startServer(server, { label: 'Test', portVar: 'PORT', port: '0', defaultPort: 0 });
    await once(server, 'listening');
    const { address } = server.address();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(address, '127.0.0.1');
  }
});
