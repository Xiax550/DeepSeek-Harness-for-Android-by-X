/**
 * Drives a real phone through an adb-forwarded loopback port. Each mode prints one
 * JSON line so the orchestrating shell can assert on it.
 *
 *   DHA_BRIDGE_URL=http://127.0.0.1:18777 DHA_REMOTE_TOKEN=... node pc-bridge-check.mjs status
 */
import { AndroidBridge } from '#android/bridge.mjs';
import { HarnessMemory } from '#android/harness-memory.mjs';
import { Memory } from '#core/memory.mjs';
import { PhoneMemorySync } from '#core/phone-sync.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.DHA_BRIDGE_URL;
const memoryBase = process.env.DHA_MEMORY_URL ?? base;
const remote = process.env.DHA_REMOTE_TOKEN;
const local = process.env.DHA_LOCAL_TOKEN;
const mode = process.argv[2] ?? 'status';
const out = value => console.log(JSON.stringify(value));

if (!base) { out({ ok: false, error: 'DHA_BRIDGE_URL required' }); process.exit(2); }

if (mode === 'status' || mode === 'swipe' || mode === 'withdraw') {
  if (!remote) { out({ ok: false, error: 'DHA_REMOTE_TOKEN required' }); process.exit(2); }
  const bridge = new AndroidBridge({ baseUrl: base, token: remote, peerId: 'PC-Desktop' });
  if (mode === 'status') {
    const result = await bridge.status();
    out({ ok: true, mode, screen: result.screen, virtual: result.virtualDisplayActive, service: result.service });
  } else if (mode === 'swipe') {
    const result = await bridge.action('phone.swipe', { x1: 1070, y1: 600, x2: 1070, y2: 650, ms: 100 });
    out({ ok: true, mode, risk: result.risk, message: result.message });
  } else {
    const pending = bridge.action('phone.type', { text: '这条不该出现在手机上' }).then(
      value => ({ resolved: true, value }),
      error => ({ resolved: false, error: error.message }));
    await new Promise(resolve => setTimeout(resolve, 3000));
    const withdrawn = await bridge.withdraw();
    const outcome = await pending;
    out({ ok: true, mode, withdrawn: withdrawn.ok, refused: outcome.resolved === false, error: outcome.error ?? null });
  }
} else if (mode === 'memory') {
  if (!local) { out({ ok: false, error: 'DHA_LOCAL_TOKEN required' }); process.exit(2); }
  const dir = mkdtempSync(join(tmpdir(), 'dha-pc-bridge-'));
  const phone = new HarnessMemory({ baseUrl: memoryBase, token: local });
  const memory = new Memory(undefined, 'pc-desktop');
  try {
    const content = '电脑经 adb 隧道写入 ' + Date.now();
    const reply = '手机经 adb 隧道写入 ' + Date.now();
    const sync = new PhoneMemorySync({ phone, memory, phoneId: 'adb-phone', deviceId: 'pc-desktop' });
    memory.write({ workspace: '/root/pc-bridge', content });
    const first = await sync.run();
    // The phone lists its own rows on every call, so this is a real read-back.
    const listed = await phone.call({ action: 'list', workspace: '/root/pc-bridge' });
    const landed = (listed.memories ?? []).some(row => row.content === content);
    // The other direction: a record the phone creates locally must reach the PC.
    const saved = await phone.call({ action: 'save', memory: { workspace: '/root/pc-bridge', content: reply, level: 'fact' } });
    await sync.run();
    const onPc = memory.list('/root/pc-bridge').some(change => change.content === reply);
    // The device itself must be running the back-propagating plugin: edit a
    // PC-origin row and look for a change addressed at the PC.
    const probeEntity = 'probe-' + Date.now();
    await phone.call({ action: 'sync-import', origin: 'pc-desktop', changes: [
      { entity_id: probeEntity, operation: 'upsert', record: { workspace: '/root/pc-bridge', content: '电脑来源探针', level: 'fact', updated_at: Date.now() } }
    ] });
    const mirrorRow = (await phone.call({ action: 'list', workspace: '/root/pc-bridge' }))
      .memories.find(row => row.content === '电脑来源探针');
    if (mirrorRow) await phone.call({ action: 'save', id: mirrorRow.id, memory: { content: '手机改了电脑来源探针' } });
    let backflow = null;
    for (let cursor = 0;;) {
      const page = await phone.call({ action: 'sync-export', cursor, limit: 500 });
      backflow = (page.result?.changes ?? []).find(change => change.sync_target === 'pc-desktop' && change.entity_id === probeEntity);
      cursor = page.result?.cursor ?? cursor;
      if (backflow || !page.result?.more) break;
    }
    // Leave nothing behind: the two probe rows are deleted on the phone.
    const probeRows = (await phone.call({ action: 'list', workspace: '/root/pc-bridge', status: 'all' })).memories ?? [];
    // The probe workspace exists only for this check, so every row in it goes.
    for (const row of probeRows) await phone.call({ action: 'delete', id: row.id });
    const remaining = (await phone.call({ action: 'list', workspace: '/root/pc-bridge', status: 'all' })).memories ?? [];
    const cleaned = remaining.length === 0;
    const backflowOk = Boolean(backflow) && backflow.operation === 'upsert';
    out({ ok: landed && onPc && cleaned && backflowOk, mode, landed, onPc, backflow: backflowOk,
      cleaned, pull: first.pull, push: first.push,
      saved: saved.result?.id ? 'id' : 'ok', pcRows: memory.list('/root/pc-bridge').length });
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else {
  out({ ok: false, error: 'unknown mode' });
  process.exit(2);
}
