import { Store } from '../packages/core/src/store.mjs';
import { Memory } from '../packages/core/src/memory.mjs';
import { MemorySync } from '../packages/core/src/sync.mjs';
import { HttpTransport } from '../packages/core/src/transport.mjs';
import { fileURLToPath } from 'node:url';
const store = new Store(fileURLToPath(new URL('../data/dha.sqlite', import.meta.url)));
try {
  const engine = store.get('engine');
  if (!engine) throw new Error('Start the local host once before syncing');
  if (!process.env.DHA_PEER_URL || !process.env.DHA_PEER_TOKEN || !process.env.DHA_PEER_ID) throw new Error('DHA_PEER_URL, DHA_PEER_TOKEN and DHA_PEER_ID are required');
  const sync = new MemorySync({ memory: new Memory(store, engine.hostId), store, peerId: process.env.DHA_PEER_ID, transport: new HttpTransport(process.env.DHA_PEER_URL, process.env.DHA_PEER_TOKEN) });
  console.log(await sync.run(AbortSignal.timeout(120000)));
} finally { store.close(); }
