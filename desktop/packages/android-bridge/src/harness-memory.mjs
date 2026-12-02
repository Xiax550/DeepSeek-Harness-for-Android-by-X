/** Client for the phone's DHA memory endpoint; caller supplies the adb-forwarded loopback URL. */
export class HarnessMemory {
  constructor({ baseUrl, token }) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.search || url.hash) throw new Error('Use an explicit loopback tunnel');
    if (typeof token !== 'string' || !token.trim()) throw new Error('Phone memory token required');
    this.url = new URL('/dha-memory', url);
    this.token = token;
  }
  async call(body, signal) {
    const response = await fetch(this.url, { method: 'POST', redirect: 'error',
      headers: { 'x-dsh-token': this.token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(30000)]) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error ?? ('Phone memory HTTP ' + response.status));
    return data;
  }
}
