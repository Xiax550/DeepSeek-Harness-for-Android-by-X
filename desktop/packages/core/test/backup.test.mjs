import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/store.mjs';
import { Memory } from '../src/memory.mjs';
test('independent memory instances do not overwrite committed writes; backup reopens', async () => {
  const root = mkdtempSync(join(process.cwd(), 'test-backup-'));
  const store = new Store(join(root, 'source.sqlite'));
  let restored;
  try {
    const a = new Memory(store, 'a'), b = new Memory(store, 'b');
    a.write({ workspace: 'w', content: 'one' });
    b.write({ workspace: 'w', content: 'two' });
    assert.equal(a.list('w').length, 2);
    await store.backup(join(root, 'backup.sqlite'));
    restored = new Store(join(root, 'backup.sqlite'));
    assert.equal(new Memory(restored, 'c').list('w').length, 2);
  } finally { restored?.close(); store.close(); rmSync(root, { recursive: true }); }
});
