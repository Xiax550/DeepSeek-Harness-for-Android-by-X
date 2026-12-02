import { fork } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RUNNER = fileURLToPath(new URL('./plugin-runner.mjs', import.meta.url));
const ENTRY_PATTERN = /^[A-Za-z0-9._-]{1,64}\.(mjs|js)$/;
const ID_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const ACTION_PATTERN = /^[a-z][a-z0-9.-]{1,63}$/;
const MAX_RESULT_BYTES = 65536;
const ENV_KEYS = [
  'PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'COMSPEC', 'OS',
  'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH'
];

/** Manifests are untrusted input; anything unexpected is a skip, never a host crash. */
function readManifest(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  if (!manifest || typeof manifest !== 'object') throw new Error('插件清单不是对象');
  if (!ID_PATTERN.test(manifest.id ?? '')) throw new Error('插件 id 不合法');
  if (manifest.api !== 1) throw new Error('插件 api 必须是 1');
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) throw new Error('插件缺少名称');
  if (manifest.entry !== undefined && !ENTRY_PATTERN.test(manifest.entry)) throw new Error('插件入口必须是目录内的文件名');
  if (!Array.isArray(manifest.actions) || !manifest.actions.length || manifest.actions.length > 32) throw new Error('插件动作列表不合法');
  const seen = new Set();
  for (const action of manifest.actions) {
    if (!action || !ACTION_PATTERN.test(action.id ?? '') || seen.has(action.id)) throw new Error('插件动作 id 不合法或重复');
    if (action.risk !== 'read') throw new Error('插件只能声明只读动作');
    seen.add(action.id);
  }
  return manifest;
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function childEnv(pluginId, entry) {
  const env = {};
  for (const key of ENV_KEYS) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  env.DHA_PLUGIN_ID = pluginId;
  env.DHA_PLUGIN_ENTRY = pathToFileURL(entry).href;
  return env;
}

function invoke({ id, dir, entry, timeoutMs }, actionId, input, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('插件调用已取消'));
      return;
    }
    let child;
    try {
      child = fork(RUNNER, [], {
        cwd: dir,
        env: childEnv(id, entry),
        execArgv: [],
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true
      });
    } catch (error) {
      reject(new Error('插件进程启动失败：' + (error?.message ?? error)));
      return;
    }
    let settled = false;
    let finishing = false;
    let stderr = '';
    let timer;
    let fallback;
    const settle = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(fallback);
      signal?.removeEventListener?.('abort', onAbort);
      child.removeAllListeners('message');
      child.removeAllListeners('exit');
      child.removeAllListeners('error');
      if (error) reject(error);
      else resolve(value);
    };
    // Kill the child and only settle once it is gone, so callers never race a
    // still-running plugin process (on Windows that also keeps the cwd locked).
    const finish = (error, value) => {
      if (settled || finishing) return;
      finishing = true;
      clearTimeout(timer);
      if (child.exitCode !== null || child.signalCode) {
        settle(error, value);
        return;
      }
      child.once('exit', () => settle(error, value));
      child.kill();
      fallback = setTimeout(() => settle(error, value), 2000);
      fallback.unref?.();
    };
    const onAbort = () => finish(new Error('插件调用已取消'));
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(new Error('插件调用超时（' + timeoutMs + ' ms）')), timeoutMs);

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    child.stdout?.resume();
    child.on('error', (error) => finish(new Error('插件进程失败：' + (error?.message ?? error))));
    child.on('exit', (code, signalName) => {
      const detail = stderr.trim() ? '：' + stderr.trim() : '';
      finish(new Error('插件进程异常退出（' + (signalName || code) + '）' + detail));
    });
    child.on('message', (message) => {
      if (!message || message.type !== 'result') return;
      if (!message.ok) {
        finish(new Error(typeof message.error === 'string' && message.error.trim() ? message.error : '插件调用失败'));
        return;
      }
      let text;
      try {
        text = JSON.stringify(message.value);
      } catch (error) {
        finish(new Error('插件返回结果无法序列化'));
        return;
      }
      if (typeof text === 'string' && text.length > MAX_RESULT_BYTES) {
        finish(new Error('插件返回结果过大'));
        return;
      }
      finish(null, message.value);
    });
    child.send({ type: 'call', action: actionId, params: input ?? {} });
  });
}

/**
 * Discovers plugins under `root`, one directory per plugin:
 *   <root>/<name>/plugin.json  +  <root>/<name>/index.mjs (or manifest.entry)
 * Plugins run in their own Node process with a minimal environment and a
 * per-call timeout; only explicit read actions are accepted.
 */
export function loadFilePlugins({ root, enabled = false, timeoutMs = 10000, warn = console.warn } = {}) {
  if (!enabled) return [];
  if (!root || !existsSync(root)) return [];
  const rootReal = realpathSync(root);
  const loaded = [];
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith('.')) continue;
    const dir = path.join(rootReal, name);
    try {
      const stat = statSync(dir);
      if (!stat.isDirectory()) continue;
      const dirReal = realpathSync(dir);
      if (!inside(rootReal, dirReal)) throw new Error('插件目录越界');
      const manifest = readManifest(dirReal);
      const entryName = manifest.entry ?? 'index.mjs';
      const entry = realpathSync(path.join(dirReal, entryName));
      if (!inside(dirReal, entry) || !statSync(entry).isFile()) throw new Error('插件入口不在插件目录内');
      const implementation = {};
      for (const action of manifest.actions) {
        implementation[action.id] = (input, { signal } = {}) => invoke({ id: manifest.id, dir: dirReal, entry, timeoutMs }, action.id, input, signal);
      }
      loaded.push({ manifest, implementation });
    } catch (error) {
      warn('[plugins] 跳过 ' + name + '：' + (error?.message ?? error));
    }
  }
  return loaded;
}
