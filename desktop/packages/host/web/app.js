const $ = id => document.getElementById(id);
const THEMES = ['system', 'light', 'dark'];
const THEME_ICON = { system: '◑', light: '☀', dark: '☾' };
const THEME_NAME = { system: '跟随系统', light: '浅色', dark: '深色' };
let theme = localStorage.getItem('dha-theme') || 'system';

function applyTheme(name) {
  theme = THEMES.includes(name) ? name : 'system';
  if (theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = theme;
  localStorage.setItem('dha-theme', theme);
  $('theme-toggle').textContent = THEME_ICON[theme];
  $('theme-toggle').title = '主题：' + THEME_NAME[theme] + '（点击切换）';
}
applyTheme(theme);
$('theme-toggle').onclick = () => applyTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]);

if (window.dhaDesktop) {
  window.addEventListener('DOMContentLoaded', async () => {
    try { $('token').value = await window.dhaDesktop.connect(); $('login-form').requestSubmit(); } catch(e) { error(e); }
  });
}

let token = '', snapshot = { sessions: [], tasks: [] }, selected, stream;
const labels = { queued: '排队中', running: '处理中', waiting_approval: '等待确认', done: '已完成', failed: '失败', cancelled: '已取消' };
let errorTimer;
function error(e) {
  const node = $('error');
  node.textContent = e.message;
  node.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { node.hidden = true; }, 8000);
}
function clearError() { $('error').hidden = true; }
async function api(path, body) {
  const response = await fetch('/v1/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '请求失败');
  return data;
}
function button(text, action) {
  const node = document.createElement('button'); node.textContent = text;
  node.onclick = async () => { node.disabled = true; try { await action(); } catch(e) { error(e); } finally { node.disabled = false; } };
  return node;
}
function time(ts) { return ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }) : ''; }
const riskLabels = { read: '只读', write: '需确认', danger: '高风险' };
function riskBadge(risk) {
  const node = document.createElement('span');
  node.className = 'badge risk-' + (risk ?? 'read');
  node.textContent = riskLabels[risk] ?? risk ?? '';
  return node;
}
function taskNode(t) {
  const node = document.createElement('article');
  node.className = 'task task-' + (t.status ?? 'queued');
  if (t.prompt) {
    const bubble = document.createElement('p');
    bubble.className = 'bubble';
    bubble.textContent = t.prompt;
    node.append(bubble);
  }
  const head = document.createElement('div'); head.className = 'task-head';
  if (!t.prompt) {
    const title = document.createElement('p'); title.className = 'task-title'; title.textContent = t.title ?? t.action;
    head.append(title);
  }
  const status = document.createElement('span'); status.className = 'status chip'; status.textContent = labels[t.status] ?? t.status;
  head.append(status);
  if (t.risk && t.risk !== 'read') head.append(riskBadge(t.risk));
  if (t.updatedAt) { const stamp = document.createElement('span'); stamp.className = 'status'; stamp.textContent = time(t.updatedAt); head.append(stamp); }
  node.append(head);
  if (t.result !== undefined || t.error) {
    const result = document.createElement('pre'); result.className = 'result';
    if (t.action === 'phone.screenshot' && t.result?.width) result.textContent = '截图 ' + t.result.width + '×' + t.result.height + '（图片不在页面显示）';
    else if (t.error) result.textContent = t.error;
    else if (typeof t.result?.content === 'string' && t.action === 'model.chat') result.textContent = t.result.content;
    else result.textContent = JSON.stringify(t.result, null, 2);
    node.append(result);
  }
  if (['queued', 'running', 'waiting_approval'].includes(t.status)) {
    const actions = document.createElement('div'); actions.className = 'task-actions';
    actions.append(button('取消', async () => { await api('cancel', { id: t.id }); await refresh(); }));
    if (t.status === 'waiting_approval') actions.append(button('允许本次', async () => { await api('approve', { id: t.id, approvalId: t.approvalId, allow: true }); await refresh(); }));
    node.append(actions);
  }
  return node;
}
function render() {
  const scope = $('scope').value.trim();
  const sessions = snapshot.sessions.filter(s => s.workspaceId === scope);
  if (!sessions.some(s => s.id === selected)) selected = sessions[0]?.id;
  $('sessions').replaceChildren(...sessions.map(s => {
    const b = button(s.title, () => { selected = s.id; showChat(); render(); });
    b.className = selected === s.id ? 'selected' : '';
    return b;
  }));
  updateHeading();
  const tasks = snapshot.tasks.filter(t => t.sessionId === selected);
  if (!tasks.length) {
    const empty = document.createElement('p'); empty.className = 'empty';
    empty.textContent = '还没有消息。先在左侧新建会话，或在下方直接输入问题。';
    $('tasks').replaceChildren(empty);
  } else {
    $('tasks').replaceChildren(...tasks.map(taskNode));
  }
  const box = $('tasks');
  if (box.scrollHeight > box.clientHeight) box.scrollTop = box.scrollHeight;
  if (!$('phone').hidden) renderPhoneTasks();
}
async function refresh() { snapshot = await api('snapshot'); render(); }
async function watch(controller) {
  while (!controller.signal.aborted) {
    try {
      const response = await fetch('/v1/events', { headers: { authorization: 'Bearer ' + token }, signal: controller.signal });
      if (!response.ok) throw new Error('连接失败');
      $('connection').textContent = '已连接本机';
      $('connection').classList.add('live');
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary;
          while ((boundary = buffer.indexOf("\n\n")) >= 0) {
            const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
            const line = frame.split("\n").find(l => l.startsWith('data: '));
            if (line) { const data = JSON.parse(line.slice(6)); if (data.sessions) snapshot = data; else if (data.task) { const i = snapshot.tasks.findIndex(t => t.id === data.task.id); if (i >= 0) snapshot.tasks[i] = data.task; else snapshot.tasks.push(data.task); } render(); }
          }
        }
      } finally { reader.releaseLock(); }
    } catch(e) { if (!controller.signal.aborted) { $('connection').textContent = '重新连接中'; $('connection').classList.remove('live'); } }
    if (!controller.signal.aborted) await new Promise(resolve => setTimeout(resolve, 1500));
  }
}
$('login-form').onsubmit = async event => {
  event.preventDefault(); token = $('token').value;
  try { clearError(); await refresh(); $('token').value = ''; $('login').hidden = true; $('workspace').hidden = false; $('connection').textContent = '已连接本机'; $('connection').classList.add('live'); stream?.abort(); stream = new AbortController(); void watch(stream); }
  catch(e) { alert('连接失败：' + e.message); token = ''; }
};
$('disconnect').onclick = () => { stream?.abort(); token = ''; snapshot = { sessions: [], tasks: [] }; selected = undefined; render(); $('memories').replaceChildren(); $('workspace').hidden = true; $('login').hidden = false; $('connection').textContent = '未连接'; $('connection').classList.remove('live'); };
$('scope').onchange = () => { showChat(); render(); };
async function newSession() { const s = await api('sessions', { workspaceId: $('scope').value.trim(), title: '新会话 ' + (snapshot.sessions.length + 1) }); selected = s.id; await refresh(); }
$('new-session').onclick = () => { showChat(); newSession().catch(error); };
let activePanel = 'chat';
function updateHeading() {
  const titles = { memory: '共享记忆', plugins: '插件', phone: '手机控制' };
  const session = snapshot.sessions.find(s => s.id === selected);
  $('heading').textContent = activePanel === 'chat' ? session?.title ?? '会话' : titles[activePanel] ?? '会话';
  $('subheading').textContent = activePanel === 'chat'
    ? (session ? '工作区 ' + session.workspaceId + ' · ' + snapshot.tasks.filter(t => t.sessionId === session.id).length + ' 条消息' : '选择或新建一个会话开始对话')
    : activePanel === 'memory' ? '本机与手机共享的长期记忆' : activePanel === 'plugins' ? '插件只提供显式声明的只读动作' : '通过配对凭据控制已连接的手机';
}
function showPanel(name) {
  activePanel = name;
  $('memory').hidden = name !== 'memory';
  $('plugins').hidden = name !== 'plugins';
  $('phone').hidden = name !== 'phone';
  $('tasks').hidden = name !== 'chat';
  $('composer').hidden = name !== 'chat';
  updateHeading();
}
function showChat() { showPanel('chat'); clearError(); }
$('composer').onsubmit = async event => {
  event.preventDefault(); const prompt = $('prompt').value; if (!prompt.trim()) return;
  const submit = event.submitter; if (submit) submit.disabled = true; clearError();
  try { if (!selected) await newSession(); await api('tasks', { sessionId: selected, workspaceId: $('scope').value.trim(), title: prompt.slice(0, 80), prompt, action: 'model.chat' }); $('prompt').value = ''; await refresh(); } catch(e) { error(e); } finally { if (submit) submit.disabled = false; }
};
$('prompt').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); $('composer').requestSubmit(); }
});
$('phone-status').onclick = async () => { try { clearError(); if (!selected) await newSession(); await api('tasks', { sessionId: selected, workspaceId: $('scope').value.trim(), title: '读取手机无障碍状态', action: 'phone.status' }); await refresh(); } catch(e) { error(e); } };

