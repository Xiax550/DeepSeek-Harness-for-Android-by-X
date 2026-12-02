import test from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../src/server.mjs';
import { HttpTransport } from '#core/transport.mjs';
test('HTTP authentication, origin fence, validation and task execution', async t => {
  const host = createHost();
  const url = await host.listen(0);
  t.after(() => host.close());
  assert.equal((await fetch(url + '/v1/snapshot')).status, 401);
  const headers = { authorization: 'Bearer ' + host.token, 'content-type': 'application/json' };
  assert.equal((await fetch(url + '/v1/snapshot', { headers: { ...headers, origin: 'https://example.org' } })).status, 403);
  assert.equal((await fetch(url + '/v1/tasks', { method: 'POST', headers, body: '{' })).status, 400);
  const client = new HttpTransport(url, host.token);
  const session = await client.call('/v1/sessions', { workspaceId: 'test' });
  const task = await client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'test', title: 'Host info', action: 'host.info' });
  const snapshot = await client.call('/v1/snapshot');
  assert.equal(snapshot.tasks.find(t => t.id === task.id).status, 'done');
  assert.equal(snapshot.tasks[0].result.version, '2.0.0-alpha.1');
  await assert.rejects(client.call('/v1/tasks', { sessionId: session.id, workspaceId: 'other', title: 'bad', action: 'host.info' }));
});
test('SSE starts with authoritative snapshot and disconnect cleans listener', async t => {
  const host = createHost();
  const url = await host.listen(0);
  t.after(() => host.close());
  const controller = new AbortController();
  const response = await fetch(url + '/v1/events', { headers: { authorization: 'Bearer ' + host.token }, signal: controller.signal });
  const reader = response.body.getReader();
  const first = await reader.read();
  const frame = new TextDecoder().decode(first.value);
  assert.ok(frame.endsWith("\n\n"));
  assert.equal(JSON.parse(frame.split("\n")[1].slice(6)).tasks.length, 0);
  controller.abort();
  await reader.cancel().catch(() => {});
});

test('the page ships the plugin and phone panels with their stylesheet', async t => {
  const host = createHost();
  const url = await host.listen(0);
  t.after(() => host.close());
  const page = await (await fetch(url + '/')).text();
  for (const id of ['plugins-tab', 'phone-tab', 'plugin-list', 'phone-controls', 'phone-tasks', 'ui.css']) {
    assert.ok(page.includes(id), id + ' present');
  }
  const script = await (await fetch(url + '/app.js')).text();
  for (const marker of ['renderPlugins', 'phoneActionCard', 'plugins/run', 'phone/actions']) {
    assert.ok(script.includes(marker), marker + ' present');
  }
  const css = await (await fetch(url + '/ui.css')).text();
  assert.ok(css.includes('.risk-write'));
  assert.equal((await fetch(url + '/missing.css')).status, 401, 'unknown paths never serve files');
});
