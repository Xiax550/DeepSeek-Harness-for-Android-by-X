/**
 * Renders the desktop UI in Electron, signs in with the host token, opens the
 * plugin and phone panels and writes screenshots. Run with:
 *   npx electron scripts/ui-shot.cjs
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const { createHost } = await import('../packages/host/src/server.mjs');
  const { Store } = await import('../packages/core/src/store.mjs');
  const out = path.join(__dirname, '..', 'data', 'ui-shot');
  mkdirSync(out, { recursive: true });
  const store = new Store(path.join(app.getPath('userData'), 'ui-shot.sqlite'));
  const host = createHost({ store, demo: true });
  const url = await host.listen(0);
  const window = new BrowserWindow({ width: 1240, height: 900, show: false });
  try {
    await window.loadURL(url);
    await window.webContents.executeJavaScript(
      `document.getElementById('token').value = ${JSON.stringify(host.token)}; document.getElementById('login-form').requestSubmit(); true;`);
    await pause(900);
    const shot = async name => {
      try { await window.webContents.executeJavaScript('window.scrollTo(0, 0); true;'); } catch {}
      await pause(150);
      const image = await window.webContents.capturePage();
      writeFileSync(path.join(out, name + '.png'), image.toPNG());
    };
    await shot('chat');
    await window.webContents.executeJavaScript(`document.getElementById('plugins-tab').click(); true;`);
    await pause(700);
    await shot('plugins');
    await window.webContents.executeJavaScript(`document.getElementById('phone-tab').click(); true;`);
    await pause(900);
    await shot('phone');
    const dom = await window.webContents.executeJavaScript(`({
      plugins: document.querySelectorAll('#plugin-list article').length,
      phoneCards: document.querySelectorAll('#phone-controls article').length,
      headings: [...document.querySelectorAll('#phone-controls h2')].map(n => n.textContent),
      risks: [...document.querySelectorAll('#phone-controls .status')].map(n => n.textContent),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    })`);
    console.log('UI_DOM ' + JSON.stringify(dom));
    console.log('UI_SHOTS ' + out);
  } finally {
    await host.close();
    store.close();
    app.exit(0);
  }
}).catch(error => { console.error(error); app.quit(); });
