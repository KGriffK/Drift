// Writes simple PNG icons (dark square, three soft rings) into public/.
// The outer ring sits at 68% of the half-width, inside the 80% safe zone for
// maskable icons, so icon-512.png doubles as the maskable icon in the manifest.
// Pure Node, no dependencies. Run automatically by `npm run dev` and `npm run build`.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function makePng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const c = (size - 1) / 2;
  const bg = [125, 51, 64];
  const fg = [255, 179, 107];
  const rings = [
    [0.26, 0.9],
    [0.47, 0.55],
    [0.68, 0.28],
  ];
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c) / (size / 2);
      let v = 0;
      for (const [r, a] of rings) {
        const z = (d - r) / 0.03;
        v = Math.max(v, a * Math.exp(-z * z));
      }
      const o = y * stride + 1 + x * 4;
      for (let k = 0; k < 3; k++) raw[o + k] = Math.round(bg[k] + (fg[k] - bg[k]) * v);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = new URL('../public/', import.meta.url);
mkdirSync(outDir, { recursive: true });
writeFileSync(new URL('icon-192.png', outDir), makePng(192));
writeFileSync(new URL('icon-512.png', outDir), makePng(512));
writeFileSync(new URL('apple-touch-icon.png', outDir), makePng(180));
console.log('icons written');
