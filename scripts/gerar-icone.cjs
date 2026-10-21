'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const SIZES = Object.freeze([16, 24, 32, 48, 64, 128, 256]);
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
function rounded(x, y, left, top, width, height, radius) {
  const dx = Math.max(left + radius - x, 0, x - left - width + radius);
  const dy = Math.max(top + radius - y, 0, y - top - height + radius);
  return dx * dx + dy * dy <= radius * radius && x >= left && x <= left + width && y >= top && y <= top + height;
}
function sample(x, y) {
  if (!rounded(x, y, .035, .035, .93, .93, .242)) return [0, 0, 0, 0];
  if (!rounded(x, y, .059, .059, .882, .882, .22)) return [87, 64, 38, 255];
  const heights = [.18, .38, .62, .38, .18];
  for (let i = 0; i < 5; i++) {
    const width = .054, center = .25 + .125 * i, height = heights[i];
    if (rounded(x, y, center - width / 2, (1 - height) / 2, width, height, width / 2)) return [245, 163, 78, 255];
  }
  return [Math.round(48 - 20 * y), Math.round(39 - 13 * y), Math.round(25 - 3 * y), 255];
}
function png(size) {
  const scanlines = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sums = [0, 0, 0, 0];
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const color = sample((x + (sx + .5) / 4) / size, (y + (sy + .5) / 4) / size);
      for (let channel = 0; channel < 3; channel++) sums[channel] += color[channel] * color[3] / 255;
      sums[3] += color[3];
    }
    const offset = y * (1 + size * 4) + 1 + x * 4;
    for (let channel = 0; channel < 3; channel++) scanlines[offset + channel] = sums[3] ? Math.round(sums[channel] * 255 / sums[3]) : 0;
    scanlines[offset + 3] = Math.round(sums[3] / 16);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(scanlines, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function createIcon() {
  const images = SIZES.map(png), directory = Buffer.alloc(6 + 16 * SIZES.length);
  directory.writeUInt16LE(1, 2); directory.writeUInt16LE(SIZES.length, 4);
  let offset = directory.length;
  images.forEach((image, index) => {
    const entry = 6 + index * 16, size = SIZES[index];
    directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4); directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(image.length, entry + 8); directory.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([directory, ...images]);
}
async function generateIcon(file = path.join(__dirname, '..', 'build', 'icon.ico')) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const data = createIcon();
  const old = await fs.readFile(file).catch(() => null);
  if (!old?.equals(data)) await fs.writeFile(file, data);
  return { file, bytes: data.length, sizes: SIZES };
}
if (require.main === module) generateIcon().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { SIZES, crc32, png, createIcon, generateIcon };
