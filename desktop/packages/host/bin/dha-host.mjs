import { createHost } from '../src/server.mjs';
import { loadFilePlugins } from '../src/file-plugins.mjs';
import { Pairing } from '../src/pairing.mjs';
import { PairingStore } from '../src/pairing-store.mjs';
import { AndroidBridge } from '#android/bridge.mjs';
import { Store } from '#core/store.mjs';
import { ModelClient } from '../src/model.mjs';
import { describeModel, loadModelConfig } from '../src/config.mjs';
import { fileURLToPath } from 'node:url';
import { HarnessMemory } from '#android/harness-memory.mjs';
const store = new Store(fileURLToPath(new URL('../../../data/dha.sqlite', import.meta.url)));
const modelConfig = loadModelConfig();
const model = modelConfig ? new ModelClient(modelConfig) : undefined;
const pairing = new Pairing({ store: new PairingStore(process.env.DHA_PAIRING_FILE || fileURLToPath(new URL('../../../data/pairing.json', import.meta.url))) });
// DHA_PHONE_TOKEN wins; otherwise reuse the most recently paired phone credential.
const phoneToken = process.env.DHA_PHONE_TOKEN || pairing.peers().at(-1)?.token;
if (process.env.DHA_PHONE_URL && !phoneToken) throw new Error('已配置手机地址但还没有配对凭据：请先运行 dha-pair.mjs --code <手机配对码>');
const phone = process.env.DHA_PHONE_URL ? new AndroidBridge({ baseUrl: process.env.DHA_PHONE_URL, token: phoneToken }) : undefined;
const phoneMemory = process.env.DHA_PHONE_MEMORY_URL ? new HarnessMemory({ baseUrl: process.env.DHA_PHONE_MEMORY_URL, token: process.env.DHA_PHONE_MEMORY_TOKEN }) : undefined;
const syncIntervalMs = Number(process.env.DHA_SYNC_MINUTES ?? 10) * 60000;
// Third-party plugins are opt-in: a plugin can read anything the host user can,
// so enabling it is a deliberate choice (DHA_ENABLE_PLUGINS=1).
const filePlugins = loadFilePlugins({
  root: process.env.DHA_PLUGINS_DIR || fileURLToPath(new URL('../../../plugins', import.meta.url)),
  enabled: (process.env.DHA_ENABLE_PLUGINS ?? '0') === '1',
  timeoutMs: Math.min(Math.max(Number(process.env.DHA_PLUGIN_TIMEOUT_MS ?? 10000) || 10000, 1000), 60000)
});
const host = createHost({ demo: process.argv.includes('--demo'), phone, phoneMemory, phoneId: process.env.DHA_PHONE_ID, store, model, syncIntervalMs: phoneMemory ? syncIntervalMs : 0, filePlugins });
const url = await host.listen(Number(process.env.DHA_PORT ?? 7717));
const pluginNote = filePlugins.length ? '\n外部插件: ' + filePlugins.map(p => p.manifest.id).join(', ') : '';
const modelNote = '\n' + describeModel(modelConfig);
const pairNote = pairing.peers().length ? '\n已配对手机: ' + pairing.peers().map(p => p.name + ' (' + p.deviceId + ')').join(', ') : '\n尚未配对手机（运行 dha-pair.mjs --code <配对码>）';
console.log('DHA 2.0 alpha API: ' + url + '\nBearer token: ' + host.token + modelNote + pluginNote + pairNote + '\nWeb console and SQLite persistence enabled.');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => host.close().then(() => store.close()).catch(console.error));
