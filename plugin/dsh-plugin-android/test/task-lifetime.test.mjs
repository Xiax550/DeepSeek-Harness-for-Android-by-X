import test from 'node:test';
import assert from 'node:assert/strict';
import { taskLeaseId } from '../lib/task-lifetime.js';

test('task leases isolate old ends, duplicate events and overlapping sessions', () => {
  const event = turn => ({ data: { turn } });
  const active = new Set();
  active.add(taskLeaseId('a', event(1)));
  active.add(taskLeaseId('a', event(2)));
  active.add(taskLeaseId('b', event(1)));
  active.delete(taskLeaseId('a', event(1)));
  active.delete(taskLeaseId('a', event(1)));
  assert.ok(active.has(taskLeaseId('a', event(2))));
  assert.ok(active.has(taskLeaseId('b', event(1))));
  active.add(taskLeaseId('a', event(2)));
  assert.equal(active.size, 2);
  active.delete(taskLeaseId('a', event(2)));
  assert.equal(active.size, 1);
  active.delete(taskLeaseId('b', event(1)));
  assert.equal(active.size, 0);
});
test('older events retain session identity, including observation leases', () => {
  assert.equal(taskLeaseId('legacy', {}), 'legacy');
  assert.equal(taskLeaseId('screen-watch'), 'screen-watch');
  assert.equal(taskLeaseId('a', {data:{turn:0}}), 'a:turn:0');
});
