import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ModelClient } from '../src/model.mjs';
test('model adapter handles content and cancellation on HTTP transport', async t => {
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks));
    assert.equal(body.model, 'test');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '中文结果' } }] }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const client = new ModelClient({ baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', model: 'test' });
  assert.equal((await client.chat([{ role: 'user', content: '你好' }], new AbortController().signal)).content, '中文结果');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(client.chat([], controller.signal));
});
test('model endpoint refuses insecure remote HTTP and embedded credentials', () => {
  assert.throws(() => new ModelClient({ baseUrl: 'http://example.org/v1', model: 'x' }));
  assert.throws(() => new ModelClient({ baseUrl: 'https://secret@example.org/v1', model: 'x' }));
});
