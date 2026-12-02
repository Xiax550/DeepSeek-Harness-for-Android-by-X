import { DatabaseSync } from 'node:sqlite';
import { Store } from '../packages/core/src/store.mjs';
import { Memory } from '../packages/core/src/memory.mjs';
import { convertLegacyMemory } from '../packages/core/src/legacy-memory.mjs';
import { fileURLToPath } from 'node:url';
if (!process.argv[2]) throw new Error('Pass the path of a legacy memory database copy');
const source = new DatabaseSync(process.argv[2], { readOnly: true });
const destination = new Store(fileURLToPath(new URL('../data/dha.sqlite', import.meta.url)));
try {
  const changes = convertLegacyMemory(source.prepare('SELECT * FROM memories').all());
  const memory = new Memory(destination, 'migration');
  for (let offset = 0; offset < changes.length; offset += 1000) memory.merge(changes.slice(offset, offset + 1000));
  console.log('Processed legacy records: ' + changes.length);
} finally { source.close(); destination.close(); }
