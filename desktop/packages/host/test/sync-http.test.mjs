import test from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../src/server.mjs';
import { Memory } from '#core/memory.mjs';
import { MemorySync } from '#core/sync.mjs';
import { HttpTransport } from '#core/transport.mjs';
test('two-way sync transfers Chinese records over authenticated HTTP', async t => {
  const host = createHost(); const url = await host.listen(0); t.after(() => host.close());
  const transport = new HttpTransport(url, host.token);
  await transport.call('/v1/memory/write', { workspace: 'w', content: 'remote' });
  const memory = new Memory(undefined, 'local');
  memory.write({ workspace: 'w', content: '中'.repeat(20000) });
  const sync = new MemorySync({ memory, transport, peerId: host.engine.hostId });
  await sync.run();
  assert.equal(memory.list('w').length, 2);
  assert.equal((await transport.call('/v1/memory/list', { workspace: 'w' })).length, 2);
});
