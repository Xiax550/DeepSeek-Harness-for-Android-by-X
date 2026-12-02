import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
const start = source.indexOf('function RecommendedSection()');
const end = source.indexOf('function MemorySection()', start);
const component = source.slice(start, end);
const available = { ok: true, available: true, installed: false, version: '', availableVersion: '1.0.0' };

function fixture(data = available, call = async () => available, confirm = true) {
  const state = [data, false, '', ''], effects = [], calls = [];
  let cursor = 0;
  const context = vm.createContext({
    react: {
      useState: () => { const i = cursor++; return [state[i], value => { state[i] = value; }]; },
      useRef: current => ({ current }), useEffect: effect => effects.push(effect)
    },
    h: (tag, props, ...children) => ({ tag, props: props || {}, children: children.flat(Infinity) }),
    bridge: () => ({ base: 'http://127.0.0.1', token: 'test' }),
    call: async (...args) => { calls.push(args); return call(...args); },
    confirm: () => confirm
  });
  vm.runInContext(component + ';globalThis.render = RecommendedSection;', context);
  const tree = context.render();
  const buttons = [];
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (node.tag === 'button') buttons.push(node);
    for (const child of node.children || []) walk(child);
  };
  walk(tree);
  return { tree, state, calls, effects, buttons,
    button: label => buttons.find(b => b.children.includes(label)) };
}

test('recommended settings registers a separate section with styled controls', () => {
  assert.match(source, /id: 'android-recommended', order: 26\.5, label: \(\) => '悬浮窗样式'/);
  const f = fixture();
  assert.equal(f.tree.props.className, 'dsa-root');
  assert.ok(f.button('安装'));
  assert.equal(f.button('卸载'), undefined);
  assert.ok(f.buttons.every(button => button.props.className === 'dsa-button'));
});

test('installed and update-available states expose the correct actions', () => {
  assert.ok(fixture({ ...available, installed: true, version: '1.0.0' }).button('重新安装'));
  const f = fixture({ ...available, installed: true, version: '0.9.0' });
  assert.ok(f.button('更新'));
  assert.ok(f.button('卸载'));
});

test('rapid repeated installation starts one native operation', async () => {
  let complete;
  const f = fixture(available, () => new Promise(resolve => { complete = resolve; }));
  const first = f.button('安装').props.onClick();
  await f.button('安装').props.onClick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], '/recommended/character');
  assert.equal(f.calls[0][1].action, 'install');
  complete(available);
  await first;
});

test('cancelled uninstall never calls native bridge', () => {
  const f = fixture({ ...available, installed: true }, undefined, false);
  f.button('卸载').props.onClick();
  assert.equal(f.calls.length, 0);
});

test('native failure is displayed and releases busy state', async () => {
  const f = fixture(null, async () => ({ ok: false, error: '资源不完整' }));
  f.effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state[2], '资源不完整');
  assert.equal(f.state[1], false);
});

test('late response does not update an unmounted settings page', async () => {
  let complete;
  const f = fixture(null, () => new Promise(resolve => { complete = resolve; }));
  const cleanup = f.effects[0]();
  cleanup();
  complete(available);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state[0], null);
});
