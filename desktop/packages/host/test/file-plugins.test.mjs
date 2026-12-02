import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginRegistry } from '#core/plugins.mjs';
import { HttpTransport } from '#core/transport.mjs';
import { createHost } from '../src/server.mjs';
import { loadFilePlugins } from '../src/file-plugins.mjs';

function fixture(t, plugins) {
  const root = mkdtempSync(join(tmpdir(), 'dha-plugins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, { manifest, source }] of Object.entries(plugins)) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest));
    writeFileSync(join(dir, 'index.mjs'), source);
  }
  return root;
}

function registryFor(loaded) {
  const registry = new PluginRegistry();
  for (const plugin of loaded) registry.register(plugin.manifest, plugin.implementation);
  return registry;
}

const echoManifest = { id: 'echo', name: '回显', api: 1, actions: [{ id: 'echo.run', risk: 'read' }] };

test('plugins stay off unless explicitly enabled', async (t) => {
  const root = fixture(t, {});
  assert.deepEqual(loadFilePlugins({ root, enabled: false }), []);
  assert.deepEqual(loadFilePlugins({ root: join(root, 'missing'), enabled: true }), []);
});

test('a plugin runs in its own process and returns structured data', async (t) => {
  const root = fixture(t, {
    echo: { manifest: echoManifest, source: 'export function run(action, input) { return { action, text: input.text, pid: process.pid, cwd: process.cwd() }; }' }
  });
  const loaded = loadFilePlugins({ root, enabled: true });
  assert.equal(loaded.length, 1);
  const registry = registryFor(loaded);
  const result = await registry.run('echo', 'echo.run', { text: '你好' });
  assert.equal(result.action, 'echo.run');
  assert.equal(result.text, '你好');
  assert.notEqual(result.pid, process.pid);
  assert.equal(result.cwd, join(root, 'echo'));
  assert.ok(JSON.stringify(await registry.run('echo', 'echo.run', { text: 'again' })).includes('again'));
});

test('a plugin does not inherit host secrets from the environment', async (t) => {
  process.env.DHA_TEST_SECRET = 'host-only';
  try {
    const root = fixture(t, {
      env: { manifest: { ...echoManifest, id: 'env', actions: [{ id: 'env.read', risk: 'read' }] }, source: 'export function run() { return { secret: process.env.DHA_TEST_SECRET ?? null, id: process.env.DHA_PLUGIN_ID ?? null }; }' }
    });
    const registry = registryFor(loadFilePlugins({ root, enabled: true }));
    const result = await registry.run('env', 'env.read');
    assert.equal(result.secret, null);
    assert.equal(result.id, 'env');
  } finally {
    delete process.env.DHA_TEST_SECRET;
  }
});

test('invalid manifests are skipped instead of crashing the host', (t) => {
  const warnings = [];
  const root = fixture(t, {
    write: { manifest: { ...echoManifest, id: 'write', actions: [{ id: 'write.run', risk: 'write' }] }, source: 'export function run() {}' },
    escape: { manifest: { ...echoManifest, id: 'escape', entry: '../evil.mjs' }, source: 'export function run() {}' },
    api: { manifest: { ...echoManifest, id: 'api', api: 2 }, source: 'export function run() {}' },
    good: { manifest: echoManifest, source: 'export function run() { return { ok: true }; }' }
  });
  const loaded = loadFilePlugins({ root, enabled: true, warn: (message) => warnings.push(message) });
  assert.deepEqual(loaded.map(plugin => plugin.manifest.id), ['echo']);
  assert.equal(warnings.length, 3);
  assert.equal(registryFor(loaded).list().length, 1);
});

test('a plugin failure, timeout or oversized result rejects the call', async (t) => {
  const root = fixture(t, {
    boom: { manifest: { ...echoManifest, id: 'boom', actions: [{ id: 'boom.run', risk: 'read' }] }, source: 'export function run() { throw new Error("插件抛错"); }' },
    slow: { manifest: { ...echoManifest, id: 'slow', actions: [{ id: 'slow.run', risk: 'read' }] }, source: 'export async function run() { await new Promise(resolve => setTimeout(resolve, 5000)); return { late: true }; }' },
    huge: { manifest: { ...echoManifest, id: 'huge', actions: [{ id: 'huge.run', risk: 'read' }] }, source: 'export function run() { return { text: "x".repeat(70000) }; }' }
  });
  const loaded = loadFilePlugins({ root, enabled: true, timeoutMs: 300 });
  const registry = registryFor(loaded);
  await assert.rejects(registry.run('boom', 'boom.run'), /插件抛错/);
  await assert.rejects(registry.run('slow', 'slow.run'), /超时/);
  await assert.rejects(registry.run('huge', 'huge.run'), /过大/);
});

test('a cancelled plugin call kills the child process', async (t) => {
  const root = fixture(t, {
    slow: { manifest: { ...echoManifest, id: 'slow2', actions: [{ id: 'slow.run', risk: 'read' }] }, source: 'export async function run() { await new Promise(resolve => setTimeout(resolve, 5000)); return { late: true }; }' }
  });
  const loaded = loadFilePlugins({ root, enabled: true, timeoutMs: 10000 });
  const registry = registryFor(loaded);
  const controller = new AbortController();
  const pending = registry.run('slow2', 'slow.run', {}, controller.signal);
  controller.abort();
  await assert.rejects(pending, /取消/);
});

test('the host exposes file plugins over the authenticated API', async (t) => {
  const root = fixture(t, {
    echo: { manifest: echoManifest, source: 'export function run(action, input) { return { action, text: input.text }; }' }
  });
  const host = createHost({ filePlugins: loadFilePlugins({ root, enabled: true }) });
  t.after(() => host.close());
  const url = await host.listen(0);
  const client = new HttpTransport(url, host.token);
  const list = await client.call('/v1/plugins');
  assert.ok(list.some(plugin => plugin.id === 'echo'));
  const result = await client.call('/v1/plugins/run', { pluginId: 'echo', actionId: 'echo.run', input: { text: '经 HTTP' } });
  assert.equal(result.text, '经 HTTP');
});
