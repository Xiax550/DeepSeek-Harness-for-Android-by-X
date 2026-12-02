export class ModelClient {
  constructor({ baseUrl, model, apiKey }) {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('模型地址必须使用 HTTPS 或本机 HTTP');
    if (typeof model !== 'string' || !model.trim()) throw new Error('请配置模型名称');
    this.url = new URL(url.href.replace(/\/$/, '') + '/chat/completions');
    this.model = model; this.apiKey = apiKey;
  }
  async chat(messages, signal) {
    const response = await fetch(this.url, { method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: 'Bearer ' + this.apiKey } : {}) },
      body: JSON.stringify({ model: this.model, messages, stream: false }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300);
      throw new Error('模型请求失败，HTTP ' + response.status + (detail ? '：' + detail : ''));
    }
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('模型没有返回有效文字');
    return { content };
  }
}
