import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MemoryStore } from '../lib/memory-store.js';

const WS = resolve('/root/a');
const require = createRequire(import.meta.url);
const temp = () => mkdtempSync(join(process.cwd(), 'test-backflow-'));

function mirror(store, content = '电脑上的记录', at = 1000) {
  store.syncApply({ origin: 'pc-1', changes: [
    { entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content, level: 'fact', updated_at: at } }
  ] });
  return store.list({ workspace: WS, limit: 50 }).find(row => row.content === content);
}

test('editing a mirrored record logs the edit against its origin, not as a new local row', () => {
  const dir = temp();
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const row = mirror(store);
    assert.equal(row.sync_origin, 'remote');
    const before = store.syncExport().cursor;
    store.update(row.id, { content: '手机上改的' }, WS);
    const changes = store.syncChanges(before).changes;
    assert.equal(changes.length, 1);
    assert.equal(changes[0].entity_id, 'e1', 'the original entity id is kept');
    assert.equal(changes[0].sync_target, 'pc-1', 'the change is addressed at the PC');
    assert.equal(changes[0].operation, 'upsert');
    assert.equal(changes[0].record.content, '手机上改的');
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 1, 'no duplicate row is created');
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});

test('deleting a mirrored record logs a targeted delete', () => {
  const dir = temp();
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const row = mirror(store, '会被手机删掉');
    const before = store.syncExport().cursor;
    store.remove(row.id, WS);
    const changes = store.syncChanges(before).changes;
    assert.equal(changes.length, 1);
    assert.equal(changes[0].operation, 'delete');
    assert.equal(changes[0].entity_id, 'e1');
    assert.equal(changes[0].sync_target, 'pc-1');
    assert.equal(store.list({ workspace: WS, limit: 50 }).length, 0);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});

test('applying a batch never echoes it back into the outbound log', () => {
  const dir = temp();
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    const before = store.syncExport().cursor;
    store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'e9', operation: 'upsert', record: { workspace: WS, content: '一次写入', updated_at: 2000 } }
    ] });
    const row = store.list({ workspace: WS, limit: 50 })[0];
    store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'e9', operation: 'upsert', record: { workspace: WS, content: '二次写入', updated_at: 3000 } }
    ] });
    store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'e9', operation: 'delete', record: { workspace: WS, updated_at: 4000 } }
    ] });
    assert.ok(row);
    assert.equal(store.syncExport(before).changes.length, 0);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});

test('timestamps written in another timezone land on the same instant', () => {
  const dir = temp();
  const store = new MemoryStore(join(dir, 'memory.db'));
  try {
    store.syncApply({ origin: 'pc-1', changes: [
      { entity_id: 'e1', operation: 'upsert', record: { workspace: WS, content: '上海写的', updated_at: '2026-11-29T20:00:00+08:00' } },
      { entity_id: 'e2', operation: 'upsert', record: { workspace: WS, content: '纽约写的', updated_at: '2026-11-29T07:00:00-05:00' } },
      { entity_id: 'e3', operation: 'upsert', record: { workspace: WS, content: '毫秒写的', updated_at: '1796000000000' } }
    ] });
    const rows = store.list({ workspace: WS, limit: 50 });
    const at = content => rows.find(row => row.content === content).updated_at;
    assert.equal(at('上海写的'), at('纽约写的'), 'same instant regardless of the offset');
    assert.equal(at('毫秒写的'), 1796000000000);
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});

test('an older database gains the back-propagation column without losing its log', () => {
  const dir = temp();
  const file = join(dir, 'memory.db');
  const { DatabaseSync } = require('node:sqlite');
  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE memories (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, level TEXT NOT NULL,
      content TEXT NOT NULL, project TEXT NOT NULL, keywords TEXT NOT NULL,
      importance INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, source TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE memory_sync_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL,
      workspace TEXT NOT NULL, operation TEXT NOT NULL, record TEXT NOT NULL);`);
  legacy.prepare('INSERT INTO memories (id,workspace,level,content,project,keywords,importance,status,created_at,updated_at,source,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('old-1', WS, 'fact', '旧版本留下的记忆', '全局', '[]', 1, 'active', 10, 10, 'DHA', '{}');
  legacy.prepare('INSERT INTO memory_sync_log(entity_id,workspace,operation,record) VALUES (?,?,?,?)')
    .run('old-1', WS, 'upsert', JSON.stringify({ id: 'old-1', workspace: WS, content: '旧版本留下的记忆', updated_at: 10 }));
  legacy.close();

  const store = new MemoryStore(file);
  try {
    const columns = store.db.prepare('PRAGMA table_info(memory_sync_log)').all().map(row => row.name);
    assert.ok(columns.includes('sync_target'), 'the new column is added');
    assert.equal(store.setting('schema-version', 0), 2);
    const changes = store.syncChanges(0).changes;
    assert.equal(changes.length, 1, 'the existing log survives');
    assert.equal(changes[0].entity_id, 'old-1');
    assert.equal(changes[0].sync_target, null);
    assert.equal(store.get('old-1').content, '旧版本留下的记忆');
  } finally { store.close(); rmSync(dir, { recursive: true }); }
});
