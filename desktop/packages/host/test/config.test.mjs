import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeModel, loadModelConfig } from '../src/config.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dha-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'model.json') };
}

test('no saved file and no environment means no model', t => {
  const { file } = workspace(t);
  assert.equal(loadModelConfig({ env: {}, file }), undefined);
});

test('a saved file supplies address, model and key', t => {
  const { file } = workspace(t);
  writeFileSync(file, JSON.stringify({ baseUrl: 'https://example.com/v1', apiKey: 'sk-saved' }));
  assert.deepEqual(loadModelConfig({ env: {}, file }), { baseUrl: 'https://example.com/v1', model: 'deepseek-chat', apiKey: 'sk-saved' });
});

test('environment variables override the saved file', t => {
  const { file } = workspace(t);
  writeFileSync(file, JSON.stringify({ baseUrl: 'https://example.com/v1', model: 'saved', apiKey: 'sk-saved' }));
  const config = loadModelConfig({ env: { DHA_MODEL_URL: 'https://api.deepseek.com/v1', DHA_MODEL_NAME: 'deepseek-chat', DHA_MODEL_KEY: 'sk-env' }, file });
  assert.deepEqual(config, { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-env' });
});

test('a broken saved file fails loudly instead of silently disabling the model', t => {
  const { file } = workspace(t);
  writeFileSync(file, '{ not json');
  assert.throws(() => loadModelConfig({ env: {}, file }), /模型配置解析失败/);
});

test('a missing key is reported but still loads the endpoint', t => {
  const { file } = workspace(t);
  writeFileSync(file, JSON.stringify({ baseUrl: 'https://example.com/v1', apiKey: '' }));
  const warnings = [];
  const config = loadModelConfig({ env: {}, file, warn: message => warnings.push(message) });
  assert.equal(config.apiKey, '');
  assert.match(warnings.join('\n'), /没有密钥/);
});

test('describeModel names the host, never the key', () => {
  assert.match(describeModel({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-secret' }), /deepseek-chat @ api\.deepseek\.com/);
  assert.equal(describeModel(undefined), '模型: 未配置（只能使用 host.info / phone.* / 插件）');
});
