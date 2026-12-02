const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  try {
    for (const fallback of [false, true]) {
      const page = await browser.newPage();
      if (fallback) await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          return /^webgl/.test(kind) ? null : get.call(this, kind, ...args);
        };
      });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install();
      await page.goto((process.env.DHA_CHARACTER_PREVIEW || 'http://127.0.0.1:18767/') + 'ball-web/composer.html?preview=240');
      await page.locator('#bar.figure-ready').waitFor();
      const state = () => page.evaluate(() => BallUI.restInfo());
      await page.evaluate(() => BallUI.idleStage(1));
      await page.clock.runFor(2000);
      await page.evaluate(() => BallUI.idleStage(2));
      await page.clock.runFor(6000);
      assert.equal((await state()).yawning, true);
      await page.evaluate(() => BallUI.idleStage(3));
      await page.clock.runFor(700);
      assert.equal((await state()).yawning, true, 'early sleep does not cut off the yawn');
      assert.equal((await state()).sleep, 0, 'remain seated throughout the yawn');
      await page.clock.runFor(1000);
      assert.equal((await state()).yawning, false);
      assert.equal(await page.evaluate(() => BallUI.characterInfo().expression), 'neutral',
        'the mouth closes after yawning instead of reopening at the boundary');
      await page.clock.runFor(5400);
      assert.equal((await state()).sleep, 1);
      await page.evaluate(() => BallUI.pointer('drop'));
      await page.clock.runFor(11000);
      await page.evaluate(() => BallUI.idleStage(3));
      await page.clock.runFor(2500);
      assert.equal((await state()).yawning, true, 'skipped idle stages still include a seated yawn');
      assert.equal((await state()).amount, 1);
      assert.equal((await state()).sleep, 0);
      await page.evaluate(() => BallUI.pointer('down'));
      assert.equal((await state()).yawning, false, 'interaction cancels pending sleep');
      await page.clock.runFor(12000);
      assert.equal((await state()).sleep, 0);
      assert.equal((await state()).amount, 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS seated yawn, early sleep, skipped stages, and interaction cancellation in both renderers');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
