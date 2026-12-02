import { Store } from '../packages/core/src/store.mjs';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
const source = fileURLToPath(new URL('../data/dha.sqlite', import.meta.url));
if (!existsSync(source)) throw new Error('No database exists yet');
const destination = fileURLToPath(new URL('../backups/dha-' + Date.now() + '.sqlite', import.meta.url));
const store = new Store(source);
try { await store.backup(destination); console.log(destination); } finally { store.close(); }
