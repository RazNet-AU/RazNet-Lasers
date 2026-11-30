// ILDA Image Data Transfer Format (ILDA IDTF, revision 011) reader and writer.
// Supports formats 0 (3D indexed), 1 (2D indexed), 2 (colour palette),
// 4 (3D true colour) and 5 (2D true colour).

import type { AnimFrame, Animation, LaserPoint } from './types';
import { pointsToFrame } from './frames';
import { uid } from './util';

export const ILDA_DEFAULT_PALETTE: [number, number, number][] = [
  [255, 0, 0], [255, 16, 0], [255, 32, 0], [255, 48, 0], [255, 64, 0], [255, 80, 0], [255, 96, 0], [255, 112, 0],
  [255, 128, 0], [255, 144, 0], [255, 160, 0], [255, 176, 0], [255, 192, 0], [255, 208, 0], [255, 224, 0], [255, 240, 0],
  [255, 255, 0], [224, 255, 0], [192, 255, 0], [160, 255, 0], [128, 255, 0], [96, 255, 0], [64, 255, 0], [32, 255, 0],
  [0, 255, 0], [0, 255, 36], [0, 255, 73], [0, 255, 109], [0, 255, 146], [0, 255, 182], [0, 255, 219], [0, 255, 255],
  [0, 227, 255], [0, 198, 255], [0, 170, 255], [0, 142, 255], [0, 113, 255], [0, 85, 255], [0, 56, 255], [0, 28, 255],
  [0, 0, 255], [32, 0, 255], [64, 0, 255], [96, 0, 255], [128, 0, 255], [160, 0, 255], [192, 0, 255], [224, 0, 255],
  [255, 0, 255], [255, 32, 255], [255, 64, 255], [255, 96, 255], [255, 128, 255], [255, 160, 255], [255, 192, 255], [255, 224, 255],
  [255, 255, 255], [255, 224, 224], [255, 192, 192], [255, 160, 160], [255, 128, 128], [255, 96, 96], [255, 64, 64], [255, 32, 32],
];

export interface IldaSection {
  format: number;
  name: string;
  company: string;
  frameNumber: number;
  totalFrames: number;
  projector: number;
  points: LaserPoint[];
}

export interface IldaParseResult {
  frames: IldaSection[];
  warnings: string[];
}

const RECORD_SIZE: Record<number, number> = { 0: 8, 1: 6, 2: 3, 4: 10, 5: 8 };

