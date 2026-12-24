// Writes Radar's PNG icons (web/icons/icon-192.png, icon-512.png, icon-maskable-512.png) from the same drawing as
// web/icons/icon.svg, with no dependency: each pixel is the shapes' colour, 4x4 supersampled, then deflated by zlib.
//   node tools/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT = join(import.meta.dirname, '..', 'web', 'icons');
const hex = (h, a = 1) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];

// The drawing in a 512 box, back to front; each shape answers whether (x, y) is inside it.
function shapes(maskable) {
  const k = maskable ? 0.78 : 1; // a maskable icon keeps its drawing in the central safe zone
  const C = 256;
  const s = (v) => C + (v - C) * k;
  const r = (v) => v * k;
  const dist = (x, y, cx, cy) => Math.hypot(x - cx, y - cy);
  const ring = (rad, w) => (x, y) => Math.abs(dist(x, y, s(256), s(256)) - r(rad)) <= r(w) / 2;
  return [
    [hex('#0a1e4d'), (x, y) => {
      if (maskable) return true;
      const R = 112;
      const qx = Math.max(R - x, 0, x - (512 - R));
      const qy = Math.max(R - y, 0, y - (512 - R));
      return Math.hypot(qx, qy) <= R;
    }],
    [hex('#0a1a44'), (x, y) => dist(x, y, s(256), s(256)) <= r(196)],
    [hex('#2c4a8f'), ring(196, 8)],
    [hex('#2c4a8f'), ring(130, 8)],
    [hex('#2c4a8f'), ring(64, 8)],
    [hex('#4d8bff', 0.45), (x, y) => {
      // the sweep: from straight up, 45 degrees clockwise
      const dx = x - s(256), dy = y - s(256);
      if (Math.hypot(dx, dy) > r(196)) return false;
      const a = Math.atan2(dx, -dy);
      return a >= 0 && a <= Math.PI / 4;
    }],
    [hex('#7fb0ff'), (x, y) => Math.abs(x - s(256)) <= r(5) && y <= s(256) && y >= s(60)],
    [hex('#ffb400'), (x, y) => dist(x, y, s(340), s(180)) <= r(20)],
  ];
}

function render(size, maskable) {
  const list = shapes(maskable);
  const px = Buffer.alloc(size * (size * 4 + 1));
  const SS = 4;
  for (let y = 0; y < size; y++) {
    px[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const X = ((x + (sx + 0.5) / SS) * 512) / size;
          const Y = ((y + (sy + 0.5) / SS) * 512) / size;
          let c = [0, 0, 0, 0];
          for (const [col, inside] of list) {
            if (!inside(X, Y)) continue;
            const a = col[3];
            c = [c[0] * (1 - a) + col[0] * a, c[1] * (1 - a) + col[1] * a, c[2] * (1 - a) + col[2] * a, Math.max(c[3], 1)];
          }
          R += c[0] * c[3]; G += c[1] * c[3]; B += c[2] * c[3]; A += c[3];
        }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const n = SS * SS;
      px[o] = A ? Math.round(R / A) : 0;
      px[o + 1] = A ? Math.round(G / A) : 0;
      px[o + 2] = A ? Math.round(B / A) : 0;
      px[o + 3] = Math.round((A / n) * 255);
    }
  }
  return png(size, size, deflateSync(px, { level: 9 }));
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, idat) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

for (const [name, size, maskable] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true]]) {
  writeFileSync(join(OUT, name), render(size, maskable));
  console.log(`wrote web/icons/${name}`);
}

// The desktop shortcut's icon (install.ps1): an ICO holding one 256 px PNG, which Windows reads since Vista.
const png256 = render(256, false);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(0, 0); // reserved
ico.writeUInt16LE(1, 2); // type: icon
ico.writeUInt16LE(1, 4); // one image
ico.set([0, 0, 0, 0], 6); // width and height 256 (0), no palette, reserved
ico.writeUInt16LE(1, 10); // colour planes
ico.writeUInt16LE(32, 12); // bits per pixel
ico.writeUInt32LE(png256.length, 14);
ico.writeUInt32LE(22, 18); // the PNG starts after the 6-byte header and the 16-byte entry
writeFileSync(join(OUT, 'radar.ico'), Buffer.concat([ico, png256]));
console.log('wrote web/icons/radar.ico');
