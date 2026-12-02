const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  const directory = 'build/test-artifacts/run-face-blend'; fs.mkdirSync(directory, { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:18767/ball-web/composer.html?preview=300');
    await page.locator('#bar.figure-ready').waitFor();
    const result = await page.evaluate(async () => {
      dispatchEvent(new Event('pagehide'));
      const rig = await SkeletalCharacter.create(new URL('./reference/', location.href));
      const root = document.querySelector('#figureRoot');
      const results = [];
      const sheet = document.createElement('div');
      sheet.style.cssText = 'display:grid;grid-template-columns:repeat(3,280px);background:#e3e7ec;gap:8px';
      for (const sleep of [0, 1]) {
        function frame(mix, gaze = 0) {
          rig.draw(root, null, { t: 0, sit: 1, sleep, expression: 'sleepy', previousExpression: 'pout', expressionMix: mix, gazeX: gaze });
          const canvas = root.querySelectorAll('canvas')[1];
          return canvas.getContext('2d').getImageData(0, 0, 768, 768).data;
        }
        const a = frame(0), b = frame(1), half = frame(.5);
        let error = 0, count = 0, changed = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (a[i + 3] < 250 || b[i + 3] < 250) continue;
          for (let c = 0; c < 3; c++) {
            error += Math.abs(half[i+c] - (a[i+c] + b[i+c]) / 2); count++;
            if (Math.abs(a[i+c] - b[i+c]) > 15) changed++;
          }
        }
        for (const gaze of [-1, 0, 1]) {
          frame(1, gaze);
          const copy = document.createElement('canvas'); copy.width = copy.height = 768;
          copy.style.cssText = 'width:280px;height:280px';
          copy.getContext('2d').drawImage(root.querySelectorAll('canvas')[1], 0, 0);
          sheet.appendChild(copy);
        }
        results.push({ sleep, meanError: error / count, changed });
      }
      rig.dispose(); document.body.replaceChildren(sheet); return results;
    });
    for (const item of result) { assert.ok(item.changed > 10); assert.ok(item.meanError < 1, JSON.stringify(item)); }
    assert.deepEqual(errors, []);
    await page.screenshot({ path: directory + '/faces.png' });
    fs.writeFileSync(directory + '/result.json', JSON.stringify(result, null, 2));
    fs.writeFileSync(directory + '/.complete', '');
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
