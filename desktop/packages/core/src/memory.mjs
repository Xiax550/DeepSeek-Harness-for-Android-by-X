import { randomUUID } from 'node:crypto';

export class Memory {
  constructor(store, deviceId) {
    this.store = store; this.deviceId = deviceId;
    this.state = store?.get('memory') ?? { changes: [] };
  }
  list(workspace, { includeDeleted = false } = {}) {
    this.state = this.store?.get('memory') ?? this.state;
    const changes = this.state.changes.filter(c => c.workspace === workspace);
    const parents = new Set(changes.flatMap(c => c.parents));
    return structuredClone(changes.filter(c => !parents.has(c.changeId) && (includeDeleted || !c.deleted)));
  }
  write({ workspace, content, entityId = randomUUID(), parents = [], deleted = false }) {
    return this.merge([{ changeId: randomUUID(), entityId, workspace, content, parents, deleted, originDevice: this.deviceId, updatedAt: Date.now() }]);
  }
  merge(changes) {
    if (this.store) {
      return this.store.transaction(() => {
        this.state = this.store.get('memory') ?? this.state;
        return this.#merge(changes);
      });
    }
    return this.#merge(changes);
  }
  #merge(changes) {
    if (!Array.isArray(changes) || changes.length > 1000) throw new Error('Invalid memory batch');
    const known = new Map(this.state.changes.map(c => [c.changeId, c]));
    for (const c of changes) {
      if (!c || [c.changeId, c.entityId, c.workspace, c.originDevice].some(v => typeof v !== 'string' || !v.trim() || v.length > 256) || typeof c.content !== 'string' || c.content.length > 20000 || typeof c.deleted !== 'boolean' || !Number.isSafeInteger(c.updatedAt) || !Array.isArray(c.parents) || c.parents.length > 100 || c.parents.some(p => typeof p !== 'string' || p === c.changeId)) throw new Error('Invalid memory change');
      const normalized = { changeId: c.changeId, entityId: c.entityId, workspace: c.workspace, content: c.content, parents: [...new Set(c.parents)].sort(), deleted: c.deleted, originDevice: c.originDevice, updatedAt: c.updatedAt };
      if (c.metadata !== undefined) {
        if (!c.metadata || typeof c.metadata !== 'object' || Array.isArray(c.metadata) || Buffer.byteLength(JSON.stringify(c.metadata)) > 16000) throw new Error('Invalid metadata');
        normalized.metadata = structuredClone(c.metadata);
      }
      const previous = known.get(c.changeId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(normalized)) throw new Error('Change ID collision');
      known.set(c.changeId, normalized);
    }
    for (const c of known.values()) {
      for (const id of c.parents) {
        const parent = known.get(id);
        if (!parent || parent.entityId !== c.entityId || parent.workspace !== c.workspace) throw new Error('Missing or unrelated parent');
      }
    }
    // Topological order makes every exported page depend only on earlier pages.
    const degree = new Map(), children = new Map();
    for (const c of known.values()) {
      degree.set(c.changeId, c.parents.length);
      for (const parent of c.parents) {
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(c.changeId);
      }
    }
    const queue = [...known.keys()].filter(id => degree.get(id) === 0);
    for (let index = 0; index < queue.length; index++) {
      for (const child of children.get(queue[index]) ?? []) {
        degree.set(child, degree.get(child) - 1);
        if (degree.get(child) === 0) queue.push(child);
      }
    }
    if (queue.length !== known.size) throw new Error('Memory cycle');
    // Existing log offsets must remain stable for acknowledged sync cursors.
    const existing = new Set(this.state.changes.map(c => c.changeId));
    const next = { changes: [...this.state.changes, ...queue.filter(id => !existing.has(id)).map(id => known.get(id))] };
    this.store?.set('memory', next);
    this.state = next;
    return { accepted: changes.length, cursor: next.changes.length };
  }
  export(cursor = 0) {
    this.state = this.store?.get('memory') ?? this.state;
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > this.state.changes.length) throw new Error('Invalid cursor');
    const changes = [];
    let bytes = 32;
    for (const change of this.state.changes.slice(cursor, cursor + 1000)) {
      const size = Buffer.byteLength(JSON.stringify(change)) + 1;
      if (changes.length && bytes + size > 90000) break;
      changes.push(change); bytes += size;
    }
    return structuredClone({ changes, cursor: cursor + changes.length, more: cursor + changes.length < this.state.changes.length });
  }
}
