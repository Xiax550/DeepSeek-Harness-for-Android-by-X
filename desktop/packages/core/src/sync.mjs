export class MemorySync {
  #running = false;
  constructor({ memory, transport, store, peerId }) {
    if (typeof peerId !== 'string' || !peerId) throw new Error('Peer identity required');
    this.memory = memory; this.transport = transport; this.store = store; this.peerId = peerId;
    this.key = 'sync:' + peerId;
  }
  async run(signal) {
    if (this.#running) throw new Error('Sync already running');
    this.#running = true;
    try {
      const host = await this.transport.call('/v1/snapshot', undefined, signal);
      if (host.hostId !== this.peerId) throw new Error('Peer identity changed; reconnect explicitly');
      const cursor = this.store?.get(this.key) ?? { pull: 0, push: 0 };
      for (;;) {
        signal?.throwIfAborted();
        const page = await this.transport.call('/v1/memory/export', { cursor: cursor.pull }, signal);
        if (!Array.isArray(page.changes) || page.cursor !== cursor.pull + page.changes.length || (page.more && !page.changes.length)) throw new Error('Invalid sync page');
        this.memory.merge(page.changes);
        cursor.pull = page.cursor;
        this.store?.set(this.key, cursor);
        if (!page.more) break;
      }
      for (;;) {
        signal?.throwIfAborted();
        const page = this.memory.export(cursor.push);
        if (page.changes.length) {
          const ack = await this.transport.call('/v1/memory/import', { changes: page.changes }, signal);
          if (ack.accepted !== page.changes.length) throw new Error('Missing sync acknowledgement');
        }
        cursor.push = page.cursor;
        this.store?.set(this.key, cursor);
        if (!page.more) break;
      }
      return { ...cursor };
    } finally { this.#running = false; }
  }
}
