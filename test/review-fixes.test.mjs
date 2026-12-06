// Regression tests for the findings of a review of the whole tree: a path that used to stop the site preview, and
// household scaling for recipes that count items. The split-chunk save, GET // on the API server, the Host checks
// on reads and a web-page queue row are covered in test/server-hardening.test.mjs and test/queue.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { server as siteServer } from '../scripts/serve-site.mjs';
import { servingCount, parseServes, factorFor } from '../lib/scale.mjs';

let sitePort;

before(async () => {
  await new Promise((ok) => siteServer.listen(0, '127.0.0.1', ok));
  sitePort = siteServer.address().port;
});

after(async () => {
  siteServer.closeAllConnections?.();
  await new Promise((ok) => siteServer.close(ok));
});

/** A raw request line sent as written, so no client normalises the target. */
function rawGet(target, toPort) {
  return new Promise((ok, fail) => {
    // write, not end: the server closes the connection after answering (Connection: close).
    const sock = connect(toPort, '127.0.0.1', () => sock.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
    let text = '';
    sock.setEncoding('utf8');
    sock.setTimeout(5000, () => { sock.destroy(); fail(new Error(`no answer to GET ${target}`)); });
    sock.on('data', (c) => { text += c; });
    sock.on('end', () => ok(text));
    sock.on('error', fail);
  });
}

test('the site preview answers GET // with 400 and keeps serving', async () => {
  const raw = await rawGet('//', sitePort);
  assert.match(raw, /^HTTP\/1\.1 400 /);
  assert.match(raw, /Bad request path/);
  assert.match(await rawGet('/', sitePort), /^HTTP\/1\.1 200 /);
});

// The household button on the recipe page is driven through install() in test/feature-installers.test.mjs.
test('servingCount: servings scale to a household, counted items do not', () => {
  assert.equal(servingCount('4'), 4);
  assert.equal(servingCount('4 servings'), 4);
  assert.equal(servingCount('10 bowls'), 10);
  for (const items of ['about 12 nuggets', '9 rolls', '12 subs', '2 burritos', '7 burritos', '2 wraps (the description lists 2 flatbreads)']) {
    assert.ok(parseServes(items), `${items} still parses as a count for the scale control`);
    assert.equal(servingCount(items), null, items);
  }
  assert.equal(servingCount(null), null);
  assert.equal(servingCount('2 thighs per person'), null);
});

test('servingCount: a size word before servings keeps the count, a size word before items does not', () => {
  for (const serves of ['4 generous servings', '4 large portions', '4 small servings', '4 hearty servings', '4 big portions', 'serves 4 generous people']) {
    assert.equal(servingCount(serves), 4, serves);
    assert.equal(factorFor({ serves }, 2), 0.5, serves);
  }
  for (const items of ['4 large burritos', '12 big cookies', '4 burritos', '12 cookies', '1 large batch (as stated; serving count not given)', '4 large']) {
    assert.equal(servingCount(items), null, items);
    assert.equal(factorFor({ serves: items }, 2), null, items);
  }
});

test('factorFor scales servings to a household, never a count of items', () => {
  assert.equal(factorFor({ serves: '4' }, 6), 1.5);
  assert.equal(factorFor({ serves: '4 servings' }, 2), 0.5);
  for (const serves of ['9 rolls', '12 subs', 'about 12 nuggets', '2 thighs per person', null]) {
    assert.equal(factorFor({ serves }, 4), null, String(serves));
  }
});
