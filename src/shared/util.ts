import type { LaserPoint, ParamDef, Params } from './types';

export function uid(prefix = ''): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return prefix + Date.now().toString(36) + rnd;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const TAU = Math.PI * 2;

export function hexToRgb(hex: string): [number, number, number] {
  let h = (hex || '#ffffff').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function defaultsFor(defs: ParamDef[]): Params {
  const p: Params = {};
  for (const d of defs) p[d.key] = d.default;
  return p;
}

export function num(p: Params, key: string, fallback = 0): number {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v !== '' && !Number.isNaN(+v) ? +v : fallback;
}
export function str(p: Params, key: string, fallback = ''): string {
  const v = p[key];
  return typeof v === 'string' ? v : v === undefined ? fallback : String(v);
}
export function bool(p: Params, key: string, fallback = false): boolean {
  const v = p[key];
  return typeof v === 'boolean' ? v : v === undefined ? fallback : !!v;
}

export function pt(x: number, y: number, r: number, g: number, b: number, blank = false): LaserPoint {
  return { x, y, r, g, b, blank };
}

export function clonePoints(points: LaserPoint[]): LaserPoint[] {
  return points.map((p) => ({ ...p }));
}

export function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

/** Smallest axis-aligned extent of lit points (used for static-beam detection). */
export function litExtent(points: LaserPoint[]): number {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, lit = 0;
  for (const p of points) {
    if (p.blank || p.r + p.g + p.b <= 0.001) continue;
    lit++;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!lit) return Infinity;
  return Math.max(maxX - minX, maxY - minY);
}

export function isLit(p: LaserPoint): boolean {
  return !p.blank && p.r + p.g + p.b > 0.001;
}
