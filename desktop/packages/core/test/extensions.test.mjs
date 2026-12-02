import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginRegistry } from '../src/plugins.mjs';
import { convertLegacyMemory } from '../src/legacy-memory.mjs';
import { Memory } from '../src/memory.mjs';
test('plugin action allowlist and cancellation', async () => {
  const plugins = new PluginRegistry();
  plugins.register({ id: 'host-info', name: 'Host', api: 1, actions: [{ id: 'info', risk: 'read' }] }, { info: async input => input });
  assert.deepEqual(await plugins.run('host-info', 'info', { a: 1 }), { a: 1 });
  await assert.rejects(plugins.run('host-info', 'delete', {}));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(plugins.run('host-info', 'info', {}, controller.signal));
});
test('legacy import is idempotent and retains metadata without mutating source', () => {
  const row = { id: 'one', workspace: '/root/project', content: '中文记忆', level: 'user', status: 'active', updated_at: 12 };
  const before = structuredClone(row);
  const changes = convertLegacyMemory([row]); const memory = new Memory(undefined, 'new');
  memory.merge(changes); memory.merge(changes);
  assert.equal(memory.list(row.workspace).length, 1);
  assert.equal(memory.list(row.workspace)[0].metadata.level, 'user');
  assert.deepEqual(row, before);
});
