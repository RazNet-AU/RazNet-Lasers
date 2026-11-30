// Builds the Stream Deck plugin:
//   integrations/streamdeck/net.raznet.laserstudio.sdPlugin/{manifest.json, bin/plugin.js, imgs/*}
//   release/net.raznet.laserstudio.streamDeckPlugin  (installable package – double-click to install)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { zipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..');
const sdDir = path.join(root, 'integrations/streamdeck/net.raznet.laserstudio.sdPlugin');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

// ------------------------------------------------------------ tiny raster + PNG writer
function png(size, draw) {
  const px = new Float32Array(size * size * 4);
  const ctx = {
    size,
    set(x, y, [r, g, b], a = 1) {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      const i = (y * size + x) * 4;
      px[i] = px[i] * (1 - a) + r * a; px[i + 1] = px[i + 1] * (1 - a) + g * a; px[i + 2] = px[i + 2] * (1 - a) + b * a; px[i + 3] = Math.max(px[i + 3], a);
    },
    fill(test, color) {
      const ss = 3;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let hit = 0;
        for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) if (test((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size)) hit++;
        if (hit) ctx.set(x, y, color, hit / (ss * ss));
      }
    },
  };
  draw(ctx);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size * 4; x++) raw[y * (size * 4 + 1) + 1 + x] = Math.round(Math.min(1, px[y * size * 4 + x]) * 255);
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(size, 0); ih.writeUInt32BE(size, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const C = { bg: [0.07, 0.08, 0.11], white: [0.92, 0.94, 0.98], green: [0.1, 0.9, 0.4], red: [0.95, 0.2, 0.2], yellow: [1, 0.8, 0.1], blue: [0.2, 0.55, 1], cyan: [0.1, 0.9, 1], magenta: [1, 0.2, 0.9], grey: [0.5, 0.52, 0.58] };
const inPoly = (pts) => (x, y) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const star = (r1, r2, n = 5) => Array.from({ length: n * 2 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / n, r = i % 2 ? r2 : r1; return [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r]; });
const circle = (r, cx = 0.5, cy = 0.5) => (x, y) => Math.hypot(x - cx, y - cy) <= r;
const ring = (r1, r2) => (x, y) => { const d = Math.hypot(x - 0.5, y - 0.5); return d <= r1 && d >= r2; };
const rect = (x1, y1, x2, y2) => (x, y) => x >= x1 && x <= x2 && y >= y1 && y <= y2;

const glyphs = {
  cue: (c, on) => c.fill(inPoly(star(0.36, 0.15)), on ? C.green : C.cyan),
  bank: (c) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c.fill(rect(0.2 + i * 0.21, 0.2 + j * 0.21, 0.36 + i * 0.21, 0.36 + j * 0.21), C.blue); },
  go: (c) => c.fill(inPoly([[0.32, 0.22], [0.32, 0.78], [0.78, 0.5]]), C.green),
  prev: (c) => c.fill(inPoly([[0.68, 0.22], [0.68, 0.78], [0.22, 0.5]]), C.white),
  blackout: (c, on) => { c.fill(ring(0.36, 0.28), on ? C.yellow : C.grey); if (on) c.fill(circle(0.2), C.yellow); },
  pause: (c, on) => { c.fill(rect(0.28, 0.24, 0.43, 0.76), on ? C.yellow : C.white); c.fill(rect(0.57, 0.24, 0.72, 0.76), on ? C.yellow : C.white); },
  stopall: (c) => c.fill(rect(0.26, 0.26, 0.74, 0.74), C.white),
  estop: (c, on) => { c.fill(inPoly(Array.from({ length: 8 }, (_, i) => { const a = Math.PI / 8 + (i * Math.PI) / 4; return [0.5 + Math.cos(a) * 0.4, 0.5 + Math.sin(a) * 0.4]; })), C.red); c.fill(rect(0.27, 0.45, 0.73, 0.55), on ? C.yellow : C.white); },
  timeline: (c) => { c.fill(rect(0.18, 0.28, 0.6, 0.38), C.cyan); c.fill(rect(0.35, 0.45, 0.82, 0.55), C.magenta); c.fill(rect(0.18, 0.62, 0.7, 0.72), C.yellow); },
  plugin: (c) => { c.fill(inPoly(star(0.4, 0.17)), C.magenta); c.fill(inPoly(star(0.3, 0.12)), C.cyan); },
};

function write(rel, size, glyph, opts = {}) {
  const buf = png(size, (c) => {
    if (opts.bg) c.fill(() => true, opts.bgColor ?? C.bg);
    glyph(c, opts.on);
  });
  const f = path.join(sdDir, 'imgs', rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, buf);
}

