#!/usr/bin/env node
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Pairing } from '../src/pairing.mjs';
import { PairingStore } from '../src/pairing-store.mjs';

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf('--' + name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const store = new PairingStore(option('store', fileURLToPath(new URL('../../../data/pairing.json', import.meta.url))));
const pairing = new Pairing({ store });

if (args.includes('--status')) {
  const status = pairing.status();
  console.log('本机电脑标识：' + status.pcId);
  if (!status.peers.length) console.log('还没有配对手机。');
  for (const peer of status.peers) console.log('- ' + peer.deviceId + '  ' + peer.name + '  ' + peer.pairedAt);
  process.exit(0);
}

if (args.includes('--adopt-legacy')) {
  const token = option('adopt-legacy', '');
  try {
    pairing.adoptLegacyToken(token);
    console.log('已保存旧版共享凭据；它仍可被手机接受，但建议尽快在手机上改用配对码重新配对。');
  } catch (error) {
    console.error('导入失败：' + error.message);
    process.exit(1);
  }
  process.exit(0);
}

const code = option('code', '');
if (!code) {
  console.error('用法：node packages/host/bin/dha-pair.mjs --code <手机显示的 6 位配对码> [--phone http://127.0.0.1:18777] [--name 电脑名]');
  console.error('      node packages/host/bin/dha-pair.mjs --status');
  process.exit(2);
}

const phone = option('phone', process.env.DHA_PHONE_URL || 'http://127.0.0.1:18777');
const name = option('name', hostname());

try {
  const result = await pairing.hello(phone, { code, name });
  if (args.includes('--json')) {
    // Machine-readable form for scripts and the signed device test.
    console.log(JSON.stringify({ ok: true, pcId: pairing.identity().pcId, deviceId: result.deviceId, phoneUrl: phone, token: result.token }));
  } else {
    console.log('配对成功：' + name + ' 已连接到手机 ' + result.deviceId + '。');
    console.log('\n启动主机时使用（不设 DHA_PHONE_TOKEN 时会自动采用最近配对的凭据）：');
    console.log('  DHA_PHONE_URL=' + phone);
    console.log('  DHA_PHONE_TOKEN=' + result.token);
    console.log('\n手机上可在「电脑连接 / 查看已配对电脑」里单独撤销这台电脑。');
  }
} catch (error) {
  console.error('配对失败：' + (error?.message ?? error));
  process.exit(1);
}
