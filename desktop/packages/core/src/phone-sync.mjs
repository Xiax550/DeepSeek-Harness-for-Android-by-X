import { createHash } from 'node:crypto';

/**
 * The phone answers either with the payload itself or with its HTTP envelope
 * ({ok, result}). Accept both, so a transport change cannot silently break sync.
 */
const unwrap = value => value && typeof value === 'object' && value.result && typeof value.result === 'object'
  ? value.result : value;

/**
 * Exchanges memory changes with the phone. Each phone change becomes one link of a
 * per-entity chain so the shared merge rules keep working across devices.
 */
export class PhoneMemorySync {
  #running = false;
  constructor({ phone, memory, store, phoneId, deviceId }) {
    if (typeof phoneId !== 'string' || !phoneId) throw new Error('Phone identity required');
    this.phone = phone; this.memory = memory; this.store = store;
    this.phoneId = phoneId; this.deviceId = deviceId;
    this.key = 'phone-memory:' + phoneId;
  }
  #state() {
    return this.store?.get(this.key) ?? { pull: 0, push: 0, entities: {}, device: null };
  }
  #save(state) { this.store?.set(this.key, state); }
  /** Last change per entity, in log order, so a back-propagated edit has a parent. */
  #heads() {
    const changes = (this.store?.get('memory') ?? this.memory.state).changes;
    const heads = new Map();
    for (const change of changes) heads.set(change.entityId, change);
    return heads;
  }
  #toLocal(change, state, phoneDevice) {
    const entityId = 'phone:' + phoneDevice + ':' + change.entity_id;
    const previous = state.entities[entityId];
    const deleted = change.operation === 'delete';
    const record = change.record ?? {};
    const workspace = typeof record.workspace === 'string' && record.workspace ? record.workspace : previous?.workspace ?? 'default';
    const parents = previous && previous.workspace === workspace ? [previous.changeId] : [];
    const changeId = 'phone:' + phoneDevice + ':' + change.seq;
    const updatedAt = Number.isSafeInteger(record.updated_at) ? record.updated_at : previous?.updatedAt ?? 0;
    state.entities[entityId] = { changeId, workspace, updatedAt,
      content: deleted ? previous?.content ?? '' : String(record.content ?? '') };
    return {
      changeId, entityId, workspace, parents, deleted,
      content: deleted ? previous?.content ?? '' : String(record.content ?? ''),
      originDevice: phoneDevice, updatedAt,
      metadata: { level: record.level, project: record.project, keywords: record.keywords, importance: record.importance, fact_key: record.fact_key, expires_at: record.expires_at }
    };
  }
  /**
   * A record the PC published, later edited on the phone. It continues the PC's own
   * chain; it must not become a second record. When the PC's head is newer the edit
   * is stale, so the head is re-sent and the phone converges on it.
   */
  #backflow(changes, phoneDevice) {
    const heads = this.#heads();
    const merges = [];
    const corrections = [];
    for (const change of changes) {
      const head = heads.get(change.entity_id);
      const at = change.record?.updated_at;
      if (!Number.isSafeInteger(at) || at < 0) continue;
      const changeId = 'phone-edit:' + phoneDevice + ':' + change.seq;
      // Replayed page (no persistent cursor): this edit is already the head.
      if (head && head.changeId === changeId) continue;
      if (head && head.updatedAt > at) {
        if (head.originDevice === this.deviceId && !head.deleted) corrections.push(head);
        continue;
      }
      const deleted = change.operation === 'delete';
      if (head && head.deleted && deleted) continue;
      const workspace = typeof change.record?.workspace === 'string' && change.record.workspace
        ? change.record.workspace : head?.workspace ?? 'default';
      const content = deleted ? head?.content ?? '' : String(change.record?.content ?? '');
      if (!deleted && !content.trim()) continue;
      merges.push({
        changeId,
        entityId: change.entity_id,
        workspace,
        parents: head && head.workspace === workspace ? [head.changeId] : [],
        deleted,
        content,
        originDevice: this.deviceId,
        updatedAt: at,
        metadata: { level: change.record?.level, project: change.record?.project,
          keywords: change.record?.keywords, importance: change.record?.importance,
          fact_key: change.record?.fact_key, expires_at: change.record?.expires_at }
      });
    }
    if (merges.length) this.memory.merge(merges);
    return { merged: merges.length, corrections };
  }
  async run(signal) {
    if (this.#running) throw new Error('Phone sync already running');
    this.#running = true;
    try {
      const state = this.#state();
      const corrections = [];
      for (;;) {
        signal?.throwIfAborted();
        const page = unwrap(await this.phone.call({ action: 'sync-export', cursor: state.pull, limit: 200 }, signal));
        if (!Array.isArray(page.changes)) throw new Error('Invalid phone page');
        const phoneDevice = typeof page.deviceId === 'string' && page.deviceId ? page.deviceId : this.phoneId;
        state.device = phoneDevice;
        if (page.changes.length) {
          const backflow = page.changes.filter(change => change.sync_target === this.deviceId);
          const fresh = page.changes.filter(change => change.sync_target !== this.deviceId);
          if (fresh.length) this.memory.merge(fresh.map(change => this.#toLocal(change, state, phoneDevice)));
          if (backflow.length) corrections.push(...this.#backflow(backflow, phoneDevice).corrections);
          state.pull = page.cursor;
          this.#save(state);
        }
        if (!page.more) break;
      }
      if (corrections.length) {
        const unique = [...new Map(corrections.map(c => [c.changeId, c])).values()];
        const ack = unwrap(await this.phone.call({ action: 'sync-import', origin: this.deviceId, changes: unique.map(c => ({
          entity_id: c.entityId, operation: 'upsert',
          record: { workspace: c.workspace, content: c.content, level: c.metadata?.level, project: c.metadata?.project,
            keywords: c.metadata?.keywords, importance: c.metadata?.importance, fact_key: c.metadata?.fact_key,
            expires_at: c.metadata?.expires_at, updated_at: c.updatedAt }
        })) }, signal));
        if (ack?.accepted !== unique.length) throw new Error('Phone did not acknowledge the correction');
      }
      for (;;) {
        signal?.throwIfAborted();
        const page = this.memory.export(state.push);
        // Relay: everything the receiving phone did not write itself. A change that
        // came from another phone still has to reach this one, or a second phone
        // would only ever see the PC's own records.
        const outbound = page.changes.filter(c => c.originDevice !== state.device
          && !c.changeId.startsWith('phone-edit:'));
        if (outbound.length) {
          const ack = unwrap(await this.phone.call({ action: 'sync-import', origin: this.deviceId, changes: outbound.map(c => ({
            entity_id: c.entityId,
            operation: c.deleted ? 'delete' : 'upsert',
            record: { workspace: c.workspace, content: c.content, level: c.metadata?.level, project: c.metadata?.project,
              keywords: c.metadata?.keywords, importance: c.metadata?.importance, fact_key: c.metadata?.fact_key,
              expires_at: c.metadata?.expires_at, updated_at: c.updatedAt }
          })) }, signal));
          if (ack?.accepted !== outbound.length) throw new Error('Phone did not acknowledge the batch');
        }
        state.push = page.cursor;
        this.#save(state);
        if (!page.more) break;
      }
      return { pull: state.pull, push: state.push };
    } finally { this.#running = false; }
  }
  static fingerprint(value) { return createHash('sha256').update(String(value)).digest('hex').slice(0, 16); }
}
