import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
const terminal = new Set(['done', 'failed', 'cancelled']);
/**
 * Every action the host may run, and the gate it needs. Reads run straight through;
 * writes (and the one danger action) wait for a human on the PC as well as on the
 * phone, so a stray request cannot drive the phone by itself.
 */
const ACTION_RISK = {
  'host.info': 'read', 'demo.wait': 'read', 'model.chat': 'read',
  'phone.status': 'read', 'phone.tree': 'read', 'phone.screenshot': 'read',
  'phone.tap': 'write', 'phone.swipe': 'write', 'phone.key': 'write',
  'phone.type': 'write', 'phone.click': 'write', 'phone.launch': 'danger'
};
export class Engine extends EventEmitter {
  #sessions = new Map();
  #tasks = new Map();
  #controllers = new Map();
  #busy = false;
  #closed = false;
  #seq = 0;
  #gen = randomUUID();
  constructor(execute, { store, approvalMs = 120000, now = Date.now } = {}) {
    super();
    this.execute = execute;
    this.store = store;
    this.now = now;
    this.approvalMs = approvalMs;
    const saved = store?.get('engine');
    this.hostId = saved?.hostId ?? randomUUID();
    for (const session of saved?.sessions ?? []) this.#sessions.set(session.id, session);
    for (const task of saved?.tasks ?? []) {
      if (!terminal.has(task.status)) { task.status = 'cancelled'; task.error = '任务因主机重启中断，请重新提交'; task.approvalId = null; }
      this.#tasks.set(task.id, task);
    }
    this.#save();
  }
  #save() { this.store?.set('engine', this.snapshot()); }
  snapshot() {
    return structuredClone({ hostId: this.hostId, gen: this.#gen, seq: this.#seq,
      sessions: [...this.#sessions.values()], tasks: [...this.#tasks.values()] });
  }
  #publish(task) {
    this.#save();
    this.emit('event', structuredClone({ v: 1, gen: this.#gen, seq: ++this.#seq,
      at: Date.now(), type: 'task.changed', task }));
  }
  createSession({ workspaceId, title = 'New session' }) {
    if (this.#closed) throw new Error('Engine closed');
    for (const value of [workspaceId, title]) {
      if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new Error('Invalid session');
    }
    if (this.#sessions.size >= 1000) throw new Error('Session limit reached');
    const now = Date.now();
    const session = { id: randomUUID(), hostId: this.hostId, workspaceId, title, status: 'active', createdAt: now, updatedAt: now };
    this.#sessions.set(session.id, session);
    this.#save();
    return structuredClone(session);
  }
  submit({ sessionId, workspaceId, title, action, prompt, params }) {
    if (this.#closed) throw new Error('Engine closed');
    const session = this.#sessions.get(sessionId);
    if (!session || session.workspaceId !== workspaceId) throw new Error('Session/workspace mismatch');
    const risk = ACTION_RISK[action];
    if (!risk) throw new Error('Action not allowed');
    if (action === 'model.chat' && (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 24000)) throw new Error('Invalid prompt');
    if (typeof title !== 'string' || !title.trim() || title.length > 512) throw new Error('Invalid title');
    if (params !== undefined && (!params || typeof params !== 'object' || Array.isArray(params) || Buffer.byteLength(JSON.stringify(params)) > 8192)) throw new Error('Invalid params');
    if (this.#tasks.size >= 1000) throw new Error('Task limit reached');
    const now = Date.now();
    const gated = risk === 'write' || risk === 'danger';
    const task = { id: randomUUID(), sessionId, workspaceId, title, action,
      risk, status: gated ? 'waiting_approval' : 'queued',
      approvalId: gated ? randomUUID() : null,
      approvalExpiresAt: gated ? this.now() + this.approvalMs : null,
      ...(action === 'model.chat' ? { prompt } : {}), createdAt: now, updatedAt: now };
    if (params !== undefined) task.params = structuredClone(params);
    this.#tasks.set(task.id, task);
    this.#publish(task);
    queueMicrotask(() => this.#drain());
    return structuredClone(task);
  }
  decide(id, approvalId, allow) {
    const task = this.#tasks.get(id);
    if (!task || task.status !== 'waiting_approval' || task.approvalId !== approvalId || typeof allow !== 'boolean') throw new Error('Stale or invalid approval');
    if (this.now() >= task.approvalExpiresAt) { this.cancel(id); throw new Error('Approval expired'); }
    task.approvalId = null;
    this.#set(task, allow ? 'queued' : 'cancelled');
    queueMicrotask(() => this.#drain());
    return structuredClone(task);
  }
  cancel(id) {
    const task = this.#tasks.get(id);
    if (!task) throw new Error('Unknown task');
    if (!terminal.has(task.status)) {
      this.#controllers.get(id)?.abort();
      task.approvalId = null;
      this.#set(task, 'cancelled');
    }
    return structuredClone(task);
  }
  #set(task, status) { task.status = status; task.updatedAt = Date.now(); this.#publish(task); }
  async #drain() {
    if (this.#busy || this.#closed) return;
    this.#busy = true;
    try {
      for (;;) {
        const task = [...this.#tasks.values()].find(t => t.status === 'queued');
        if (!task || this.#closed) break;
        const controller = new AbortController();
        this.#controllers.set(task.id, controller);
        this.#set(task, 'running');
        try {
          const result = await this.execute(structuredClone(task), controller.signal);
          if (!terminal.has(task.status)) { task.result = result; this.#set(task, 'done'); }
        } catch (error) {
          if (!terminal.has(task.status)) { task.error = String(error.message); this.#set(task, 'failed'); }
        } finally { this.#controllers.delete(task.id); }
      }
    } finally { this.#busy = false; }
  }
  close() { this.#closed = true; for (const task of this.#tasks.values()) this.cancel(task.id); }
}
