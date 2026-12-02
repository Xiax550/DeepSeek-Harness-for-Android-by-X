import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHost } from '../src/server.mjs';
import { HttpTransport } from '#core/transport.mjs';

async function open(t, phone) {
  const host = createHost({ phone });
  const url = await host.listen(0);
  t.after(() => host.close());
  return { host, client: new HttpTransport(url, host.token) };
}

test('a write waits on the PC, then reaches the phone with its tier', async t => {
  const calls = [];
  const phone = {
    async status() { calls.push(['status']); return { ok: true }; },
    async action(name, params) { calls.push(['action', name, params]); return { ok: true, backend: 'accessibility' }; },
    async withdraw() { calls.push(['withdraw']); return { ok: true }; }
  };
  const { client } = await open(t, phone);
  const session = await client.call('/v1/sessions', { workspaceId: 'w' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'w', title: 'tap', action: 'phone.tap', params: { x: 10, y: 20 } });
  assert.equal(task.status, 'waiting_approval');
  assert.equal(task.risk, 'write');
  assert.equal(calls.length, 0, 'nothing touches the phone before the PC approves');
  await client.call('/v1/approve', { id: task.id, approvalId: task.approvalId, allow: true });
  await delay(30);
  const snapshot = await client.call('/v1/snapshot');
  assert.equal(snapshot.tasks[0].status, 'done');
  assert.deepEqual(calls, [['action', 'phone.tap', { x: 10, y: 20 }]]);
  assert.equal(JSON.parse(JSON.stringify(snapshot.tasks[0].result)).ok, true);
});

test('cancelling a waiting write withdraws the phone dialog at once', async t => {
  const calls = [];
  const phone = {
    async status() { return { ok: true }; },
    async action() { throw new Error('must not run'); },
    async withdraw() { calls.push('withdraw'); return { ok: true }; }
  };
  const { client } = await open(t, phone);
  const session = await client.call('/v1/sessions', { workspaceId: 'w' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'w', title: 'swipe', action: 'phone.swipe', params: { x1: 1, y1: 2, x2: 3, y2: 4 } });
  assert.equal(task.status, 'waiting_approval');
  await client.call('/v1/cancel', { id: task.id });
  assert.deepEqual(calls, ['withdraw']);
});

test('cancelling a running write aborts it and withdraws the dialog', async t => {
  let seen;
  const calls = [];
  const phone = {
    async status() { return { ok: true }; },
    async action(name, params, signal) {
      seen = { name, params, aborted: false };
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { seen.aborted = true; reject(new Error('aborted')); });
      });
    },
    async withdraw() { calls.push('withdraw'); return { ok: true }; }
  };
  const { client } = await open(t, phone);
  const session = await client.call('/v1/sessions', { workspaceId: 'w' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'w', title: 'type', action: 'phone.type', params: { text: '你好' } });
  await client.call('/v1/approve', { id: task.id, approvalId: task.approvalId, allow: true });
  await delay(30);
  assert.deepEqual(seen.name, 'phone.type');
  await client.call('/v1/cancel', { id: task.id });
  await delay(30);
  assert.equal(seen.aborted, true);
  assert.ok(calls.includes('withdraw'));
  assert.equal((await client.call('/v1/snapshot')).tasks[0].status, 'cancelled');
});

test('a refused write never reaches the phone', async t => {
  const calls = [];
  const phone = {
    async status() { return { ok: true }; },
    async action() { calls.push('action'); return { ok: true }; },
    async withdraw() { calls.push('withdraw'); return { ok: true }; }
  };
  const { client } = await open(t, phone);
  const session = await client.call('/v1/sessions', { workspaceId: 'w' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'w', title: 'launch', action: 'phone.launch', params: { what: '设置' } });
  assert.equal(task.risk, 'danger');
  await client.call('/v1/approve', { id: task.id, approvalId: task.approvalId, allow: false });
  await delay(20);
  assert.equal(calls.includes('action'), false);
  assert.equal((await client.call('/v1/snapshot')).tasks[0].status, 'cancelled');
});

test('reads execute without the PC gate and expose the action table', async t => {
  const calls = [];
  const phone = {
    async status() { calls.push('status'); return { ok: true, ball: true }; },
    async action() { calls.push('action'); return { ok: true }; },
    async withdraw() { calls.push('withdraw'); return { ok: true }; }
  };
  const { client } = await open(t, phone);
  const session = await client.call('/v1/sessions', { workspaceId: 'w' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'w', title: '状态', action: 'phone.status' });
  await delay(30);
  assert.equal(task.status, 'queued');
  assert.equal((await client.call('/v1/snapshot')).tasks[0].status, 'done');
  assert.deepEqual(calls, ['status']);
  const actions = await client.call('/v1/phone/actions');
  assert.equal(actions['phone.tap'].risk, 'write');
});

test('plugins can be listed and run through the authenticated host', async t => {
  const host = createHost();
  const url = await host.listen(0);
  t.after(() => host.close());
  const headers = { authorization: 'Bearer ' + host.token, 'content-type': 'application/json' };
  assert.equal((await fetch(url + '/v1/plugins')).status, 401);
  const list = await (await fetch(url + '/v1/plugins', { headers })).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'system-info');
  assert.deepEqual(list[0].actions, [{ id: 'info', risk: 'read' }]);
  const run = await (await fetch(url + '/v1/plugins/run', { method: 'POST', headers, body: JSON.stringify({ pluginId: 'system-info', actionId: 'info' }) })).json();
  assert.equal(typeof run.version, 'string');
  const bad = await fetch(url + '/v1/plugins/run', { method: 'POST', headers, body: JSON.stringify({ pluginId: 'system-info', actionId: 'shell' }) });
  assert.equal(bad.status, 400);
});
