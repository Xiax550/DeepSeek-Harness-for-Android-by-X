const entry = process.env.DHA_PLUGIN_ENTRY;

let loading;
function load() {
  loading ??= import(entry);
  return loading;
}

process.on('message', async (message) => {
  if (!message || message.type !== 'call' || typeof message.action !== 'string') return;
  let reply;
  try {
    const module = await load();
    if (typeof module.run !== 'function') throw new Error('插件缺少 run 导出');
    const value = await module.run(message.action, message.params ?? {});
    reply = { type: 'result', ok: true, value: JSON.parse(JSON.stringify(value ?? null)) };
  } catch (error) {
    reply = { type: 'result', ok: false, error: String(error?.message ?? error) };
  }
  process.send?.(reply);
});

process.on('disconnect', () => process.exit(0));
