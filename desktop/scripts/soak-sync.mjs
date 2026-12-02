/**
 * Long-run phone/PC memory sync soak.
 *
 * Two simulated phones write, edit and delete against one PC memory. Every round
 * syncs both phones and then checks that all three agree on the active contents.
 * Run it directly to see the timezone in use; the test suite calls the same
 * function with a larger round count.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Memory } from '../packages/core/src/memory.mjs';
import { Store } from '../packages/core/src/store.mjs';
import { PhoneMemorySync } from '../packages/core/src/phone-sync.mjs';

const WORKSPACE = process.platform === 'win32' ? resolve('/dha/soak') : '/dha/soak';

function connect(phone, memory, id, store) {
  const fake = {
    url: new URL('http://127.0.0.1:1/'),
    async call({ action, ...body }) {
      if (action === 'sync-export') return phone.syncExport(body.cursor, body.limit);
      return { ok: true, result: phone.syncApply({ origin: body.origin, changes: body.changes }) };
    }
  };
  return new PhoneMemorySync({ phone: fake, memory, store, phoneId: id, deviceId: 'pc-1' });
}

export async function soak({ rounds = 12, MemoryStore }) {
  if (!MemoryStore) throw new Error('MemoryStore required');
  const dir = mkdtempSync(join(tmpdir(), 'dha-soak-'));
  const phones = [new MemoryStore(join(dir, 'a.db')), new MemoryStore(join(dir, 'b.db'))];
  const store = new Store(join(dir, 'pc.json'));
  const pc = new Memory(store, 'pc-1');
  const syncs = phones.map((phone, index) => connect(phone, pc, 'phone-' + (index + 1), undefined));
  const active = phone => phone.list({ workspace: WORKSPACE, limit: 10000 }).filter(row => row.status !== 'stale' && row.status !== 'archived');
  const contents = rows => new Set(rows.map(row => row.content));
  const stats = { rounds: 0, written: 0, edited: 0, deleted: 0, merged: 0 };
  try {
    for (let round = 1; round <= rounds; round++) {
      stats.rounds++;
      const phone = phones[round % 2];
      const content = '第' + round + '轮-手机' + (round % 2 + 1) + '写入';
      phone.put({ content, level: 'fact' }, WORKSPACE);
      stats.written++;
      pc.merge([{ changeId: 'pc-' + round, entityId: 'pc-e' + round, workspace: WORKSPACE,
        content: '第' + round + '轮-电脑写入', parents: [], deleted: false, originDevice: 'pc-1',
        updatedAt: Date.now() + round }]);
      stats.written++;
      const mine = active(phone).filter(row => row.content.includes('手机' + (round % 2 + 1) + '写入'));
      if (round % 3 === 0 && mine.length) {
        phone.update(mine[0].id, { content: mine[0].content + '（改）' }, WORKSPACE);
        stats.edited++;
      }
      const pcHead = pc.list(WORKSPACE)[0];
      if (round % 4 === 0 && pcHead) {
        pc.write({ workspace: WORKSPACE, entityId: pcHead.entityId, parents: [pcHead.changeId], content: pcHead.content + '（电脑改）' });
        stats.edited++;
      }
      if (round % 5 === 0) {
        const doomed = active(phone).find(row => row.content.includes('写入'));
        if (doomed) { phone.remove(doomed.id, WORKSPACE); stats.deleted++; }
      }
      // Two passes: the first moves each phone's news to the PC, the second
      // carries the other phone's news back out.
      for (let pass = 0; pass < 2; pass++) for (const sync of syncs) await sync.run();
      const pcRows = pc.list(WORKSPACE);
      const expected = contents(pcRows);
      for (const [index, device] of phones.entries()) {
        const actual = contents(active(device));
        const missing = [...expected].filter(value => !actual.has(value));
        if (missing.length) {
          throw new Error('第 ' + round + ' 轮后手机 ' + (index + 1) + ' 缺少：' + missing.slice(0, 3).join(' / '));
        }
        const extra = [...actual].filter(value => !expected.has(value));
        if (extra.length) {
          throw new Error('第 ' + round + ' 轮后手机 ' + (index + 1) + ' 多出：' + extra.slice(0, 3).join(' / '));
        }
      }
      stats.merged = pcRows.length;
    }
    const finalPc = contents(pc.list(WORKSPACE));
    for (const [index, device] of phones.entries()) {
      if (contents(active(device)).size !== finalPc.size) throw new Error('手机 ' + (index + 1) + ' 最终数量不一致');
    }
    return stats;
  } finally {
    for (const phone of phones) phone.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { MemoryStore } = await import('../../android/plugin/dsh-plugin-android/lib/memory-store.js');
  const rounds = Number(process.argv[2] ?? 20);
  const started = Date.now();
  const stats = await soak({ rounds, MemoryStore });
  console.log(JSON.stringify({ timezone: process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    offsetMinutes: new Date().getTimezoneOffset(), ms: Date.now() - started, ...stats }, null, 2));
}
