export function run(action, input) {
  if (action !== 'now') throw new Error('未知动作：' + action);
  return {
    now: new Date().toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    asked: typeof input?.note === 'string' ? input.note : null
  };
}
