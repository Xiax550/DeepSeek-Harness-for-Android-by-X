import { lstat, readdir, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';

// Only completed batches in the dedicated app-owned directory are disposable.
export async function cleanTestArtifacts(root, days, now = Date.now(), allowed = () => true) {
  let deleted = 0;
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Invalid retention');
  const base = await lstat(root).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!base || !base.isDirectory() || base.isSymbolicLink()) return deleted;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!allowed()) break;
    if (!entry.isDirectory() || entry.isSymbolicLink() || !/^run-[a-zA-Z0-9_-]+$/.test(entry.name)) continue;
    const directory = join(root, entry.name);
    const marker = await lstat(join(directory, '.complete')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!marker?.isFile() || marker.isSymbolicLink() || now - marker.mtimeMs < days * 86400000) continue;
    const files = await readdir(directory, { withFileTypes: true });
    // Flat batches only: never follow links or recurse into unknown directories.
    if (files.some(file => !file.isFile() || file.name === '.active')) continue;
    const stats = await Promise.all(files.map(file => lstat(join(directory, file.name))));
    if (stats.some(stat => !stat.isFile() || stat.isSymbolicLink() || now - stat.mtimeMs < days * 86400000)) continue;
    for (const file of files.filter(file => file.name !== '.complete')) {
      if (!allowed()) return deleted;
      await unlink(join(directory, file.name));
      deleted++;
    }
    if (!allowed()) return deleted;
    await unlink(join(directory, '.complete'));
    await rmdir(directory);
  }
  return deleted;
}
