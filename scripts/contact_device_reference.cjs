const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const directory = path.resolve(process.argv[2] || 'build/device-reference-20261103');
const frames = ['standing-new-reference', 'sitting-1900', 'sleeping'];

(async () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(directory, 'evidence.json'), 'utf8'));
  if (!evidence.passed) throw new Error('Cannot present failed device verification as passed');
  const layers = [];
  for (const [index, frame] of frames.entries()) {
    // Fixed native-screen crop: no character repainting or synthetic frames.
    const file = path.join(directory, frame + '.png');
    const size = await sharp(file).metadata();
    if (size.width !== 1080 || size.height !== 2392) throw new Error('Recheck crop for this phone resolution');
    layers.push({ input: await sharp(file).extract({ left: 60, top: 1420, width: 190, height: 220 })
      .png().toBuffer(), left: index * 190, top: 0 });
  }
  await sharp({ create: { width: 570, height: 220, channels: 3, background: '#ffffff' } })
    .composite(layers).png().toFile(path.join(directory, 'standing-sitting-sleeping.png'));
  console.log('Saved unchanged native screenshot crops: standing, seated, prone sleeping.');
})().catch(error => { console.error(error); process.exitCode = 1; });
