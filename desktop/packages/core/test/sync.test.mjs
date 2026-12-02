import test from 'node:test';
import assert from 'node:assert/strict';
import { Memory } from '../src/memory.mjs';
import { Store } from '../src/store.mjs';
import { MemorySync } from '../src/sync.mjs';
test('sync retries safely after lost acknowledgement and preserves both sides', async () => {
  const store = new Store(), remote = new Memory(undefined, 'remote'), local = new Memory(store, 'local');
  local.write({ workspace: 'w', content: 'local' }); remote.write({ workspace: 'w', content: 'remote' });
  let fail = true;
  const transport = { async call(path, body) {
    if (path.endsWith('snapshot')) return { hostId: 'remote' };
    if (path.endsWith('export')) return remote.export(body.cursor);
    const ack = remote.merge(body.changes);
    if (fail) { fail = false; throw new Error('network lost'); }
    return ack;
  }};
  const sync = new MemorySync({ memory: local, transport, store, peerId: 'remote' });
  await assert.rejects(sync.run(), /network lost/);
  assert.equal(store.get('sync:remote').push, 0);
  await sync.run(); await sync.run();
  assert.equal(remote.list('w').length, 2); assert.equal(local.list('w').length, 2);
  store.close();
});
test('sync refuses a changed host identity', async () => {
  const sync = new MemorySync({ memory: new Memory(undefined, 'a'), peerId: 'expected', transport: { call: async () => ({ hostId: 'other' }) } });
  await assert.rejects(sync.run(), /identity changed/);
});
test('large Chinese memories paginate within HTTP budget', () => {
  const m = new Memory(undefined, 'a');
  for (let i = 0; i < 5; i++) m.write({ workspace: 'w', content: '中'.repeat(20000) });
  const page = m.export();
  assert.equal(page.changes.length, 1); assert.equal(page.more, true);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 262144);
});
