const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.DHA_CHARACTER_PREVIEW || 'http://127.0.0.1:18767/';
(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const output = process.env.DHA_CHARACTER_ARTIFACTS || path.resolve(__dirname, '../build/test-artifacts/run-character-plugin-20261109');
  fs.mkdirSync(output, { recursive: true });
  try {
    for (const installed of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 360, height: 300 } });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      if (!installed) await page.route('**/reference/**', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
      await page.goto(base + 'ball-web/composer.html?preview=96');
      await page.waitForFunction(() => !!window.ComposerUI);
      if (installed) await page.locator('#bar.figure-ready').waitFor();
      await page.waitForTimeout(800);
      const state = await page.evaluate(() => {
        const c = document.getElementById('whale');
        const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const portrait = document.getElementById('builtinPortrait');
        return { figure: document.getElementById('bar').classList.contains('figure-ready'), pixels: pixels.some((x, i) => i % 4 === 3 && x > 0), portrait: portrait.complete && portrait.naturalWidth === 256 };
      });
      assert.equal(state.figure, installed);
      if (!installed) assert.ok(state.pixels, 'uninstalled fallback must be visible');
      assert.ok(state.portrait, 'core portrait must load independently of the character plugin');
      if (!installed) await page.screenshot({ path: path.join(output, 'browser-builtin-portrait.png') });
      await page.evaluate(() => ComposerUI.open());
      await page.waitForTimeout(400);
      assert.ok(await page.locator('#field').isVisible(), 'input works with or without plugin');
      await page.evaluate(() => { BallUI.bubble('result', '任务已完成。'.repeat(100)); });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(output, installed ? 'browser-installed.png' : 'browser-fallback.png') });
      assert.deepEqual(errors, []);
      console.log('PASS', installed ? 'installed character, input, result' : 'uninstalled visible fallback, input, result');
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
