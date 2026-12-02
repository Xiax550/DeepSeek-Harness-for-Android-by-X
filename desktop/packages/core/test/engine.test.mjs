import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { Engine } from '../src/engine.mjs';
function fixture(execute = async () => 'ok') {
  const engine = new Engine(execute);
  const session = engine.createSession({ workspaceId: 'a' });
  return { engine, input: { sessionId: session.id, workspaceId: 'a', title: 'test', action: 'host.info' } };
}
test('workspace isolation and action allowlist', () => {
  const { engine, input } = fixture();
  assert.throws(() => engine.submit({ ...input, workspaceId: 'b' }));
  assert.throws(() => engine.submit({ ...input, action: 'shell' }));
});
test('task lifecycle and monotonic events', async () => {
  const { engine, input } = fixture();
  const events = [];
  engine.on('event', e => events.push(e));
  engine.submit(input);
  await tick();
  assert.deepEqual(events.map(e => e.task.status), ['queued', 'running', 'done']);
  assert.deepEqual(events.map(e => e.seq), [1, 2, 3]);
});
test('cancel before dispatch never executes', async () => {
  let calls = 0;
  const { engine, input } = fixture(async () => calls++);
  engine.cancel(engine.submit(input).id);
  await tick();
  assert.equal(calls, 0);
});
test('late success cannot revive cancelled task', async () => {
  let finish;
  const { engine, input } = fixture(() => new Promise(resolve => { finish = resolve; }));
  const task = engine.submit(input);
  await tick();
  engine.cancel(task.id);
  finish('late');
  await tick();
  assert.equal(engine.snapshot().tasks[0].status, 'cancelled');
  assert.equal(engine.snapshot().tasks[0].result, undefined);
});
test('phone approval is single use and bound to task', async () => {
  const { engine, input } = fixture();
  const task = engine.submit({ ...input, action: 'phone.tap', params: { x: 10, y: 20 } });
  await tick();
  assert.equal(engine.snapshot().tasks[0].status, 'waiting_approval');
  assert.equal(engine.snapshot().tasks[0].risk, 'write');
  assert.throws(() => engine.decide(task.id, 'wrong', true));
  engine.decide(task.id, task.approvalId, true);
  assert.throws(() => engine.decide(task.id, task.approvalId, true));
  await tick();
  assert.equal(engine.snapshot().tasks[0].status, 'done');
});

test('reads run without a PC gate while writes and danger wait for one', async () => {
  const { engine, input } = fixture();
  const read = engine.submit({ ...input, action: 'phone.status' });
  assert.equal(read.status, 'queued');
  assert.equal(read.risk, 'read');
  assert.equal(read.approvalId, null);
  const danger = engine.submit({ ...input, action: 'phone.launch', params: { what: '设置' } });
  assert.equal(danger.status, 'waiting_approval');
  assert.equal(danger.risk, 'danger');
  assert.deepEqual(danger.params, { what: '设置' });
  await tick();
  assert.throws(() => engine.submit({ ...input, action: 'phone.tap', params: [] }), /Invalid params/);
  assert.throws(() => engine.submit({ ...input, action: 'phone.exfiltrate' }), /Action not allowed/);
});
test('failed task does not block queue; snapshots are detached', async () => {
  let calls = 0;
  const { engine, input } = fixture(async () => { if (++calls === 1) throw new Error('failure'); return true; });
  engine.submit(input); engine.submit(input);
  await tick();
  const snapshot = engine.snapshot();
  assert.deepEqual(snapshot.tasks.map(t => t.status), ['failed', 'done']);
  snapshot.tasks[0].status = 'done';
  assert.equal(engine.snapshot().tasks[0].status, 'failed');
  engine.close();
  assert.throws(() => engine.submit(input));
});
