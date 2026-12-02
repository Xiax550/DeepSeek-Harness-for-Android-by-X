export class PluginRegistry {
  #plugins = new Map();
  register(manifest, implementation) {
    if (!manifest || !/^[a-z][a-z0-9-]{1,63}$/.test(manifest.id) || manifest.api !== 1 || typeof manifest.name !== 'string' || !manifest.name.trim()) throw new Error('Invalid plugin manifest');
    if (this.#plugins.has(manifest.id)) throw new Error('Duplicate plugin');
    if (!Array.isArray(manifest.actions) || !manifest.actions.length || manifest.actions.length > 32) throw new Error('Invalid actions');
    const actions = new Set();
    for (const action of manifest.actions) {
      if (!/^[a-z][a-z0-9.-]{1,63}$/.test(action.id) || actions.has(action.id) || action.risk !== 'read' || typeof implementation[action.id] !== 'function') throw new Error('Only explicit read actions supported');
      actions.add(action.id);
    }
    this.#plugins.set(manifest.id, { manifest: structuredClone(manifest), implementation });
  }
  list() { return [...this.#plugins.values()].map(p => structuredClone(p.manifest)); }
  async run(pluginId, actionId, input, signal) {
    const plugin = this.#plugins.get(pluginId);
    if (!plugin || !plugin.manifest.actions.some(a => a.id === actionId)) throw new Error('Unknown plugin action');
    signal?.throwIfAborted();
    const result = await plugin.implementation[actionId](structuredClone(input), { signal });
    signal?.throwIfAborted();
    return structuredClone(result);
  }
}
