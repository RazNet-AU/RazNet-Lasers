// Generates resources/icon.png (256x256) – a laser star on a dark rounded square – without external tools.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const S = 256;
const px = new Float32Array(S * S * 4);
const put = (x, y, r, g, b, a) => {
  if (x < 0 || y < 0 || x >= S || y >= S) return;
  const i = (y * S + x) * 4;
  px[i] = Math.min(1, px[i] + r * a); px[i + 1] = Math.min(1, px[i + 1] + g * a); px[i + 2] = Math.min(1, px[i + 2] + b * a); px[i + 3] = 1;
};
// background
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const dx = Math.max(0, Math.abs(x - 127.5) - 100), dy = Math.max(0, Math.abs(y - 127.5) - 100);
  if (Math.hypot(dx, dy) > 26) continue;
  const i = (y * S + x) * 4; px[i] = 0.04; px[i + 1] = 0.05; px[i + 2] = 0.08; px[i + 3] = 1;
}
// star with glow
const pts = [];
for (let k = 0; k <= 10; k++) { const a = Math.PI / 2 + (k / 10) * Math.PI * 2; const r = k % 2 ? 40 : 92; pts.push([128 + Math.cos(a) * r, 136 - Math.sin(a) * r]); }
const hsv = (h) => { const f = (n) => { const k = (n + h * 6) % 6; return 1 - Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; };
for (let s = 0; s < pts.length - 1; s++) {
  const [x1, y1] = pts[s], [x2, y2] = pts[s + 1];
  const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
    const [r, g, b] = hsv((s + t) / 10);
    for (let oy = -9; oy <= 9; oy++) for (let ox = -9; ox <= 9; ox++) {
      const d = Math.hypot(ox, oy);
      const a = d < 2.2 ? 0.5 : 0.05 * Math.exp(-d / 3);
      put(Math.round(x + ox), Math.round(y + oy), r, g, b, a);
    }
  }
}
// encode PNG
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0;
  for (let x = 0; x < S * 4; x++) raw[y * (S * 4 + 1) + 1 + x] = Math.round(px[y * S * 4 + x] * 255);
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
const out = path.resolve(import.meta.dirname, '../resources/icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('icon written', out);
