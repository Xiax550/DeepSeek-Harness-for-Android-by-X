export class HttpTransport {
  constructor(baseUrl, token) {
    this.url = new URL(baseUrl);
    if (this.url.protocol !== 'http:' || this.url.hostname !== '127.0.0.1' || this.url.username || this.url.password || this.url.pathname !== '/' || this.url.search || this.url.hash) throw new Error('Loopback host required');
    this.token = token;
  }
  async call(path, body, signal) {
    if (!['/v1/snapshot', '/v1/sessions', '/v1/tasks', '/v1/cancel', '/v1/approve', '/v1/memory/export', '/v1/memory/import', '/v1/memory/list', '/v1/memory/write', '/v1/phone/sync', '/v1/phone/actions', '/v1/plugins', '/v1/plugins/run'].includes(path)) throw new Error('Unknown endpoint');
    const response = await fetch(new URL(path, this.url), { method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + this.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error',
      signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(15000)]) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? ('HTTP ' + response.status));
    return data;
  }
}
