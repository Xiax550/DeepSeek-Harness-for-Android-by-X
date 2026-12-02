import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pairing, deriveToken, fingerprint } from '../src/pairing.mjs';
import { PairingStore } from '../src/pairing-store.mjs';

function base64(value) {
  return Buffer.from(value).toString('base64');
}

function store(t) {
  const root = mkdtempSync(join(tmpdir(), 'dha-pairing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return new PairingStore(join(root, 'pairing.json'));
}

/** The phone half of the protocol, mirroring RemotePairing.java. */
async function fakePhone(t, { code = '123456', badProof = false, deviceName = '测试手机' } = {}) {
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const raw = (key) => {
    const jwk = key.export({ format: 'jwk' });
    return base64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  };
  const phonePub = raw(keys.publicKey);
  const phoneId = fingerprint(phonePub);
  const nonce = base64(randomBytes(16));
  const pending = new Map();
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const send = (status, data) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    if (request.url === '/pair/hello') {
      if (body.code !== code) return send(403, { ok: false, error: '配对码不正确' });
      const pcKey = createPublicKey({
        key: { kty: 'EC', crv: 'P-256', x: Buffer.from(body.pcPub, 'base64').subarray(1, 33).toString('base64url'), y: Buffer.from(body.pcPub, 'base64').subarray(33, 65).toString('base64url') },
        format: 'jwk'
      });
      const shared = diffieHellman({ privateKey: keys.privateKey, publicKey: pcKey });
      pending.set(body.pcId, { shared, nonce });
      return send(200, { ok: true, deviceId: phoneId, phonePub, nonceP: nonce, expiresAt: Date.now() + 120000 });
    }
    if (request.url === '/pair/confirm') {
      const entry = pending.get(body.pcId);
      if (!entry) return send(403, { ok: false, error: '配对请求已失效' });
      const token = deriveToken(entry.shared, phoneId, body.pcId, entry.nonce, body.nonceC);
      const expected = createHmac('sha256', Buffer.from(token, 'base64')).update('pc-confirm').digest();
      if (!expected.equals(Buffer.from(body.proof, 'base64'))) return send(403, { ok: false, error: '配对确认失败' });
      const proofPhone = createHmac('sha256', Buffer.from(badProof ? base64(randomBytes(32)) : token, 'base64')).update('phone-confirm').digest();
      return send(200, { ok: true, deviceId: phoneId, proofPhone: base64(proofPhone) });
    }
    return send(404, { ok: false, error: 'not found' });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { url: 'http://127.0.0.1:' + server.address().port, deviceId: phoneId, name: deviceName };
}

test('the PC identity is created once and survives restarts', (t) => {
  const file = store(t);
  const first = new Pairing({ store: file }).identity();
  const second = new Pairing({ store: file }).identity();
  assert.equal(first.pcId, second.pcId);
  assert.match(first.pcId, /^[A-Za-z0-9._-]{4,64}$/);
  assert.equal(Buffer.from(first.publicKey, 'base64').length, 65);
});

test('pairing completes, stores a per-phone token and hides it from status', async (t) => {
  const file = store(t);
  const pairing = new Pairing({ store: file });
  const phone = await fakePhone(t);
  const result = await pairing.hello(phone.url, { code: '123456', name: '工作站' });
  assert.equal(result.deviceId, phone.deviceId);
  assert.equal(Buffer.from(result.token, 'base64').length, 32);
  assert.equal(pairing.tokenFor(phone.deviceId), result.token);
  const status = pairing.status();
  assert.equal(status.peers.length, 1);
  assert.equal(status.peers[0].name, '工作站');
  assert.ok(!JSON.stringify(status).includes(result.token));
  const reloaded = new Pairing({ store: file });
  assert.equal(reloaded.tokenFor(phone.deviceId), result.token);
});

test('a wrong code and a forged phone proof are rejected', async (t) => {
  const file = store(t);
  const pairing = new Pairing({ store: file });
  const phone = await fakePhone(t);
  await assert.rejects(pairing.hello(phone.url, { code: '000000' }), /配对码不正确/);

  const forged = await fakePhone(t, { badProof: true });
  await assert.rejects(pairing.hello(forged.url, { code: '123456' }), /手机身份校验失败/);
  assert.equal(pairing.peers().length, 0);
});

test('legacy shared tokens can be adopted for one release', (t) => {
  const pairing = new Pairing({ store: store(t) });
  pairing.adoptLegacyToken('legacy-shared-token-0123456789');
  assert.equal(pairing.tokenFor('legacy'), 'legacy-shared-token-0123456789');
  assert.equal(pairing.status().peers[0].name, '旧版共享凭据');
});
