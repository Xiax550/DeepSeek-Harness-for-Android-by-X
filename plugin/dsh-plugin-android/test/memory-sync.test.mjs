import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MemoryStore } from '../lib/memory-store.js';
test('existing records seed once without changing identity or contents', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-seed-'));
  let store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const row = store.put({ content: '原有记忆' }, '/root/project');
    store.db.exec("DROP TRIGGER memory_sync_insert; DROP TRIGGER memory_sync_update; DROP TRIGGER memory_sync_delete; DROP TABLE memory_sync_log; DELETE FROM metadata WHERE key='sync-log-seeded'");
    store.close(); store = new MemoryStore(join(dir, 'memory.db'));
    assert.equal(store.syncChanges().changes.length, 1);
    assert.equal(store.syncChanges().changes[0].record.id, row.id);
    assert.equal(store.get(row.id).content, row.content);
    store.close(); store = new MemoryStore(join(dir, 'memory.db'));
    assert.equal(store.syncChanges().changes.length, 1);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
const WS = resolve('/root/a');
test('remote mirrors stay out of the outbound log and never duplicate local rows', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-apply-'));
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const local = store.put({ content: '手机上的原始记忆' }, WS);
    const before = store.syncExport().cursor;
    const result = store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '电脑新记忆', level: 'user', updated_at: 100 } },
      { entity_id: 'e2', operation: 'upsert', record: { workspace: WS, content: '手机上的原始记忆', level: 'fact', updated_at: 100 } },
      { entity_id: 'e3', operation: 'upsert', record: { workspace: 'C:/work', content: '电脑路径记忆', level: 'project', updated_at: 120 } }
    ] });
    assert.equal(result.applied, 2);
    assert.equal(result.skipped, 1, 'identical local content is not duplicated');
    assert.equal(store.syncExport(before).changes.length, 0, 'remote mirrors do not echo back');
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 2);
    store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '电脑更新', level: 'user', updated_at: 200 } }] });
    assert.ok(store.list({ workspace: WS, limit: 50 }).some(row => row.content === '电脑更新'));
    assert.equal(store.syncExport(before).changes.length, 0);
    assert.equal(store.get(local.id).content, '手机上的原始记忆');
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
test('tombstones stop stale upserts from resurrecting deleted remote rows', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-tomb-'));
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '会被删除', level: 'fact', updated_at: 100 } }] });
    store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'e1', operation: 'delete', record: { workspace: WS, updated_at: 200 } }] });
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 0);
    const stale = store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '旧内容回流', level: 'fact', updated_at: 150 } }] });
    assert.equal(stale.applied, 0);
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 0);
    store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '删除后的新内容', level: 'fact', updated_at: 300 } }] });
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 1);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
test('divergent facts from another device are marked conflict instead of overwritten', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-conflict-'));
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    store.put({ content: '用户使用手机 A', level: 'fact', fact_key: '用户/当前手机' }, WS);
    const result = store.syncApply({ origin: 'pc-1', changes: [{ entity_id: 'm1', operation: 'upsert', record: { workspace: WS, content: '用户使用手机 B', level: 'fact', fact_key: '用户/当前手机', updated_at: 500 } }] });
    assert.equal(result.conflicts, 1);
    const rows = store.list({ workspace: WS, status: 'conflict', limit: 50 });
    assert.equal(rows.length, 2);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
test('invalid batches roll back atomically and self-origin is rejected', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-atomic-'));
    const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    assert.throws(() => store.syncApply({ origin: store.deviceId(), changes: [] }));
    assert.throws(() => store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'ok', operation: 'upsert', record: { workspace: WS, content: '先写入', level: 'fact', updated_at: 10 } },
      { entity_id: 'bad', operation: 'upsert', record: { workspace: WS, content: '', level: 'fact', updated_at: 10 } }
    ] }));
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 0);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
test('phone change log retains deletions, survives reopen and rolls back atomically', () => {
  const dir = mkdtempSync(join(process.cwd(), 'test-sync-'));
  let store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const row = store.put({ content: '测试记忆' }, '/root/project');
    const start = store.syncChanges().cursor;
    store.recordUse([row], 'recall');
    assert.equal(store.syncChanges(start).changes.length, 0);
    store.update(row.id, { content: '修改记忆' }, '/root/project');
    assert.ok(store.syncChanges(start).changes.some(c => c.record.content === '修改记忆'));
    const before = store.syncChanges().cursor;
    store.db.exec('BEGIN'); store.remove(row.id); store.db.exec('ROLLBACK');
    assert.equal(store.syncChanges(before).changes.length, 0);
    store.remove(row.id);
    assert.equal(store.syncChanges(before).changes[0].operation, 'delete');
    store.close(); store = new MemoryStore(join(dir, 'memory.db'));
    assert.equal(store.syncChanges(before).changes[0].entity_id, row.id);
    assert.throws(() => store.syncChanges(-1));
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
