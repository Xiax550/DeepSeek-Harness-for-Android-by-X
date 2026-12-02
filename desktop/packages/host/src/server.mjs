import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname, platform } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Engine } from '#core/engine.mjs';
import { Memory } from '#core/memory.mjs';
import { PluginRegistry } from '#core/plugins.mjs';
import { PhoneMemorySync } from '#core/phone-sync.mjs';
import { REMOTE_ACTIONS } from '#android/bridge.mjs';
import { readFile } from 'node:fs/promises';

export function createHost({ token = randomBytes(32).toString('hex'), demo = false, phone, phoneMemory, phoneId, store, model, syncIntervalMs = 0, filePlugins = [] } = {}) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('Host token too short');
  const engine = new Engine(async (task, signal) => {
    if (task.action === 'model.chat') {
      if (!model) throw new Error('尚未配置模型服务');
      const history = engine.snapshot().tasks.filter(t => t.sessionId === task.sessionId && t.action === 'model.chat' && t.status === 'done').slice(-12);
      const messages = history.flatMap(t => [{ role: 'user', content: t.prompt }, { role: 'assistant', content: t.result.content }]);
      return model.chat([...messages, { role: 'user', content: task.prompt }], signal);
    }
    if (task.action === 'host.info') return { name: hostname(), platform: platform(), version: '2.0.0-alpha.1' };
    if (task.action.startsWith('phone.')) {
      if (!phone) throw new Error('Phone bridge is not configured');
      // A cancelled task must also close the confirmation dialog it left on the
      // phone, so withdrawing is tied to the abort rather than to the reply.
      const withdraw = () => { phone.withdraw().catch(() => {}); };
      signal?.addEventListener('abort', withdraw);
      try {
        return task.action === 'phone.status'
          ? await phone.status(signal)
          : await phone.action(task.action, task.params ?? {}, signal);
      } finally {
        signal?.removeEventListener('abort', withdraw);
      }
    }
    if (!demo) throw new Error('Demo executor disabled');
    await delay(250, undefined, { signal });
    return { demo: true };
  }, { store });
  const memory = new Memory(store, engine.hostId);
  const phoneSync = phoneMemory ? new PhoneMemorySync({ phone: phoneMemory, memory, store, phoneId: phoneId || phoneMemory.url.host, deviceId: engine.hostId }) : undefined;
  const syncTimer = phoneSync && syncIntervalMs > 0 ? setInterval(() => { phoneSync.run().catch(() => {}); }, Math.max(60000, syncIntervalMs)) : undefined;
  syncTimer?.unref?.();
  const plugins = new PluginRegistry();
  plugins.register({ id: 'system-info', name: '主机信息', api: 1, actions: [{ id: 'info', risk: 'read' }] }, { info: async () => ({ name: hostname(), platform: platform(), version: '2.0.0-alpha.1' }) });
  for (const plugin of filePlugins) {
    try {
      plugins.register(plugin?.manifest, plugin?.implementation ?? {});
    } catch (error) {
      console.warn('[plugins] 跳过 ' + (plugin?.manifest?.id ?? '未知插件') + '：' + (error?.message ?? error));
    }
  }
  const streams = new Set();
  const expected = Buffer.from('Bearer ' + token);
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && ['/', '/app.js', '/style.css', '/ui.css'].includes(req.url)) {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1);
      try {
        const bytes = await readFile(new URL('../web/' + file, import.meta.url));
        res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'", 'cache-control': 'no-store' });
        res.end(bytes);
      } catch { res.writeHead(404); res.end(); }
      return;
    }
    const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return json(401, { error: 'Unauthorized' });
    const origin = 'http://127.0.0.1:' + server.address().port;
    if (req.headers.host !== '127.0.0.1:' + server.address().port || (req.headers.origin && req.headers.origin !== origin)) return json(403, { error: 'Origin rejected' });
    if (req.method === 'GET' && req.url === '/v1/snapshot') return json(200, engine.snapshot());
    if (req.method === 'GET' && req.url === '/v1/plugins') return json(200, plugins.list());
    if (req.method === 'GET' && req.url === '/v1/phone/actions') return json(200, REMOTE_ACTIONS);
    if (req.method === 'GET' && req.url === '/v1/events') {
      if (streams.size >= 16) return json(429, { error: 'Too many subscribers' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      streams.add(res);
      res.write('event: snapshot\ndata: ' + JSON.stringify(engine.snapshot()) + '\n\n');
      const onEvent = event => { if (!res.write('id: ' + event.gen + ':' + event.seq + '\nevent: update\ndata: ' + JSON.stringify(event) + '\n\n')) res.destroy(); };
      const timer = setInterval(() => res.write(': heartbeat\n\n'), 15000);
      engine.on('event', onEvent);
      res.on('close', () => { clearInterval(timer); streams.delete(res); engine.off('event', onEvent); });
      return;
    }
    if (req.method !== 'POST') return json(404, { error: 'Not found' });
    if (!String(req.headers['content-type']).startsWith('application/json')) return json(415, { error: 'JSON required' });
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 262144) { json(413, { error: 'Request too large' }); return; }
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Object required');
      switch (req.url) {
        case '/v1/plugins/run': return json(200, await plugins.run(body.pluginId, body.actionId, body.input ?? {}));
        case '/v1/memory/list': return json(200, memory.list(body.workspace));
        case '/v1/phone/sync': {
          if (!phoneSync) throw new Error('尚未配置手机记忆连接');
          return json(200, await phoneSync.run());
        }
        case '/v1/memory/write': return json(200, memory.write(body));
        case '/v1/memory/export': return json(200, memory.export(body.cursor));
        case '/v1/memory/import': return json(200, memory.merge(body.changes));
        case '/v1/sessions': return json(201, engine.createSession(body));
        case '/v1/tasks': return json(201, engine.submit(body));
        case '/v1/cancel': {
          const before = engine.snapshot().tasks.find(t => t.id === body.id);
          const result = engine.cancel(body.id);
          // Waiting-for-approval tasks have no controller yet, so cancel politely.
          if (before?.action?.startsWith('phone.') && phone) phone.withdraw().catch(() => {});
          return json(200, result);
        }
        case '/v1/approve': {
          const before = engine.snapshot().tasks.find(t => t.id === body.id);
          const result = engine.decide(body.id, body.approvalId, body.allow);
          if (body.allow === false && before?.action?.startsWith('phone.') && phone) phone.withdraw().catch(() => {});
          return json(200, result);
        }
        default: return json(404, { error: 'Not found' });
      }
    } catch (error) { if (!res.headersSent) json(400, { error: error.message }); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { engine, server, token, async listen(port = 7717) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    return 'http://127.0.0.1:' + server.address().port;
  }, async close() {
    if (syncTimer) clearInterval(syncTimer);
    engine.close();
    for (const stream of streams) stream.end();
    await new Promise(resolve => server.close(resolve));
  }};
}