async function renderMemories() {
  const records = await api('memory/list', { workspace: $('scope').value.trim() });
  const cards = records.filter(m => !m.deleted).map(m => {
    const node = document.createElement('article');
    const text = document.createElement('p'); text.textContent = m.content; node.append(text);
    const variants = records.filter(r => r.entityId === m.entityId);
    const row = document.createElement('div'); row.className = 'row';
    if (variants.length > 1) {
      const warning = document.createElement('span'); warning.className = 'status risk-write'; warning.textContent = '存在 ' + variants.length + ' 个并发版本，请确认后合并';
      row.append(warning);
    }
    const edit = document.createElement('textarea'); edit.value = m.content; edit.maxLength = 20000; edit.hidden = true; edit.setAttribute('aria-label', '编辑记忆'); node.append(edit);
    row.append(button('编辑', () => { edit.hidden = !edit.hidden; if (!edit.hidden) edit.focus(); }));
    row.append(button('保存修改', async () => {
      if (edit.hidden) { edit.hidden = false; edit.focus(); return; }
      if (!edit.value.trim()) throw new Error('记忆内容不能为空');
      await api('memory/write', { workspace: m.workspace, entityId: m.entityId, parents: [m.changeId], content: edit.value }); await renderMemories();
    }));
    if (variants.length > 1) row.append(button('合并为此内容', async () => {
      if (!confirm('将这些并发版本合并为当前内容？原始版本仍保留在历史中。')) return;
      await api('memory/write', { workspace: m.workspace, entityId: m.entityId, parents: variants.map(v => v.changeId), content: edit.hidden ? m.content : edit.value }); await renderMemories();
    }));
    row.append(button('删除', async () => { if (!confirm('删除这条记忆？')) return; await api('memory/write', { workspace: m.workspace, entityId: m.entityId, parents: [m.changeId], content: '', deleted: true }); await renderMemories(); }));
    node.append(row);
    return node;
  });
  $('memories').replaceChildren(...cards);
}
$('memory-tab').onclick = () => { showPanel('memory'); renderMemories().catch(error); };
$('memory-form').onsubmit = async event => { event.preventDefault(); try { await api('memory/write', { workspace: $('scope').value.trim(), content: $('memory-content').value }); $('memory-content').value = ''; await renderMemories(); } catch(e) { error(e); } };
$('phone-sync').onclick = async () => {
  const state = $('sync-state'); state.textContent = '正在同步…';
  try { const result = await api('phone/sync', {}); state.textContent = '已同步，拉取游标 ' + result.pull + '，推送游标 ' + result.push; await renderMemories(); }
  catch(e) { state.textContent = ''; error(e); }
};

