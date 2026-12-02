import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, utimes, access, rm, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { cleanTestArtifacts } from '../lib/test-artifacts.js';

test('cleanup only removes expired completed flat batches inside its root', async t => {
  const base = resolve('build/test-artifacts'); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'run-cleanup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const old = new Date(Date.now() - 10 * 86400000);
  async function batch(name, complete = true, fresh = false) {
    const dir = join(root, name); await mkdir(dir);
    for (const name of ['output.txt', ...(complete ? ['.complete'] : [])]) {
      const file = join(dir, name); await writeFile(file, 'fixture');
      if (!fresh) await utimes(file, old, old);
    }
    return dir;
  }
  const expired = await batch('run-expired');
  const active = await batch('run-active'); await writeFile(join(active, '.active'), '');
  const incomplete = await batch('run-incomplete', false);
  const fresh = await batch('run-fresh', true, true);
  const user = await batch('user-documents');
  const nested = await batch('run-nested'); await mkdir(join(nested, 'keep'));
  await assert.rejects(cleanTestArtifacts(root, 0));
  assert.equal(await cleanTestArtifacts(root, 7, Date.now(), () => false), 0);
  assert.equal(await cleanTestArtifacts(root, 7), 1);
  await assert.rejects(access(expired));
  for (const dir of [active, incomplete, fresh, user, nested]) await access(join(dir, 'output.txt'));
  assert.equal(await cleanTestArtifacts(root, 7), 0);
  const link = join(root, 'run-link');
  await symlink(user, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await cleanTestArtifacts(link, 1), 0);
  await cleanTestArtifacts(root, 1); await access(join(user, 'output.txt'));
});
