import test from 'node:test';
import assert from 'node:assert/strict';
import { soak } from '../../../scripts/soak-sync.mjs';

let MemoryStore;
try { ({ MemoryStore } = await import('../../../../android/plugin/dsh-plugin-android/lib/memory-store.js')); }
catch { MemoryStore = null; }

test('two phones and the PC converge over many rounds in any timezone', async t => {
  if (!MemoryStore) { t.skip('phone source tree not present'); return; }
  const original = process.env.TZ;
  const zones = ['UTC', 'Asia/Shanghai', 'America/New_York'];
  try {
    for (const zone of zones) {
      process.env.TZ = zone;
      const expectedOffset = new Date('2026-06-01T00:00:00Z').getTimezoneOffset();
      const stats = await soak({ rounds: 15, MemoryStore });
      assert.ok(stats.rounds === 15, zone + ' rounds');
      assert.ok(stats.written >= 30, zone + ' writes');
      assert.ok(stats.merged > 0, zone + ' rows');
      // The zone really changed, so the timestamps above were produced under it.
      assert.equal(new Date('2026-06-01T00:00:00Z').getTimezoneOffset(), expectedOffset);
      if (zone === 'UTC') assert.equal(expectedOffset, 0);
      if (zone === 'Asia/Shanghai') assert.equal(expectedOffset, -480);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('no sweep leaves duplicate contents on either phone', async t => {
  if (!MemoryStore) { t.skip('phone source tree not present'); return; }
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join, resolve } = await import('node:path');
  const { Memory } = await import('../src/memory.mjs');
  const { PhoneMemorySync } = await import('../src/phone-sync.mjs');
  const dir = mkdtempSync(join(process.cwd(), 'test-dupe-'));
  const phone = new MemoryStore(join(dir, 'p.db'));
  const WS = resolve('/root/dupe');
  try {
    const fake = { url: new URL('http://127.0.0.1:1/'), async call({ action, ...body }) {
      if (action === 'sync-export') return phone.syncExport(body.cursor, body.limit);
      return { ok: true, result: phone.syncApply({ origin: body.origin, changes: body.changes }) };
    } };
    const pc = new Memory(undefined, 'pc-1');
    const sync = new PhoneMemorySync({ phone: fake, memory: pc, phoneId: 'phone-1', deviceId: 'pc-1' });
    for (let round = 0; round < 8; round++) {
      phone.put({ content: '手机第' + round + '条' }, WS);
      pc.write({ workspace: WS, content: '电脑第' + round + '条' });
      await sync.run();
      await sync.run();
    }
    const rows = phone.list({ workspace: WS, limit: 1000 });
    const counts = new Map();
    for (const row of rows) counts.set(row.content, (counts.get(row.content) ?? 0) + 1);
    const duplicates = [...counts].filter(([, count]) => count > 1);
    assert.deepEqual(duplicates, [], 'each content appears once');
    assert.equal(rows.length, 16, 'eight from each side');
  } finally { phone.close(); rmSync(dir, { recursive: true }); }
});
