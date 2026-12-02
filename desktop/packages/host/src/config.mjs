import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Saved model credentials live outside the source tree (dha-next/data/ is ignored
// by git) so a real key never ends up in a commit, a log fixture or a document.
export const MODEL_FILE = fileURLToPath(new URL('../../../data/model.json', import.meta.url));
const DEFAULT_MODEL = 'deepseek-chat';

function parse(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('模型配置读取失败：' + file + '（' + error.message + '）');
  }
  let saved;
  try {
    saved = JSON.parse(text);
  } catch (error) {
    throw new Error('模型配置解析失败：' + file + '（' + error.message + '）');
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('模型配置解析失败：' + file + ' 必须是 JSON 对象');
  return saved;
}

// Environment variables win over the saved file: a temporary key can be tried
// without editing anything, and the desktop app reads the same config.
export function loadModelConfig({ env = process.env, file = MODEL_FILE, warn = console.warn } = {}) {
  const saved = parse(file);
  const baseUrl = String(env.DHA_MODEL_URL || saved.baseUrl || '').trim();
  if (!baseUrl) return undefined;
  const model = String(env.DHA_MODEL_NAME || saved.model || DEFAULT_MODEL).trim();
  const apiKey = String(env.DHA_MODEL_KEY || saved.apiKey || '').trim();
  if (!apiKey) warn('[model] 已配置模型地址但没有密钥：model.chat 会返回鉴权错误');
  return { baseUrl, model, apiKey };
}

export function describeModel(config) {
  if (!config) return '模型: 未配置（只能使用 host.info / phone.* / 插件）';
  let host;
  try { host = new URL(config.baseUrl).host; } catch { host = config.baseUrl; }
  return '模型: ' + config.model + ' @ ' + host;
}
