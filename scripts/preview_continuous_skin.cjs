const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    await page.goto('http://127.0.0.1:18767/ball-web/composer.html');
    await page.locator('#bar.figure-ready').waitFor();
    await page.evaluate(async () => {
      dispatchEvent(new Event('pagehide'));
      const model = DHA_SKELETON;
      model.parts = [{ name: 'skin', bone: 'hips', file: model.mesh.file,
        rect: [0, 0, ...model.sourceSize], z: 0 }];
      const rig = await SkeletalCharacter.create(new URL('./reference/', location.href));
      const root = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      document.body.innerHTML = '<main style="display:flex;flex-wrap:wrap;background:#e4e9ef;width:1200px"></main>';
      for (const sleep of [0, .1, .25, .4, .55, .7, .85, 1]) {
        rig.draw(root, null, { sit: 1, sleep, t: 0, expression: 'pout' });
        const copy = document.createElement('canvas'); copy.width = copy.height = 768;
        const ctx = copy.getContext('2d');
        for (const canvas of root.querySelectorAll('canvas')) {
          ctx.globalAlpha = Number(canvas.style.opacity || 1); ctx.drawImage(canvas, 0, 0);
        }
        const item = document.createElement('div'); item.style.cssText = 'width:200px;text-align:center;font:14px sans-serif';
        const img = new Image(); img.src = copy.toDataURL(); img.width = img.height = 200;
        item.append(img, document.createTextNode(String(sleep))); document.querySelector('main').append(item);
      }
    });
    await page.screenshot({ path: 'build/continuous-skin-evaluation.png' });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
