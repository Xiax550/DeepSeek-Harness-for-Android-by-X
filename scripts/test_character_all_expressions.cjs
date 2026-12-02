const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const directory = 'build/test-artifacts/run-all-expressions'; fs.mkdirSync(directory, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  try {
    for (const fallback of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      if (fallback) await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...args) { return /^webgl/.test(type) ? null : get.call(this, type, ...args); }; });
      await page.goto('http://127.0.0.1:18767/ball-web/composer.html?preview=300');
      await page.locator('#bar.figure-ready').waitFor();
      const report = await page.evaluate(async () => {
        dispatchEvent(new Event('pagehide'));
        const rig = await SkeletalCharacter.create(new URL('./reference/', location.href));
        const root = document.querySelector('#figureRoot'), sheet = document.createElement('div');
        sheet.style.cssText = 'display:grid;grid-template-columns:repeat(7,190px);gap:8px;background:#e3e7ec;color:#111';
        const names = ['neutral', ...Object.keys(REFERENCE_MODEL.expressions['stand-front'])];
        const reports = [];
        for (const pose of ['stand-front','sit-front','sleep-front']) for (const expression of names) {
          rig.draw(root, null, { t: 0, sit: pose !== 'stand-front' ? 1 : 0, sleep: pose === 'sleep-front' ? 1 : 0, expression, previousExpression: expression, expressionMix: 1 });
          const box = document.createElement('div'), canvas = document.createElement('canvas'); canvas.width = canvas.height = 768;
          canvas.style.cssText = 'width:190px;height:190px'; const ctx = canvas.getContext('2d');
          for (const source of root.querySelectorAll('canvas')) if (getComputedStyle(source).display !== 'none' && source.style.opacity !== '0') ctx.drawImage(source, 0, 0);
          const pixels = ctx.getImageData(0,0,768,768).data; let visible = 0;
          for (let i=3;i<pixels.length;i+=4) if(pixels[i]>100) visible++;
          const label = document.createElement('div'); label.textContent = pose + ' / ' + expression;
          box.append(canvas,label); sheet.append(box); reports.push({pose,expression,visible});
        }
        rig.dispose(); document.body.replaceChildren(sheet); return reports;
      });
      assert.deepEqual(errors, []); assert.ok(report.every(r => r.visible > 10000));
      await page.screenshot({path: directory + '/' + (fallback ? 'canvas' : 'webgl') + '.png',fullPage:true});
      fs.writeFileSync(directory + '/' + fallback + '.json', JSON.stringify(report,null,2));
      console.log((fallback ? 'Canvas' : 'WebGL') + ': ' + report.length + ' expression/pose combinations');
      await page.close();
    }
    fs.writeFileSync(directory+'/.complete','');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
