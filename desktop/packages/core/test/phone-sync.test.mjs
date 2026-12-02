import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
const WS = resolve('/root/a');
import { Memory } from '../src/memory.mjs';
import { PhoneMemorySync } from '../src/phone-sync.mjs';
// Exercises the real phone store so both implementations are checked together.
let MemoryStore;
try { ({ MemoryStore } = await import('../../../../android/plugin/dsh-plugin-android/lib/memory-store.js')); }
catch { MemoryStore = null; }

function fixture(t) {
  if (!MemoryStore) { t.skip('phone source tree not present'); return null; }
  const dir = mkdtempSync(join(process.cwd(), 'test-phone-'));
  const phone = new MemoryStore(join(dir, 'phone.db'));
  const fake = { async call({ action, ...body }) {
    if (action === 'sync-export') return phone.syncExport(body.cursor, body.limit);
    const result = phone.syncApply({ origin: body.origin, changes: body.changes });
    return { ok: true, result };
  } };
  return { dir, phone, fake };
}

test('phone changes become one chained PC record and both sides converge', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const row = phone.put({ content: '手机记忆', level: 'user' }, WS);
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    await sync.run();
    assert.equal(pc.list(WS).length, 1);
    phone.update(row.id, { content: '手机修改' }, WS);
    pc.write({ workspace: WS, content: '电脑记忆' });
    await sync.run();
    assert.equal(pc.list(WS).length, 2);
    assert.ok(pc.list(WS).some(c => c.content === '手机修改'));
    assert.ok(phone.list({ workspace: WS, limit: 50 }).some(r => r.content === '电脑记忆'));
    const before = pc.list(WS).length;
    await sync.run(); await sync.run();
    assert.equal(pc.list(WS).length, before, 'repeated sync does not duplicate');
    assert.equal(phone.list({ workspace: WS, limit: 50 }).filter(r => r.content === '电脑记忆').length, 1);
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('phone deletion tombstones propagate to PC and never resurrect', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const row = phone.put({ content: '将被删除' }, WS);
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    await sync.run();
    assert.equal(pc.list(WS).length, 1);
    phone.remove(row.id);
    await sync.run();
    assert.equal(pc.list(WS).length, 0);
    await sync.run();
    assert.equal(pc.list(WS).length, 0);
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('a lost acknowledgement replays the same batch without duplication', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    let fail = true;
    const flaky = { async call(body) {
      const result = await fake.call(body);
      if (body.action === 'sync-import' && fail) { fail = false; throw new Error('network lost'); }
      return result;
    } };
    const pc = new Memory(undefined, 'pc-1');
    pc.write({ workspace: WS, content: '只推一次' });
    const sync = new PhoneMemorySync({ phone: flaky, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    await assert.rejects(sync.run(), /network lost/);
    await sync.run();
    const rows = phone.list({ workspace: WS, limit: 50 });
    assert.equal(rows.filter(r => r.content === '只推一次').length, 1);
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('a phone edit of a PC-origin record continues the same PC entity', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    pc.merge([{ changeId: 'c1', entityId: 'e1', workspace: WS, content: '电脑原始', parents: [],
      deleted: false, originDevice: 'pc-1', updatedAt: 1000 }]);
    await sync.run();
    const mirror = phone.list({ workspace: WS, limit: 50 });
    assert.equal(mirror.length, 1);
    phone.update(mirror[0].id, { content: '电脑原始（手机上改的）' }, WS);
    await sync.run();
    const rows = pc.list(WS);
    assert.equal(rows.length, 1, 'the edit must not fork a second PC record');
    assert.equal(rows[0].content, '电脑原始（手机上改的）');
    assert.equal(rows[0].entityId, 'e1');
    assert.deepEqual(rows[0].parents, ['c1'], 'the edit chains onto the PC head');
    await sync.run();
    assert.equal(pc.list(WS).length, 1);
    assert.equal(phone.list({ workspace: WS, limit: 50 }).length, 1);
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('a stale phone edit loses to the newer PC head and the phone is corrected', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    pc.merge([{ changeId: 'c1', entityId: 'e1', workspace: WS, content: '第一版', parents: [],
      deleted: false, originDevice: 'pc-1', updatedAt: 1000 }]);
    await sync.run();
    const mirror = phone.list({ workspace: WS, limit: 50 });
    phone.update(mirror[0].id, { content: '手机改的旧版' }, WS);
    pc.merge([{ changeId: 'c2', entityId: 'e1', workspace: WS, content: '电脑的新版', parents: ['c1'],
      deleted: false, originDevice: 'pc-1', updatedAt: Date.now() + 60000 }]);
    await sync.run();
    assert.equal(pc.list(WS)[0].content, '电脑的新版', 'newer PC head wins');
    assert.equal(phone.list({ workspace: WS, limit: 50 })[0].content, '电脑的新版', 'phone converges on the winner');
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('a phone deletion of a PC-origin record deletes the PC entity too', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    pc.merge([{ changeId: 'c1', entityId: 'e1', workspace: WS, content: '将被手机删除', parents: [],
      deleted: false, originDevice: 'pc-1', updatedAt: 1000 }]);
    await sync.run();
    const mirror = phone.list({ workspace: WS, limit: 50 });
    phone.remove(mirror[0].id, WS);
    await sync.run();
    assert.equal(pc.list(WS).length, 0, 'the PC record is gone');
    const history = pc.list(WS, { includeDeleted: true });
    assert.equal(history.length, 1, 'history keeps one tombstoned head');
    assert.equal(history[0].deleted, true);
    await sync.run();
    assert.equal(pc.list(WS).length, 0, 'it never resurrects');
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});

test('a bridge envelope ({ok,result}) is unwrapped, not mistaken for a page', async t => {
  const { dir, phone, fake } = fixture(t) ?? {}; if (!phone) return;
  try {
    const wrapped = { url: new URL('http://127.0.0.1:1/'), async call(body) {
      if (body.action === 'sync-export') return { ok: true, result: phone.syncExport(body.cursor, body.limit) };
      return { ok: true, result: phone.syncApply({ origin: body.origin, changes: body.changes }) };
    } };
    phone.put({ content: '信封里的记录' }, WS);
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: wrapped, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    await sync.run();
    assert.equal(pc.list(WS).length, 1);
    pc.write({ workspace: WS, content: '电脑记录' });
    await sync.run();
    assert.equal(phone.list({ workspace: WS, limit: 50 }).filter(row => row.content === '电脑记录').length, 1);
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});
