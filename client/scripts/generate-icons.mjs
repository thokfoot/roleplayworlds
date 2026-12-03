// Generates PNG app icons for the PWA without any external dependencies.
// Design mirrors public/icon.svg: dark rounded background, violet->indigo
// gradient disc with three white "chat" dots. Full-bleed background keeps it
// maskable-safe on Android and usable as an iOS apple-touch-icon.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public');
mkdirSync(outDir, { recursive: true });

const BG = [0x09, 0x06, 0x12];        // #090612
const GRAD_A = [0xc0, 0x26, 0xd3];    // #c026d3
const GRAD_B = [0x4f, 0x46, 0xe5];    // #4f46e5
const WHITE = [0xff, 0xff, 0xff];

function buildPng(size) {
  const radius = size * 0.44;         // gradient disc
  const dotR = size * 0.05;
  const dotY = size * 0.50;
  const dotXs = [size * 0.50 - size * 0.12, size * 0.50, size * 0.50 + size * 0.12];
  const cx = size / 2;
  const cy = size / 2;

  const stride = 1 + size * 3;        // filter byte + RGB
  const raw = Buffer.alloc(size * stride);

  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;              // filter type 0 (None)
    for (let x = 0; x < size; x++) {
      let r = BG[0], g = BG[1], b = BG[2];

      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= radius * radius) {
        const t = Math.min(1, Math.max(0, (x + y) / (2 * size)));
        r = Math.round(GRAD_A[0] + (GRAD_B[0] - GRAD_A[0]) * t);
        g = Math.round(GRAD_A[1] + (GRAD_B[1] - GRAD_A[1]) * t);
        b = Math.round(GRAD_A[2] + (GRAD_B[2] - GRAD_A[2]) * t);

        for (const dotX of dotXs) {
          const ddx = x - dotX;
          const ddy = y - dotY;
          if (ddx * ddx + ddy * ddy <= dotR * dotR) {
            r = WHITE[0]; g = WHITE[1]; b = WHITE[2];
          }
        }
      }

      const o = y * stride + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }

  return encodePng(size, size, raw);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, raw) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // color type: RGB
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const targets = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180]
];

for (const [name, size] of targets) {
  const png = buildPng(size);
  writeFileSync(join(outDir, name), png);
  console.log(`wrote public/${name} (${size}x${size}, ${png.length} bytes)`);
}