function readStr(view: DataView, off: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    const c = view.getUint8(off + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

export function parseIlda(data: ArrayBuffer | Uint8Array): IldaParseResult {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames: IldaSection[] = [];
  const warnings: string[] = [];
  let palette = ILDA_DEFAULT_PALETTE.slice();
  let off = 0;

  while (off + 32 <= bytes.length) {
    const sig = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    if (sig !== 'ILDA') {
      warnings.push(`Invalid section signature at byte ${off}; stopping.`);
      break;
    }
    const format = bytes[off + 7];
    const name = readStr(view, off + 8, 8);
    const company = readStr(view, off + 16, 8);
    const count = view.getUint16(off + 24, false);
    const frameNumber = view.getUint16(off + 26, false);
    const totalFrames = view.getUint16(off + 28, false);
    const projector = bytes[off + 30];
    off += 32;
    if (count === 0) break; // end-of-file header
    const rs = RECORD_SIZE[format];
    if (!rs) {
      warnings.push(`Unsupported ILDA format ${format}; stopping.`);
      break;
    }
    if (off + rs * count > bytes.length) {
      warnings.push('File truncated – last section is incomplete.');
      break;
    }
    if (format === 2) {
      const pal: [number, number, number][] = [];
      for (let i = 0; i < count; i++) pal.push([bytes[off + i * 3], bytes[off + i * 3 + 1], bytes[off + i * 3 + 2]]);
      palette = pal;
      off += rs * count;
      continue;
    }
    const points: LaserPoint[] = [];
    for (let i = 0; i < count; i++) {
      const o = off + i * rs;
      const x = view.getInt16(o, false) / 32768;
      const y = view.getInt16(o + 2, false) / 32768;
      let status: number, r: number, g: number, b: number;
      if (format === 0 || format === 1) {
        const so = format === 0 ? o + 6 : o + 4;
        status = bytes[so];
        const c = palette[bytes[so + 1]] ?? [255, 255, 255];
        [r, g, b] = c;
      } else {
        const so = format === 4 ? o + 6 : o + 4;
        status = bytes[so];
        b = bytes[so + 1];
        g = bytes[so + 2];
        r = bytes[so + 3];
      }
      const blank = (status & 0x40) !== 0;
      const pt: LaserPoint = { x, y, r: r / 255, g: g / 255, b: b / 255, blank };
      if (format === 0 || format === 4) { const z = view.getInt16(o + 4, false) / 32768; if (z !== 0) pt.z = z; }
      points.push(pt);
    }
    off += rs * count;
    frames.push({ format, name, company, frameNumber, totalFrames, projector, points });
  }
  return { frames, warnings };
}

export function ildaToAnimation(data: ArrayBuffer | Uint8Array, name: string, fps = 30): { animation: Animation; warnings: string[] } {
  const { frames, warnings } = parseIlda(data);
  const anim: Animation = {
    id: uid('anim_'),
    name,
    fps,
    source: 'ilda',
    frames: frames.map((f) => pointsToFrame(f.points)),
  };
  if (!anim.frames.length) warnings.push('No frames found in file.');
  return { animation: anim, warnings };
}

export interface IldaWriteOptions {
  format?: 0 | 1 | 4 | 5;
  name?: string;
  company?: string;
}

function writeStr(view: DataView, off: number, s: string, len: number) {
  for (let i = 0; i < len; i++) view.setUint8(off + i, i < s.length ? s.charCodeAt(i) & 0x7f : 0);
}

function nearestPaletteIndex(r: number, g: number, b: number): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < ILDA_DEFAULT_PALETTE.length; i++) {
    const [pr, pg, pb] = ILDA_DEFAULT_PALETTE[i];
    const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Writes frames (already in point form) to an ILDA file. */
export function writeIlda(frames: LaserPoint[][], opts: IldaWriteOptions = {}): Uint8Array {
  const format = opts.format ?? 5;
  const rs = RECORD_SIZE[format];
  const name = (opts.name ?? 'RAZNET').slice(0, 8);
  const company = (opts.company ?? 'RAZNET').slice(0, 8);
  const usable = frames.map((f) => (f.length ? f.slice(0, 65535) : [{ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }]));
  let size = 32; // end header
  for (const f of usable) size += 32 + f.length * rs;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  let off = 0;
  const header = (count: number, idx: number) => {
    buf[off] = 0x49; buf[off + 1] = 0x4c; buf[off + 2] = 0x44; buf[off + 3] = 0x41;
    buf[off + 7] = format;
    writeStr(view, off + 8, name, 8);
    writeStr(view, off + 16, company, 8);
    view.setUint16(off + 24, count, false);
    view.setUint16(off + 26, idx, false);
    view.setUint16(off + 28, usable.length, false);
    buf[off + 30] = 0;
    off += 32;
  };
  const toI16 = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  usable.forEach((f, idx) => {
    header(f.length, idx);
    f.forEach((p, i) => {
      const o = off + i * rs;
      view.setInt16(o, toI16(p.x), false);
      view.setInt16(o + 2, toI16(p.y), false);
      const last = i === f.length - 1 ? 0x80 : 0;
      const blank = p.blank ? 0x40 : 0;
      const r = Math.round(p.r * 255), g = Math.round(p.g * 255), b = Math.round(p.b * 255);
      if (format === 0 || format === 1) {
        const so = format === 0 ? o + 6 : o + 4;
        if (format === 0) view.setInt16(o + 4, toI16(p.z ?? 0), false);
        buf[so] = last | blank;
        buf[so + 1] = nearestPaletteIndex(r, g, b);
      } else {
        const so = format === 4 ? o + 6 : o + 4;
        if (format === 4) view.setInt16(o + 4, toI16(p.z ?? 0), false);
        buf[so] = last | blank;
        buf[so + 1] = b;
        buf[so + 2] = g;
        buf[so + 3] = r;
      }
    });
    off += f.length * rs;
  });
  header(0, 0);
  return buf;
}

export function animationToIldaFrames(anim: Animation, toPoints: (f: AnimFrame) => LaserPoint[]): LaserPoint[][] {
  return anim.frames.map(toPoints);
}
