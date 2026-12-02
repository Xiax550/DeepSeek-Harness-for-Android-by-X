import { createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const PROOF_VERSION = 'dha-pair-v1';

function base64(buffer) {
  return Buffer.from(buffer).toString('base64');
}

function decode(value, expectedLength) {
  if (typeof value !== 'string' || !value) throw new Error('缺少配对材料');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== expectedLength) throw new Error('配对材料长度不正确');
  return bytes;
}

/** Raw uncompressed P-256 point: 0x04 || X(32) || Y(32). */
function rawPublic(keyObject) {
  const jwk = keyObject.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
}

function publicKeyFromRaw(raw) {
  const bytes = decode(raw, 65);
  if (bytes[0] !== 4) throw new Error('配对公钥格式不正确');
  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: bytes.subarray(1, 33).toString('base64url'),
      y: bytes.subarray(33, 65).toString('base64url')
    },
    format: 'jwk'
  });
}

function hmac(key, message) {
  return createHmac('sha256', key).update(message).digest();
}

export function deriveToken(shared, deviceId, pcId, noncePhone, noncePc) {
  const ikm = hmac(shared, PROOF_VERSION);
  return base64(hmac(ikm, [deviceId, pcId, noncePhone, noncePc].join('\0')));
}

export function fingerprint(publicKeyBase64) {
  return createHash('sha256').update(String(publicKeyBase64), 'utf8').digest('hex').slice(0, 16);
}

/**
 * PC side of the pairing handshake. It owns the PC identity key and the
 * per-phone session tokens; the transport (loopback HTTP through the adb
 * tunnel) stays in dha-pair.mjs, so this stays unit-testable.
 */
export class Pairing {
  #store;
  #now;
  #state;
  constructor({ store, now = Date.now } = {}) {
    if (!store) throw new Error('Pairing store required');
    this.#store = store;
    this.#now = now;
    this.#state = store.read();
  }

  #save() {
    this.#store.write(this.#state);
  }

  #identity() {
    if (!this.#state.privateKey) {
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      this.#state.privateKey = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
      this.#save();
    }
    const privateKey = createPrivateKey({ key: Buffer.from(this.#state.privateKey, 'base64'), format: 'der', type: 'pkcs8' });
    const publicKey = base64(rawPublic(createPublicKey(privateKey)));
    return { privateKey, publicKey, pcId: fingerprint(publicKey) };
  }

  identity() {
    const { publicKey, pcId } = this.#identity();
    return { pcId, publicKey };
  }

  /** Step 1: ask the phone for its device key, proving knowledge of the code. */
  async hello(phoneUrl, { code, name }, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
    if (!/^\d{6}$/.test(String(code ?? ''))) throw new Error('配对码必须是手机显示的 6 位数字');
    const phone = String(phoneUrl ?? '').replace(/\/+$/, '');
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(phone) && !/^https?:\/\//.test(phone)) throw new Error('手机地址不正确');
    const { publicKey, pcId } = this.#identity();
    const response = await this.#post(phone + '/pair/hello', { code: String(code), pcId, pcPub: publicKey, name: String(name ?? '').slice(0, 64) }, fetchImpl, timeoutMs);
    if (!response || response.ok !== true) throw new Error(response?.error || '手机拒绝配对');
    const { deviceId, phonePub, nonceP } = response;
    if (typeof deviceId !== 'string' || typeof phonePub !== 'string' || typeof nonceP !== 'string') throw new Error('手机返回的配对信息不完整');
    const shared = diffieHellman({ privateKey: this.#identity().privateKey, publicKey: publicKeyFromRaw(phonePub) });
    const nonceC = base64(randomBytes(16));
    const token = deriveToken(shared, deviceId, pcId, nonceP, nonceC);
    const proof = base64(hmac(Buffer.from(token, 'base64'), 'pc-confirm'));
    const confirmed = await this.#post(phone + '/pair/confirm', { pcId, nonceC, proof }, fetchImpl, timeoutMs);
    if (!confirmed || confirmed.ok !== true) throw new Error(confirmed?.error || '手机未确认配对');
    if (!this.#verify(confirmed.proofPhone, token, 'phone-confirm')) throw new Error('手机身份校验失败');
    this.#state.peers = this.#state.peers.filter(peer => peer.deviceId !== deviceId);
    this.#state.peers.push({ deviceId, phonePub, token, name: String(name ?? '').slice(0, 64), pairedAt: new Date(this.#now()).toISOString() });
    this.#save();
    return { deviceId, token, pcId };
  }

  #verify(proof, token, label) {
    const expected = hmac(Buffer.from(token, 'base64'), label);
    const actual = Buffer.from(String(proof ?? ''), 'base64');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  async #post(url, body, fetchImpl, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      let data;
      try { data = await response.json(); } catch { data = undefined; }
      if (!data || typeof data !== 'object') throw new Error('手机没有返回配对结果');
      return data;
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('连接手机超时');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  peers() {
    return [...this.#state.peers];
  }

  status() {
    const { pcId } = this.#identity();
    return { pcId, peers: this.peers().map(peer => ({ deviceId: peer.deviceId, name: peer.name, pairedAt: peer.pairedAt })) };
  }

  /** Old shared-secret pairing can be imported so existing setups keep working. */
  adoptLegacyToken(token) {
    if (typeof token !== 'string' || token.length < 16) throw new Error('旧版连接凭据不正确');
    this.#state.peers = this.#state.peers.filter(peer => peer.deviceId !== 'legacy');
    this.#state.peers.push({ deviceId: 'legacy', name: '旧版共享凭据', token, pairedAt: new Date(this.#now()).toISOString() });
    this.#save();
  }

  tokenFor(deviceId) {
    return this.#state.peers.find(peer => peer.deviceId === deviceId)?.token;
  }
}