// ------------------------------------------------------------------ plugins
async function renderPlugins() {
  const plugins = await api('plugins');
  $('plugin-note').textContent = plugins.length ? '默认只加载只读插件；调用在独立子进程里执行，超时会被终止。' : '还没有已注册的插件。';
  $('plugin-list').replaceChildren(...plugins.map(plugin => {
    const node = document.createElement('article'); node.className = 'task';
    const head = document.createElement('div'); head.className = 'card-head';
    const title = document.createElement('p'); title.textContent = plugin.name + '（' + plugin.id + '）';
    head.append(title); node.append(head);
    const output = document.createElement('pre'); output.className = 'result'; output.hidden = true; node.append(output);
    for (const action of plugin.actions) {
      const row = document.createElement('div'); row.className = 'row';
      row.append(riskBadge(action.risk));
      row.append(button('运行 ' + action.id, async () => {
        output.hidden = false; output.textContent = '运行中…';
        try { output.textContent = JSON.stringify(await api('plugins/run', { pluginId: plugin.id, actionId: action.id, input: {} }), null, 2); }
        catch (e) { output.textContent = '失败：' + e.message; }
      }));
      node.append(row);
    }
    return node;
  }));
}
$('plugins-tab').onclick = () => { showPanel('plugins'); renderPlugins().catch(error); };

