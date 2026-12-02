const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const dir = path.resolve(__dirname, '../build', process.argv[2] || 'device-sp20');
async function sheet(filename, frames, crop, columns) {
  const width = crop.width;
  const height = crop.height + 48;
  const layers = [];
  for (let i = 0; i < frames.length; i++) {
    const [name, label] = frames[i];
    const left = (i % columns) * width;
    const top = Math.floor(i / columns) * height;
    layers.push({ input: await sharp(path.join(dir, name + '.png')).extract(crop).png().toBuffer(), left, top: top + 48 });
    const svg = `<svg width="${width}" height="48"><rect width="100%" height="100%" fill="white"/><text x="12" y="31" font-family="Microsoft YaHei, sans-serif" font-size="20" fill="#202020">${label}</text></svg>`;
    layers.push({ input: Buffer.from(svg), left, top });
  }
  await sharp({ create: { width: width * columns, height: height * Math.ceil(frames.length / columns), channels: 3, background: '#ffffff' } }).composite(layers).png().toFile(path.join(dir, filename));
}
(async () => {
  if (!JSON.parse(fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8')).passed) throw new Error('Device evidence failed');
  await sheet('surfaces-contact.png', [
    ['input-transparent', '\u8f93\u5165\u680f\uff1a\u900f\u660e'],
    ['think-transparent', '\u601d\u8003\u63d0\u793a\uff1a\u900f\u660e'],
    ['work-transparent', '\u6267\u884c\u63d0\u793a\uff1a\u900f\u660e'],
    ['result-unchanged', '\u7ed3\u679c\u80cc\u666f\uff1a\u4fdd\u6301\u539f\u6837'],
  ], { left: 0, top: 1110, width: 940, height: 380 }, 1);
  await sheet('wake-sequence-contact.png', [
    ['sleeping', '\u7761\u7720'], ['wake-00100', '\u70b9\u51fb\u9192\u6765'],
    ['wake-02200', '\u6162\u6162\u5750\u8d77'], ['wake-04600', '\u7f13\u6162\u8d77\u8eab'],
    ['wake-08200', '\u4f38\u61d2\u8170'], ['wake-10600', '\u6062\u590d\u6b63\u5e38'],
  ], { left: 10, top: 1200, width: 210, height: 400 }, 3);
  console.log('Created contact sheets from unchanged real-device screenshot crops.');
})().catch(error => { console.error(error); process.exitCode = 1; });
