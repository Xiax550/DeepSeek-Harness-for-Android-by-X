import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AndroidBridge, REMOTE_ACTIONS, normalizeParams } from '../src/bridge.mjs';
test('reject non-loopback phone endpoints and absent token', () => {
  for (const baseUrl of ['http://example.com', 'http://127.0.0.1/a', 'http://user@127.0.0.1']) {
    assert.throws(() => new AndroidBridge({ baseUrl, token: 'test' }));
  }
  assert.throws(() => new AndroidBridge({ baseUrl: 'http://127.0.0.1', token: '' }));
});
test('read-only adapter uses phone authentication and correct route', async t => {
  const server = createServer((req, res) => {
    assert.equal(req.url, '/remote/status');
    assert.equal(req.method, 'POST');
    assert.equal(req.headers['x-dha-remote-token'], 'test');
    assert.equal(req.headers['x-dsh-token'], undefined);
    res.setHeader('content-type', 'application/json'); res.end('{"enabled":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const bridge = new AndroidBridge({ baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'test' });
  assert.deepEqual(await bridge.status(), { enabled: true });
});

test('every remote action has a risk tier and the table is closed', () => {
  assert.equal(REMOTE_ACTIONS['phone.status'].risk, 'read');
  assert.equal(REMOTE_ACTIONS['phone.tree'].risk, 'read');
  assert.equal(REMOTE_ACTIONS['phone.tap'].risk, 'write');
  assert.equal(REMOTE_ACTIONS['phone.type'].risk, 'write');
  assert.equal(REMOTE_ACTIONS['phone.launch'].risk, 'danger');
  assert.equal(Object.keys(REMOTE_ACTIONS).length, 9);
  assert.equal(REMOTE_ACTIONS['phone.shell'], undefined);
});

test('params are normalized and nonsense is refused before it reaches the phone', () => {
  assert.deepEqual(normalizeParams('phone.tap', { x: 10.4, y: 20.6 }), { x: 10, y: 21 });
  assert.deepEqual(normalizeParams('phone.swipe', { x1: 1, y1: 2, x2: 3, y2: 4 }), { x1: 1, y1: 2, x2: 3, y2: 4, ms: 300 });
  assert.deepEqual(normalizeParams('phone.tree', { text: true }), { text: true });
  assert.deepEqual(normalizeParams('phone.tree', {}), { text: false });
  assert.deepEqual(normalizeParams('phone.status', {}), {});
  for (const [action, params] of [
    ['phone.tap', {}], ['phone.tap', { x: -1, y: 5 }], ['phone.tap', { x: 'a', y: 5 }],
    ['phone.swipe', { x1: 1, y1: 2, x2: 3, y2: 4, ms: 10 }],
    ['phone.type', { text: '' }], ['phone.type', { text: 'x'.repeat(4001) }],
    ['phone.click', { label: '' }], ['phone.launch', { what: '' }],
    ['phone.key', { name: '' }], ['phone.nope', {}], ['phone.tap', []]
  ]) {
    assert.throws(() => normalizeParams(action, params), undefined, action + ' ' + JSON.stringify(params));
  }
});

test('writes and danger actions call the action route and carry the tier back', async t => {
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    seen.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    res.setHeader('content-type', 'application/json');
    res.end('{"ok":true,"message":"tapped"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const bridge = new AndroidBridge({ baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'test', peerId: 'PC-1' });
  const result = await bridge.action('phone.tap', { x: 5, y: 6 });
  assert.equal(result.risk, 'write');
  assert.equal(seen[0].url, '/remote/action');
  assert.deepEqual(seen[0].body, { peerId: 'PC-1', action: 'phone.tap', params: { x: 5, y: 6 } });
  await bridge.withdraw();
  assert.equal(seen[1].url, '/remote/withdraw');
  assert.deepEqual(seen[1].body, { peerId: 'PC-1' });
  await assert.rejects(bridge.action('phone.shell', {}), /Unknown phone action/);
});
