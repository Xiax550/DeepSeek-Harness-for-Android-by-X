import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Small JSON store for the PC identity key and paired phones (owner-readable). */
export class PairingStore {
  constructor(file) {
    if (!file) throw new Error('Pairing store path required');
    this.file = file;
  }

  read() {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return { peers: [] };
      return { peers: [], ...parsed };
    } catch {
      return { peers: [] };
    }
  }

  write(state) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = this.file + '.' + process.pid + '.tmp';
    writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* Windows has no POSIX mode */ }
  }
}
