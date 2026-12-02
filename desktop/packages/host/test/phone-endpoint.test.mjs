import test from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../src/server.mjs';
import { HttpTransport } from '#core/transport.mjs';

test('host exposes authenticated phone sync and reports a clear error when unconfigured', async t => {
  const host = createHost();
  const url = await host.listen(0);
  t.after(() => host.close());
  const client = new HttpTransport(url, host.token);
  await assert.rejects(client.call('/v1/phone/sync', {}), /尚未配置手机记忆连接/);
});

test('configured phone sync moves records in both directions over HTTP', async t => {
  let pull = 0, push = 0;
  const phoneChanges = () => pull === 0 ? [
    { seq: 1, entity_id: 'p1', workspace: '/root/a', operation: 'upsert', record: { workspace: '/root/a', content: '手机端记录', level: 'user', updated_at: 100 } }
  ] : [];
  const phone = { url: new URL('http://127.0.0.1:1/'), async call({ action, cursor, changes }) {
    if (action === 'sync-export') {
      const list = phoneChanges();
      pull = 1;
      return { deviceId: 'phone-device', changes: list, cursor: 1, more: false };
    }
    push += changes.length;
    return { ok: true, result: { accepted: changes.length, applied: changes.length, skipped: 0, conflicts: 0 } };
  } };
  const host = createHost({ phoneMemory: phone });
  const url = await host.listen(0);
  t.after(() => host.close());
  const client = new HttpTransport(url, host.token);
  const memory = host.engine; // engine is exposed; memory lives behind HTTP
  await client.call('/v1/memory/write', { workspace: '/root/a', content: '电脑端记录' });
  const first = await client.call('/v1/phone/sync', {});
  assert.equal(first.pull, 1);
  assert.equal(push, 1, 'local change pushed once');
  const list = await client.call('/v1/memory/list', { workspace: '/root/a' });
  assert.equal(list.length, 2);
  const second = await client.call('/v1/phone/sync', {});
  assert.equal(second.push, first.push, 'nothing new to push');
  assert.ok(memory);
});
