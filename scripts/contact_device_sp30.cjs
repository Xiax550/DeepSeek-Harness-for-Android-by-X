const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const dir = path.resolve(__dirname, '../build/device-sp30');

(async () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8'));
  if (!evidence.passed) throw new Error('Device verification failed');
  const frames = ['drowsy', 'sleeping', 'sleeping-breath', 'wake-03250', 'wake-04150',
    'wake-07000', 'wake-10000', 'wake-12800'];
  const layers = [];
  for (let i = 0; i < frames.length; i++) {
    layers.push({ input: await sharp(path.join(dir, frames[i] + '.png'))
      .extract({ left: 10, top: 1200, width: 210, height: 400 }).png().toBuffer(),
      left: i % 4 * 210, top: Math.floor(i / 4) * 400 });
  }
  await sharp({ create: { width: 840, height: 800, channels: 3, background: '#ffffff' } })
    .composite(layers).png().toFile(path.join(dir, 'wake-sequence-contact.png'));
  console.log('Created unchanged device screenshot crops, in chronological order.');
})().catch(error => { console.error(error); process.exitCode = 1; });
