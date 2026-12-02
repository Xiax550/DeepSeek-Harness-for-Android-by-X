/**
 * Remote phone actions and the risk each one carries.
 *
 * read   — returns information; one confirmation on the phone.
 * write  — changes what is on screen; confirmation on the PC and again on the phone.
 * danger — leaves the current app or starts something else; both confirmations, and
 *          the phone dialog says so in red terms.
 */
export const REMOTE_ACTIONS = Object.freeze({
  'phone.status': { risk: 'read', label: '读取手机状态' },
  'phone.tree': { risk: 'read', label: '读取当前界面' },
  'phone.screenshot': { risk: 'read', label: '截取屏幕' },
  'phone.tap': { risk: 'write', label: '点击坐标' },
  'phone.swipe': { risk: 'write', label: '滑动屏幕' },
  'phone.key': { risk: 'write', label: '按下按键' },
  'phone.type': { risk: 'write', label: '输入文字' },
  'phone.click': { risk: 'write', label: '点击文字' },
  'phone.launch': { risk: 'danger', label: '打开应用' }
});

const LIMITS = { text: 4000, label: 200, name: 64, app: 200 };
const finite = value => typeof value === 'number' && Number.isFinite(value);
const shortText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

/** Reject nonsense before it reaches the phone dialog. Returns normalized params. */
export function normalizeParams(action, params = {}) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('Params must be an object');
  switch (action) {
    case 'phone.status':
      return {};
    case 'phone.tree':
      return { text: params.text === true };
    case 'phone.screenshot':
      return { excludeBall: params.excludeBall === true };
    case 'phone.tap': {
      if (!finite(params.x) || !finite(params.y) || params.x < 0 || params.y < 0) throw new Error('Tap needs x and y');
      return { x: Math.round(params.x), y: Math.round(params.y) };
    }
    case 'phone.swipe': {
      for (const key of ['x1', 'y1', 'x2', 'y2']) {
        if (!finite(params[key]) || params[key] < 0) throw new Error('Swipe needs four coordinates');
      }
      const ms = params.ms === undefined ? 300 : params.ms;
      if (!Number.isSafeInteger(ms) || ms < 50 || ms > 5000) throw new Error('Swipe duration must be 50-5000 ms');
      return { x1: Math.round(params.x1), y1: Math.round(params.y1), x2: Math.round(params.x2), y2: Math.round(params.y2), ms };
    }
    case 'phone.key':
      if (!shortText(params.name, LIMITS.name)) throw new Error('Key name required');
      return { name: params.name.trim() };
    case 'phone.type':
      if (!shortText(params.text, LIMITS.text)) throw new Error('Text required');
      return { text: params.text };
    case 'phone.click':
      if (!shortText(params.label, LIMITS.label)) throw new Error('Label required');
      return { label: params.label.trim() };
    case 'phone.launch':
      if (!shortText(params.what, LIMITS.app)) throw new Error('App name required');
      return { what: params.what.trim() };
    default:
      throw new Error('Unknown phone action');
  }
}

export class AndroidBridge {
  constructor({ baseUrl, token, peerId = 'DHA Windows' }) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use an explicit loopback tunnel');
    if (typeof token !== 'string' || !token.trim()) throw new Error('Phone token required');
    if (typeof peerId !== 'string' || !peerId.trim() || peerId.length > 128) throw new Error('Peer id required');
    this.baseUrl = url;
    this.token = token;
    this.peerId = peerId;
  }
  #call(path, body, signal, timeout = 65000) {
    return fetch(new URL(path, this.baseUrl), {
      method: 'POST', redirect: 'error',
      headers: { 'x-dha-remote-token': this.token, 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeout)])
    });
  }
  async #json(path, body, signal, timeout) {
    const response = await this.#call(path, body, signal, timeout);
    if (!response.ok) throw new Error('Phone bridge HTTP ' + response.status);
    const result = await response.json();
    if (result.ok === false || result.error) throw new Error(result.error ?? 'Phone bridge rejected request');
    return result;
  }
  async status(signal) {
    return this.#json('/remote/status', { peerId: this.peerId }, signal);
  }
  async action(name, params, signal) {
    const spec = REMOTE_ACTIONS[name];
    if (!spec) throw new Error('Unknown phone action');
    const normalized = normalizeParams(name, params);
    const result = await this.#json('/remote/action', { peerId: this.peerId, action: name, params: normalized }, signal,
      name === 'phone.screenshot' ? 90000 : 65000);
    return { ...result, risk: spec.risk };
  }
  /** Ask the phone to close a dialog whose task was cancelled or revoked. */
  async withdraw(signal) {
    return this.#json('/remote/withdraw', { peerId: this.peerId }, signal, 15000);
  }
  async audit(signal) {
    return this.#json('/remote/audit', { peerId: this.peerId }, signal, 15000);
  }
}