const actions = [
  { id: 'cue', name: 'Cue', tooltip: 'Fire / toggle / flash a cue', states: 2, pi: true },
  { id: 'bank', name: 'Bank slot', tooltip: 'Fire the cue in a bank slot of the active show', states: 1, pi: true },
  { id: 'go', name: 'GO (next cue)', tooltip: 'Fire the next cue in the GO list', states: 1 },
  { id: 'prev', name: 'Previous cue', tooltip: 'Fire the previous cue', states: 1 },
  { id: 'blackout', name: 'Blackout', tooltip: 'Toggle software blackout', states: 2 },
  { id: 'pause', name: 'Pause / resume', tooltip: 'Pause or resume live cues', states: 2 },
  { id: 'stopall', name: 'Stop all', tooltip: 'Stop all cues (optional fade)', states: 1, pi: true },
  { id: 'timeline', name: 'Timeline transport', tooltip: 'Play / pause / stop the show timeline', states: 1, pi: true },
  { id: 'estop', name: 'EMERGENCY STOP', tooltip: 'Emergency stop – latches in RazNet; reset and re-arm in the app', states: 2 },
];

fs.rmSync(path.join(sdDir, 'imgs'), { recursive: true, force: true });
for (const [n, s] of [['plugin', 72], ['plugin@2x', 144], ['category', 28], ['category@2x', 56]]) write(`${n}.png`, s, glyphs.plugin, { bg: n.startsWith('plugin') });
for (const a of actions) {
  write(`actions/${a.id}.png`, 20, glyphs[a.id]);
  write(`actions/${a.id}@2x.png`, 40, glyphs[a.id]);
  write(`actions/${a.id}-key.png`, 72, glyphs[a.id], { bg: true });
  write(`actions/${a.id}-key@2x.png`, 144, glyphs[a.id], { bg: true });
  if (a.states > 1) {
    write(`actions/${a.id}-key-on.png`, 72, glyphs[a.id], { bg: true, on: true, bgColor: [0.12, 0.2, 0.14] });
    write(`actions/${a.id}-key-on@2x.png`, 144, glyphs[a.id], { bg: true, on: true, bgColor: [0.12, 0.2, 0.14] });
  }
}

const manifest = {
  Name: 'RazNet Laser Studio',
  Version: `${version}.0`,
  Author: 'RazNet',
  Description: 'Trigger RazNet Laser Studio cues, bank slots, GO / previous, blackout, pause, stop all, timeline transport and EMERGENCY STOP – with live button feedback.',
  UUID: 'net.raznet.laserstudio',
  Icon: 'imgs/plugin',
  Category: 'RazNet Laser Studio',
  CategoryIcon: 'imgs/category',
  CodePath: 'bin/plugin.js',
  Nodejs: { Version: '20', Debug: 'disabled' },
  SDKVersion: 2,
  Software: { MinimumVersion: '6.4' },
  OS: [{ Platform: 'windows', MinimumVersion: '10' }, { Platform: 'mac', MinimumVersion: '12' }],
  Actions: actions.map((a) => ({
    UUID: `net.raznet.laserstudio.${a.id}`,
    Name: a.name,
    Icon: `imgs/actions/${a.id}`,
    Tooltip: a.tooltip,
    Controllers: ['Keypad'],
    PropertyInspectorPath: 'ui/pi.html',
    States: Array.from({ length: a.states }, (_, i) => ({ Image: `imgs/actions/${a.id}-key${i ? '-on' : ''}`, TitleAlignment: 'bottom', ShowTitle: true })),
  })),
};
fs.writeFileSync(path.join(sdDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

await esbuild.build({
  entryPoints: [path.join(root, 'integrations/streamdeck/src/plugin.ts')],
  outfile: path.join(sdDir, 'bin/plugin.js'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node20', minify: true,
  external: ['bufferutil', 'utf-8-validate'],
});

// package: a .streamDeckPlugin file is a zip containing the .sdPlugin folder
const files = {};
const walk = (dir, rel) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name), r = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(full, r); else files[r] = new Uint8Array(fs.readFileSync(full));
  }
};
walk(sdDir, path.basename(sdDir));
fs.mkdirSync(path.join(root, 'release'), { recursive: true });
const out = path.join(root, 'release/net.raznet.laserstudio.streamDeckPlugin');
fs.writeFileSync(out, zipSync(files));
console.log('Stream Deck plugin built:', out);
