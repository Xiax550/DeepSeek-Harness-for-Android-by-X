const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const base = process.env.DHA_CHARACTER_PREVIEW || 'http://127.0.0.1:18767/';

(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  try {
    const results = [];
    for (const fallback of [false, true]) {
      const page = await browser.newPage();
      if (fallback) await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return /^webgl/.test(type) ? null : get.call(this, type, ...args);
        };
      });
      await page.goto(base + 'ball-web/composer.html');
      await page.locator('#bar.figure-ready').waitFor();
      const metrics = await page.evaluate(async () => {
        dispatchEvent(new Event('pagehide'));
        const rig = await SkeletalCharacter.create(new URL('./reference/', location.href));
        const root = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        const copy = document.createElement('canvas'); copy.width = copy.height = 768;
        const ctx = copy.getContext('2d');
        function pixels(gazeX) {
          rig.draw(root, null, { sit: 1, sleep: 1, gazeX, expression: 'pout', t: 0 });
          ctx.clearRect(0, 0, 768, 768);
          for (const canvas of root.querySelectorAll('canvas')) {
            ctx.globalAlpha = Number(canvas.style.opacity || 1); ctx.drawImage(canvas, 0, 0);
          }
          return ctx.getImageData(0, 0, 768, 768).data;
        }
        const left = pixels(-.65), right = pixels(.65);
        let headDelta = 0, bodyDelta = 0;
        for (let y = 420; y < 740; y++) for (let x = 70; x < 700; x++) {
          const p = (y * 768 + x) * 4;
          const delta = Math.abs(left[p] - right[p]) + Math.abs(left[p + 3] - right[p + 3]);
          if (x < 360) headDelta += delta;
          if (x > 490) bodyDelta += delta;
        }
        rig.dispose(); return { headDelta, bodyDelta };
      });
      assert.ok(metrics.headDelta > 10000, 'left/right looking must change actual rendered pixels');
      assert.ok(metrics.bodyDelta < 500 && metrics.bodyDelta < metrics.headDelta * .002,
        'body stays fixed, allowing only triangle-edge antialias noise: ' + JSON.stringify(metrics));
      results.push({ fallback, ...metrics }); await page.close();
    }
    fs.writeFileSync('build/character-wake-pixels.json', JSON.stringify({ passed: true, results }, null, 2));
    console.log(JSON.stringify({ passed: true, results }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