// -------------------------------------------------------------------- phone
let phoneActionTable;
function field(label, input) {
  const wrap = document.createElement('label');
  wrap.className = input.type === 'checkbox' ? 'field checkbox' : 'field';
  const name = document.createElement('span'); name.textContent = label;
  wrap.append(name, input); return wrap;
}
function numberInput(value) {
  const input = document.createElement('input'); input.type = 'number'; input.inputMode = 'numeric';
  input.min = '0'; input.step = '1'; input.value = String(value); return input;
}
function textInput(value = '', max = 4000) {
  const input = document.createElement('input'); input.type = 'text'; input.value = value; input.maxLength = max; return input;
}
function checkbox() { const input = document.createElement('input'); input.type = 'checkbox'; return input; }
async function submitPhone(action, params) {
  if (!selected) await newSession();
  await api('tasks', { sessionId: selected, workspaceId: $('scope').value.trim(), title: phoneActionTable[action]?.label ?? action, action, params });
  await refresh();
}
function phoneActionCard(action, spec) {
  const card = document.createElement('article'); card.className = 'task';
  const head = document.createElement('div'); head.className = 'card-head';
  const name = document.createElement('p'); name.textContent = spec.label;
  head.append(name, riskBadge(spec.risk));
  card.append(head);
  const fields = {};
  const body = document.createElement('div'); body.className = 'fields';
  const add = (key, label, input) => { fields[key] = input; body.append(field(label, input)); };
  switch (action) {
    case 'phone.tree': add('text', '包含界面上可见文字', checkbox()); break;
    case 'phone.screenshot': add('excludeBall', '隐藏悬浮窗后截图', checkbox()); break;
    case 'phone.tap': add('x', 'X 坐标', numberInput(540)); add('y', 'Y 坐标', numberInput(1200)); break;
    case 'phone.swipe':
      add('x1', '起点 X', numberInput(540)); add('y1', '起点 Y', numberInput(2000));
      add('x2', '终点 X', numberInput(540)); add('y2', '终点 Y', numberInput(600));
      add('ms', '时长（毫秒）', numberInput(300)); break;
    case 'phone.key': {
      const select = document.createElement('select');
      for (const [value, text] of [['back', '返回'], ['home', '主页'], ['recents', '最近任务'], ['notifications', '通知栏'], ['lock', '锁屏']]) {
        const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option);
      }
      add('name', '按键', select); break;
    }
    case 'phone.type': add('text', '文字', textInput('', 4000)); break;
    case 'phone.click': add('label', '文字', textInput('', 200)); break;
    case 'phone.launch': add('what', '应用包名', textInput('', 200)); break;
  }
  card.append(body);
  const note = document.createElement('p'); note.className = 'result'; note.hidden = true;
  card.append(button('执行', async () => {
    const params = {};
    for (const [key, input] of Object.entries(fields)) {
      params[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    }
    await submitPhone(action, params);
    note.hidden = false;
    note.textContent = spec.risk === 'read' ? '已提交，结果在下方' : '已提交，需要在电脑和手机上各确认一次';
  }), note);
  return card;
}
async function renderPhone() {
  if (!phoneActionTable) phoneActionTable = await api('phone/actions');
  const order = [['读取', ['phone.status', 'phone.tree', 'phone.screenshot']],
    ['操作', ['phone.tap', 'phone.swipe', 'phone.key', 'phone.type', 'phone.click']],
    ['离开当前界面', ['phone.launch']]];
  const sections = [];
  for (const [title, actions] of order) {
    const heading = document.createElement('h2'); heading.textContent = title;
    sections.push(heading, ...actions.filter(action => phoneActionTable[action]).map(action => phoneActionCard(action, phoneActionTable[action])));
  }
  $('phone-controls').replaceChildren(...sections);
  $('phone-note').textContent = '写操作会在手机弹出确认框；取消任务会同时关闭那个确认框。';
  renderPhoneTasks();
}
function renderPhoneTasks() {
  const tasks = snapshot.tasks.filter(t => typeof t.action === 'string' && t.action.startsWith('phone.')).slice(-8).reverse();
  $('phone-tasks').replaceChildren(...tasks.map(taskNode));
}
$('phone-tab').onclick = () => { showPanel('phone'); renderPhone().catch(error); };
