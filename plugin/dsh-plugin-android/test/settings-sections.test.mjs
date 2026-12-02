import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
const start = source.indexOf('function AndroidSection(props)');
const end = source.indexOf('/* ==== @vt-haptic:begin', start);
function render(part) {
  let state = 0;
  const ctx = vm.createContext({
    react: {
      useState: () => [state++ === 0 ? { ball: {}, settings: {} } : null, () => {}],
      useEffect() {}, Children: { toArray: children => children },
      cloneElement: (element, props, children) => ({ ...element, props: { ...element.props, ...props, children } })
    },
    h: (type, props, ...children) => ({ type, props: { ...props, children } }),
    bridge: () => ({}), usePolling: () => 0,
    Group: 'Group', StatusCard: 'StatusCard', DistroCard: 'DistroCard', UpdateCard: 'UpdateCard',
    ExportCard: 'ExportCard', MountsCard: 'MountsCard', ShizukuCard: 'ShizukuCard',
    PhoneCard: 'PhoneCard', SettingsCard: 'SettingsCard', Button: 'Button', BallCard: 'BallCard', call() {}
  });
  const component = vm.runInContext('(' + source.slice(start, end).trim() + ')', ctx);
  return component({ part, t: key => key }).props.children;
}
test('sandbox includes only general permissions, not ball appearance or behavior', () => {
  const children = render('sandbox');
  assert.equal(children.filter(c => c.type === 'PhoneCard').length, 1);
  assert.equal(children.find(c => c.type === 'PhoneCard').props.part, 'permissions');
  assert.ok(!children.some(c => c.type === 'BallCard'));
});
test('ball settings contains behavior and all migrated appearance controls once', () => {
  const children = render('ball');
  assert.equal(children[0].props.children[0], 'navBall');
  assert.equal(children.filter(c => c.type === 'BallCard').length, 1);
  assert.equal(children.find(c => c.type === 'BallCard').props.showSize, false);
  assert.equal(children.filter(c => c.type === 'PhoneCard').length, 1);
  assert.equal(children.find(c => c.type === 'PhoneCard').props.part, 'appearance');
});
test('style section sorts immediately after ball and before version', () => {
  assert.match(source, /id: "android-ball", order: 26,/);
  assert.match(source, /id: 'android-recommended', order: 26\.5, label: \(\) => '悬浮窗样式'/);
  assert.match(source, /id: "android-version", order: 27,/);
});
