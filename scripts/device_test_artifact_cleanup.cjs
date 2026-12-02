(async () => {
  const fs = require('node:fs/promises');
  const assert = require('node:assert/strict');
  const base = '/root/.dsh/test-artifacts/run-device-' + Date.now();
  await fs.mkdir(base, { recursive: true });
  const { cleanTestArtifacts } = await import('/opt/dsh/dsh-plugin-android/lib/test-artifacts.js');
  const { MemoryStore } = await import('/opt/dsh/dsh-plugin-android/lib/memory-store.js');
  const db = new MemoryStore(base + '/fixture.db');
  try {
    db.configure({ forgetTestFiles: true, testRetentionDays: 3 });
    assert.equal(db.config().forgetTestFiles, true);
    assert.equal(db.config().testRetentionDays, 3);
  } finally { db.close(); }
  const root = base + '/fixtures'; await fs.mkdir(root);
  const old = new Date(Date.now() - 10 * 86400000);
  for (const name of ['run-old', 'run-active', 'run-fresh']) {
    const dir = root + '/' + name; await fs.mkdir(dir);
    for (const file of ['output.txt', '.complete']) {
      await fs.writeFile(dir + '/' + file, 'test');
      if (name !== 'run-fresh') await fs.utimes(dir + '/' + file, old, old);
    }
    if (name === 'run-active') await fs.writeFile(dir + '/.active', '');
  }
  assert.equal(await cleanTestArtifacts(root, 7), 1);
  await assert.rejects(fs.access(root + '/run-old'));
  await fs.access(root + '/run-active/output.txt');
  await fs.access(root + '/run-fresh/output.txt');
  // These remaining files were created above, within this unique test batch.
  for (const name of ['run-active', 'run-fresh']) {
    for (const file of await fs.readdir(root + '/' + name)) await fs.unlink(root + '/' + name + '/' + file);
    await fs.rmdir(root + '/' + name);
  }
  await fs.rmdir(root);
  await fs.writeFile(base + '/result.json', JSON.stringify({ passed: true, expiredDeleted: 1, activeProtected: true, freshProtected: true, configurationPersisted: true }));
  await fs.writeFile(base + '/.complete', '');
  console.log('DHA_TEST_CLEANUP_PASS expired=1 active=protected fresh=protected config=ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
