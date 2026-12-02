const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
let host, store, main, pet;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// DHA_DESKTOP_SHOT=1 renders both windows to data/ui-shot/ and quits; it drives
// one real chat turn so the captured console shows a finished conversation.
async function capture() {
  const dir = path.join(__dirname, '..', '..', 'data', 'ui-shot');
  fs.mkdirSync(dir, { recursive: true });
  await wait(1200);
  try {
    await main.webContents.executeJavaScript("document.getElementById('new-session').click(); true");
    await wait(900);
    await main.webContents.executeJavaScript("document.getElementById('prompt').value='用一句话介绍你自己'; document.querySelector('#composer button.send').click(); true");
    for (let i = 0; i < 60; i++) {
      if (host.engine.snapshot().tasks.some(task => task.status === 'done')) break;
      await wait(500);
    }
    await wait(800);
  } catch (error) { console.error('[shot] chat setup failed: ' + error.message); }
  await wait(600);
  fs.writeFileSync(path.join(dir, 'console.png'), (await main.webContents.capturePage()).toPNG());
  await main.webContents.executeJavaScript("document.documentElement.dataset.theme='dark'; true");
  await wait(500);
  fs.writeFileSync(path.join(dir, 'console-dark.png'), (await main.webContents.capturePage()).toPNG());
  for (const [state, file] of [['working', 'pet-working.png'], ['waiting', 'pet-waiting.png'], ['idle', 'pet.png']]) {
    pet.webContents.send('dha-pet-state', state);
    await wait(700);
    fs.writeFileSync(path.join(dir, file), (await pet.webContents.capturePage()).toPNG());
  }
  console.log('DHA_DESKTOP_SHOT_OK ' + dir);
}

app.whenReady().then(async () => {
  const { createHost } = await import('../host/src/server.mjs');
  const { Store } = await import('../core/src/store.mjs');
  const { ModelClient } = await import('../host/src/model.mjs');
  const { loadModelConfig, describeModel } = await import('../host/src/config.mjs');
  const { AndroidBridge } = await import('../android-bridge/src/bridge.mjs');
  const { HarnessMemory } = await import('../android-bridge/src/harness-memory.mjs');
  store = new Store(path.join(app.getPath('userData'), 'dha.sqlite'));
  const modelConfig = loadModelConfig();
  const model = modelConfig ? new ModelClient(modelConfig) : undefined;
  const phone = process.env.DHA_PHONE_URL ? new AndroidBridge({ baseUrl: process.env.DHA_PHONE_URL, token: process.env.DHA_PHONE_TOKEN }) : undefined;
  const phoneMemory = process.env.DHA_PHONE_MEMORY_URL ? new HarnessMemory({ baseUrl: process.env.DHA_PHONE_MEMORY_URL, token: process.env.DHA_PHONE_MEMORY_TOKEN }) : undefined;
  host = createHost({ store, model, phone, phoneMemory, phoneId: process.env.DHA_PHONE_ID, syncIntervalMs: phoneMemory ? Number(process.env.DHA_SYNC_MINUTES ?? 10) * 60000 : 0 });
  const url = await host.listen(0);
  console.log('DHA desktop host: ' + url + '\n' + describeModel(modelConfig));
  main = new BrowserWindow({ width: 1120, height: 820, minWidth: 420, minHeight: 500, title: 'DHA 2.0', backgroundColor: '#f3f4fb', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  main.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== url) event.preventDefault(); });
  ipcMain.handle('dha-local-token', event => { if (event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame) throw new Error('Denied'); return host.token; });
  ipcMain.on('dha-open-chat', event => { if (pet && event.sender === pet.webContents) { main.show(); main.focus(); } });
  const area = screen.getPrimaryDisplay().workArea;
  pet = new BrowserWindow({ x: area.x + area.width - 216, y: area.y + area.height - 272, width: 200, height: 250, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, webPreferences: { preload: path.join(__dirname, 'pet-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  pet.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  pet.webContents.on('will-navigate', event => event.preventDefault());
  const publish = () => {
    if (!pet || pet.isDestroyed()) return;
    const tasks = host.engine.snapshot().tasks;
    const state = tasks.some(t => t.status === 'waiting_approval') ? 'waiting' : tasks.some(t => t.status === 'running') ? 'working' : 'idle';
    pet.webContents.send('dha-pet-state', state);
  };
  host.engine.on('event', publish);
  pet.on('closed', () => { host.engine.off('event', publish); pet = null; });
  await pet.loadFile(path.join(__dirname, 'pet.html')); publish();
  await main.loadURL(url);
  if (process.env.DHA_DESKTOP_SHOT === '1') {
    await capture();
    app.quit();
    return;
  }
  if (process.env.DHA_DESKTOP_SMOKE === '1') {
    console.log('DHA_DESKTOP_READY');
    setTimeout(() => app.quit(), 2000);
  }
  main.on('closed', () => { if (pet) pet.close(); });
}).catch(error => { console.error(error); app.quit(); });
app.on('window-all-closed', () => app.quit());
let stopping = false;
app.on('before-quit', event => {
  if (host && !stopping) { event.preventDefault(); stopping = true; host.close().finally(() => { store.close(); app.quit(); }); }
});
