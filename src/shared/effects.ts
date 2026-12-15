// Real-time effects engine. Effects are pure functions transforming a point list
// at time t. Effects chain in order; each can be enabled/disabled and saved as presets.

import type { EffectInstance, LaserPoint, ParamDef, Params } from './types';
import { bool, clamp, hexToRgb, hsvToRgb, num, rgbToHsv, str, TAU, uid } from './util';
import { music } from './beat';

/** 0..1 position inside the current beat division (0 = on the beat) */
function beatPhase(division: string): number {
  const d = parseFloat(division) || 1;
  const b = music().beat / d;
  return b - Math.floor(b);
}

export interface EffectDef {
  type: string;
  name: string;
  category: 'transform' | 'motion' | 'colour' | 'intensity' | 'duplicate' | 'distortion' | 'music';
  params: ParamDef[];
  apply(points: LaserPoint[], p: Params, t: number): LaserPoint[];
}

const map = (pts: LaserPoint[], fn: (q: LaserPoint, i: number) => LaserPoint) => pts.map(fn);
const rot = (x: number, y: number, a: number): [number, number] => {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};
const wave = (shape: string, phase: number) => {
  const u = ((phase % 1) + 1) % 1;
  switch (shape) {
    case 'triangle': return 1 - 4 * Math.abs(u - 0.5);
    case 'square': return u < 0.5 ? 1 : -1;
    case 'saw': return 2 * u - 1;
    default: return Math.sin(u * TAU);
  }
};
const SHAPES = ['sine', 'triangle', 'square', 'saw'];

function centroid(pts: LaserPoint[]): [number, number] {
  let x = 0, y = 0, n = 0;
  for (const p of pts) if (!p.blank) { x += p.x; y += p.y; n++; }
  return n ? [x / n, y / n] : [0, 0];
}

function joinCopies(copies: LaserPoint[][]): LaserPoint[] {
  const out: LaserPoint[] = [];
  for (const c of copies) {
    if (!c.length) continue;
    out.push({ ...c[0], r: 0, g: 0, b: 0, blank: true });
    out.push(...c);
  }
  return out;
}

export const EFFECTS: EffectDef[] = [
  {
    type: 'rotate', name: 'Rotation', category: 'transform',
    params: [
      { key: 'angle', label: 'Angle', type: 'number', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'speed', label: 'Speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0.2, unit: 'rev/s' },
    ],
    apply: (pts, p, t) => { const a = (num(p, 'angle') / 360 + t * num(p, 'speed')) * TAU; return map(pts, (q) => { const [x, y] = rot(q.x, q.y, a); return { ...q, x, y }; }); },
  },
  {
    type: 'zoom', name: 'Zoom', category: 'transform',
    params: [
      { key: 'amount', label: 'Base size', type: 'number', min: 0, max: 2, step: 0.01, default: 1 },
      { key: 'depth', label: 'Zoom depth', type: 'number', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 0.5, unit: 'Hz' },
      { key: 'shape', label: 'Waveform', type: 'select', options: SHAPES, default: 'sine' },
    ],
    apply: (pts, p, t) => { const s = Math.max(0, num(p, 'amount', 1) + num(p, 'depth', 0.4) * wave(str(p, 'shape', 'sine'), t * num(p, 'rate', 0.5))); return map(pts, (q) => ({ ...q, x: q.x * s, y: q.y * s })); },
  },
  {
    type: 'position', name: 'Position', category: 'transform',
    params: [
      { key: 'x', label: 'X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Y', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
    ],
    apply: (pts, p) => { const dx = num(p, 'x'), dy = num(p, 'y'); return map(pts, (q) => ({ ...q, x: q.x + dx, y: q.y + dy })); },
  },
  {
    type: 'scale', name: 'Scaling', category: 'transform',
    params: [
      { key: 'x', label: 'Scale X', type: 'number', min: -2, max: 2, step: 0.01, default: 1 },
      { key: 'y', label: 'Scale Y', type: 'number', min: -2, max: 2, step: 0.01, default: 1 },
    ],
    apply: (pts, p) => { const sx = num(p, 'x', 1), sy = num(p, 'y', 1); return map(pts, (q) => ({ ...q, x: q.x * sx, y: q.y * sy })); },
  },
  {
    type: 'spin3d', name: '3D Spin', category: 'transform',
    params: [
      { key: 'axis', label: 'Axis', type: 'select', options: ['y', 'x'], default: 'y' },
      { key: 'speed', label: 'Speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0.25, unit: 'rev/s' },
      { key: 'perspective', label: 'Perspective', type: 'number', min: 0, max: 1, step: 0.01, default: 0.3 },
    ],
    apply: (pts, p, t) => {
      const a = t * num(p, 'speed', 0.25) * TAU, c = Math.cos(a), s = Math.sin(a), per = num(p, 'perspective', 0.3);
      const yAxis = str(p, 'axis', 'y') === 'y';
      return map(pts, (q) => {
        const u = yAxis ? q.x : q.y; const z = u * s; const k = 1 / (1 + z * per);
        return yAxis ? { ...q, x: u * c * k, y: q.y * k } : { ...q, x: q.x * k, y: u * c * k };
      });
    },
  },
  {
    type: 'oscillate', name: 'Oscillation', category: 'motion',
    params: [
      { key: 'axis', label: 'Axis', type: 'select', options: ['x', 'y', 'both'], default: 'x' },
      { key: 'amplitude', label: 'Amplitude', type: 'number', min: 0, max: 1, step: 0.01, default: 0.3 },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 0.5, unit: 'Hz' },
      { key: 'shape', label: 'Waveform', type: 'select', options: SHAPES, default: 'sine' },
    ],
    apply: (pts, p, t) => {
      const v = num(p, 'amplitude', 0.3) * wave(str(p, 'shape', 'sine'), t * num(p, 'rate', 0.5));
      const ax = str(p, 'axis', 'x');
      return map(pts, (q) => ({ ...q, x: ax !== 'y' ? q.x + v : q.x, y: ax !== 'x' ? q.y + v : q.y }));
    },
  },
  {
    type: 'hmove', name: 'Horizontal Movement', category: 'motion',
    params: [
      { key: 'amplitude', label: 'Distance', type: 'number', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 0.3, unit: 'Hz' },
    ],
    apply: (pts, p, t) => { const v = num(p, 'amplitude', 0.4) * wave('triangle', t * num(p, 'rate', 0.3)); return map(pts, (q) => ({ ...q, x: q.x + v })); },
  },
  {
    type: 'vmove', name: 'Vertical Movement', category: 'motion',
    params: [
      { key: 'amplitude', label: 'Distance', type: 'number', min: 0, max: 1, step: 0.01, default: 0.3 },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 0.3, unit: 'Hz' },
    ],
    apply: (pts, p, t) => { const v = num(p, 'amplitude', 0.3) * wave('triangle', t * num(p, 'rate', 0.3)); return map(pts, (q) => ({ ...q, y: q.y + v })); },
  },
  {
    type: 'circular', name: 'Circular Movement', category: 'motion',
    params: [
      { key: 'radius', label: 'Radius', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 },
      { key: 'speed', label: 'Speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0.3, unit: 'rev/s' },
    ],
    apply: (pts, p, t) => { const a = t * num(p, 'speed', 0.3) * TAU, r = num(p, 'radius', 0.25); const dx = Math.cos(a) * r, dy = Math.sin(a) * r; return map(pts, (q) => ({ ...q, x: q.x + dx, y: q.y + dy })); },
  },
  {
    type: 'bounce', name: 'Bounce', category: 'motion',
    params: [
      { key: 'height', label: 'Height', type: 'number', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 1, unit: 'Hz' },
      { key: 'squash', label: 'Squash', type: 'number', min: 0, max: 0.5, step: 0.01, default: 0.1 },
    ],
    apply: (pts, p, t) => {
      const ph = Math.abs(Math.sin(t * num(p, 'rate', 1) * Math.PI));
      const h = num(p, 'height', 0.4) * ph - num(p, 'height', 0.4) / 2;
      const sq = 1 - num(p, 'squash', 0.1) * (1 - ph);
      return map(pts, (q) => ({ ...q, x: q.x * (2 - sq), y: q.y * sq + h }));
    },
  },
  {
    type: 'wave', name: 'Wave Distortion', category: 'distortion',
    params: [
      { key: 'axis', label: 'Displace', type: 'select', options: ['y', 'x'], default: 'y' },
      { key: 'amplitude', label: 'Amplitude', type: 'number', min: 0, max: 0.5, step: 0.005, default: 0.08 },
      { key: 'frequency', label: 'Frequency', type: 'number', min: 0.1, max: 10, step: 0.1, default: 2 },
      { key: 'speed', label: 'Speed', type: 'number', min: -5, max: 5, step: 0.01, default: 1 },
    ],
    apply: (pts, p, t) => {
      const A = num(p, 'amplitude', 0.08), k = num(p, 'frequency', 2) * Math.PI, w = num(p, 'speed', 1) * TAU;
      const yAxis = str(p, 'axis', 'y') === 'y';
      return map(pts, (q) => yAxis ? { ...q, y: q.y + A * Math.sin(k * q.x - w * t) } : { ...q, x: q.x + A * Math.sin(k * q.y - w * t) });
    },
  },
  {
    type: 'morph', name: 'Morph', category: 'distortion',
    params: [
      { key: 'target', label: 'Morph to', type: 'select', options: ['circle', 'line', 'square', 'point'], default: 'circle' },
      { key: 'amount', label: 'Amount', type: 'number', min: 0, max: 1, step: 0.01, default: 0 },
      { key: 'rate', label: 'Auto rate', type: 'number', min: 0, max: 3, step: 0.01, default: 0.25, unit: 'Hz' },
      { key: 'size', label: 'Target size', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.5 },
    ],
    apply: (pts, p, t) => {
      const rate = num(p, 'rate', 0.25);
      const m = clamp(rate > 0 ? 0.5 - 0.5 * Math.cos(t * rate * TAU) : num(p, 'amount'), 0, 1);
      if (m <= 0) return pts;
      const n = pts.length, s = num(p, 'size', 0.5), tgt = str(p, 'target', 'circle');
      return map(pts, (q, i) => {
        const u = i / Math.max(1, n);
        let tx = 0, ty = 0;
        if (tgt === 'circle') { tx = Math.cos(u * TAU) * s; ty = Math.sin(u * TAU) * s; }
        else if (tgt === 'line') { tx = -s + 2 * s * u; ty = 0; }
        else if (tgt === 'square') {
          const e = u * 4, k = Math.floor(e), f = e - k;
          [tx, ty] = k === 0 ? [-s + 2 * s * f, -s] : k === 1 ? [s, -s + 2 * s * f] : k === 2 ? [s - 2 * s * f, s] : [-s, s - 2 * s * f];
        }
        return { ...q, x: q.x + (tx - q.x) * m, y: q.y + (ty - q.y) * m };
      });
    },
  },
  {
    type: 'mirror', name: 'Mirror', category: 'duplicate',
    params: [{ key: 'axis', label: 'Axis', type: 'select', options: ['x', 'y', 'both'], default: 'x' }],
    apply: (pts, p) => {
      const ax = str(p, 'axis', 'x');
      const copies = [pts];
      if (ax !== 'y') copies.push(pts.map((q) => ({ ...q, x: -q.x })));
      if (ax !== 'x') copies.push(pts.map((q) => ({ ...q, y: -q.y })));
      if (ax === 'both') copies.push(pts.map((q) => ({ ...q, x: -q.x, y: -q.y })));
      return joinCopies(copies);
    },
  },
  {
    type: 'flip', name: 'Flip', category: 'transform',
    params: [{ key: 'x', label: 'Flip horizontal', type: 'bool', default: true }, { key: 'y', label: 'Flip vertical', type: 'bool', default: false }],
    apply: (pts, p) => { const fx = bool(p, 'x') ? -1 : 1, fy = bool(p, 'y') ? -1 : 1; return map(pts, (q) => ({ ...q, x: q.x * fx, y: q.y * fy })); },
  },
  {
    type: 'copies', name: 'Multiple Copies', category: 'duplicate',
    params: [
      { key: 'count', label: 'Copies', type: 'number', min: 1, max: 8, step: 1, default: 3 },
      { key: 'layout', label: 'Layout', type: 'select', options: ['row', 'column', 'ring'], default: 'row' },
      { key: 'spacing', label: 'Spacing', type: 'number', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'scale', label: 'Copy scale', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.4 },
    ],
    apply: (pts, p) => {
      const n = Math.round(num(p, 'count', 3)), sp = num(p, 'spacing', 0.5), sc = num(p, 'scale', 0.4), lay = str(p, 'layout', 'row');
      const copies: LaserPoint[][] = [];
      for (let i = 0; i < n; i++) {
        let dx = 0, dy = 0;
        if (lay === 'ring') { const a = (i / n) * TAU; dx = Math.cos(a) * sp; dy = Math.sin(a) * sp; }
        else { const o = (i - (n - 1) / 2) * sp; if (lay === 'row') dx = o; else dy = o; }
        copies.push(pts.map((q) => ({ ...q, x: q.x * sc + dx, y: q.y * sc + dy })));
      }
      return joinCopies(copies);
    },
  },
  {
    type: 'tunnel', name: 'Tunnel', category: 'duplicate',
    params: [
      { key: 'count', label: 'Layers', type: 'number', min: 2, max: 8, step: 1, default: 4 },
      { key: 'speed', label: 'Speed', type: 'number', min: -2, max: 2, step: 0.01, default: 0.4 },
      { key: 'twist', label: 'Twist', type: 'number', min: -180, max: 180, step: 1, default: 15, unit: '°' },
    ],
    apply: (pts, p, t) => {
      const n = Math.round(num(p, 'count', 4)), tw = (num(p, 'twist', 15) / 360) * TAU;
      const copies: LaserPoint[][] = [];
      for (let i = 0; i < n; i++) {
        const u = (((i / n + t * num(p, 'speed', 0.4)) % 1) + 1) % 1;
        const s = 0.08 + u * 0.92;
        const fade = Math.min(1, u * 4) * Math.min(1, (1 - u) * 6 + 0.2);
        copies.push(pts.map((q) => { const [x, y] = rot(q.x * s, q.y * s, tw * u * n); return { ...q, x, y, r: q.r * fade, g: q.g * fade, b: q.b * fade }; }));
      }
      return joinCopies(copies);
    },
  },
  {
    type: 'kaleidoscope', name: 'Kaleidoscope', category: 'duplicate',
    params: [
      { key: 'segments', label: 'Segments', type: 'number', min: 2, max: 12, step: 1, default: 6 },
      { key: 'speed', label: 'Rotation', type: 'number', min: -2, max: 2, step: 0.01, default: 0.05, unit: 'rev/s' },
      { key: 'scale', label: 'Scale', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.5 },
    ],
    apply: (pts, p, t) => {
      const n = Math.round(num(p, 'segments', 6)), sc = num(p, 'scale', 0.5), base = t * num(p, 'speed', 0.05) * TAU;
      const copies: LaserPoint[][] = [];
      for (let i = 0; i < n; i++) {
        const a = base + (i / n) * TAU, mirror = i % 2 ? -1 : 1;
        copies.push(pts.map((q) => { const [x, y] = rot(q.x * sc * mirror, q.y * sc, a); return { ...q, x, y }; }));
      }
      return joinCopies(copies);
    },
  },
  {
    type: 'colorCycle', name: 'Colour Cycling', category: 'colour',
    params: [
      { key: 'speed', label: 'Speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0.25, unit: 'cyc/s' },
      { key: 'spread', label: 'Spread along path', type: 'number', min: 0, max: 4, step: 0.01, default: 1 },
      { key: 'saturation', label: 'Saturation', type: 'number', min: 0, max: 1, step: 0.01, default: 1 },
    ],
    apply: (pts, p, t) => {
      const n = pts.length, sp = num(p, 'spread', 1), sat = num(p, 'saturation', 1), off = t * num(p, 'speed', 0.25);
      return map(pts, (q, i) => {
        if (q.blank) return q;
        const v = Math.max(q.r, q.g, q.b);
        const [r, g, b] = hsvToRgb(off + (i / Math.max(1, n)) * sp, sat, v);
        return { ...q, r, g, b };
      });
    },
  },
  {
    type: 'colorFade', name: 'Colour Fade', category: 'colour',
    params: [
      { key: 'colorA', label: 'Colour A', type: 'color', default: '#ff0000' },
      { key: 'colorB', label: 'Colour B', type: 'color', default: '#0000ff' },
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 5, step: 0.01, default: 0.25, unit: 'Hz' },
    ],
    apply: (pts, p, t) => {
      const [ar, ag, ab] = hexToRgb(str(p, 'colorA', '#ff0000')), [br, bg, bb] = hexToRgb(str(p, 'colorB', '#0000ff'));
      const m = 0.5 - 0.5 * Math.cos(t * num(p, 'rate', 0.25) * TAU);
      return map(pts, (q) => {
        if (q.blank) return q;
        const v = Math.max(q.r, q.g, q.b);
        return { ...q, r: (ar + (br - ar) * m) * v, g: (ag + (bg - ag) * m) * v, b: (ab + (bb - ab) * m) * v };
      });
    },
  },
  {
    type: 'gradient', name: 'Colour Gradient', category: 'colour',
    params: [
      { key: 'colorA', label: 'Start colour', type: 'color', default: '#ff00ff' },
      { key: 'colorB', label: 'End colour', type: 'color', default: '#00ffff' },
      { key: 'direction', label: 'Direction', type: 'select', options: ['horizontal', 'vertical', 'path', 'radial'], default: 'horizontal' },
      { key: 'speed', label: 'Scroll speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0 },
    ],
    apply: (pts, p, t) => {
      const [ar, ag, ab] = hexToRgb(str(p, 'colorA', '#ff00ff')), [br, bg, bb] = hexToRgb(str(p, 'colorB', '#00ffff'));
      const dir = str(p, 'direction', 'horizontal'), n = pts.length, sh = t * num(p, 'speed');
      return map(pts, (q, i) => {
        if (q.blank) return q;
        let u = dir === 'horizontal' ? (q.x + 1) / 2 : dir === 'vertical' ? (q.y + 1) / 2 : dir === 'radial' ? Math.hypot(q.x, q.y) : i / Math.max(1, n);
        u = u + sh; u = 1 - Math.abs(((u % 2) + 2) % 2 - 1);
        const v = Math.max(q.r, q.g, q.b);
        return { ...q, r: (ar + (br - ar) * u) * v, g: (ag + (bg - ag) * u) * v, b: (ab + (bb - ab) * u) * v };
      });
    },
  },
  {
    type: 'tint', name: 'Colour Override', category: 'colour',
    params: [
      { key: 'color', label: 'Colour', type: 'color', default: '#ffffff' },
      { key: 'mix', label: 'Mix', type: 'number', min: 0, max: 1, step: 0.01, default: 1 },
    ],
    apply: (pts, p) => {
      const [cr, cg, cb] = hexToRgb(str(p, 'color', '#ffffff')), m = num(p, 'mix', 1);
      return map(pts, (q) => {
        if (q.blank) return q;
        const v = Math.max(q.r, q.g, q.b);
        return { ...q, r: q.r + (cr * v - q.r) * m, g: q.g + (cg * v - q.g) * m, b: q.b + (cb * v - q.b) * m };
      });
    },
  },
  {
    type: 'hueShift', name: 'Hue Shift', category: 'colour',
    params: [{ key: 'hue', label: 'Hue shift', type: 'number', min: 0, max: 360, step: 1, default: 120, unit: '°' }],
    apply: (pts, p) => map(pts, (q) => {
      if (q.blank) return q;
      const [h, s, v] = rgbToHsv(q.r, q.g, q.b);
      const [r, g, b] = hsvToRgb(h + num(p, 'hue', 120) / 360, s, v);
      return { ...q, r, g, b };
    }),
  },
  {
    type: 'pulse', name: 'Pulsing', category: 'intensity',
    params: [
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 10, step: 0.01, default: 1, unit: 'Hz' },
      { key: 'depth', label: 'Depth', type: 'number', min: 0, max: 1, step: 0.01, default: 0.7 },
      { key: 'shape', label: 'Waveform', type: 'select', options: SHAPES, default: 'sine' },
    ],
    apply: (pts, p, t) => {
      const k = 1 - num(p, 'depth', 0.7) * (0.5 - 0.5 * wave(str(p, 'shape', 'sine'), t * num(p, 'rate', 1)));
      return map(pts, (q) => ({ ...q, r: q.r * k, g: q.g * k, b: q.b * k }));
    },
  },
  {
    type: 'strobe', name: 'Strobe', category: 'intensity',
    params: [
      { key: 'rate', label: 'Rate', type: 'number', min: 0.5, max: 15, step: 0.1, default: 4, unit: 'Hz' },
      { key: 'duty', label: 'On time', type: 'number', min: 0.05, max: 0.95, step: 0.01, default: 0.5 },
    ],
    apply: (pts, p, t) => {
      const on = ((t * num(p, 'rate', 4)) % 1) < num(p, 'duty', 0.5);
      return on ? pts : map(pts, (q) => ({ ...q, r: 0, g: 0, b: 0, blank: true }));
    },
  },
  {
    type: 'chase', name: 'Path Chase', category: 'intensity',
    params: [
      { key: 'length', label: 'Lit length', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.3 },
      { key: 'speed', label: 'Speed', type: 'number', min: -3, max: 3, step: 0.01, default: 0.5 },
    ],
    apply: (pts, p, t) => {
      const n = pts.length, len = num(p, 'length', 0.3), head = (((t * num(p, 'speed', 0.5)) % 1) + 1) % 1;
      return map(pts, (q, i) => {
        const u = i / Math.max(1, n);
        const d = (((head - u) % 1) + 1) % 1;
        return d < len ? q : { ...q, r: 0, g: 0, b: 0, blank: true };
      });
    },
  },
  // ------------------------------------------------------------- music: beat & audio reactive
  {
    type: 'beatPulse', name: 'Beat Pulse', category: 'music',
    params: [
      { key: 'division', label: 'Every (beats)', type: 'select', options: ['0.5', '1', '2', '4'], default: '1' },
      { key: 'depth', label: 'Depth', type: 'number', min: 0, max: 1, step: 0.01, default: 0.8 },
      { key: 'decay', label: 'Decay', type: 'number', min: 1, max: 20, step: 0.5, default: 6 },
    ],
    apply: (pts, p) => {
      const ph = beatPhase(str(p, 'division', '1'));
      const k = 1 - num(p, 'depth', 0.8) * (1 - Math.exp(-num(p, 'decay', 6) * ph));
      return map(pts, (q) => ({ ...q, r: q.r * k, g: q.g * k, b: q.b * k }));
    },
  },
  {
    type: 'beatZoom', name: 'Beat Zoom Kick', category: 'music',
    params: [
      { key: 'division', label: 'Every (beats)', type: 'select', options: ['0.5', '1', '2', '4'], default: '1' },
      { key: 'kick', label: 'Kick size', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 },
      { key: 'decay', label: 'Decay', type: 'number', min: 1, max: 20, step: 0.5, default: 8 },
    ],
    apply: (pts, p) => {
      const s = 1 + num(p, 'kick', 0.25) * Math.exp(-num(p, 'decay', 8) * beatPhase(str(p, 'division', '1')));
      return map(pts, (q) => ({ ...q, x: q.x * s, y: q.y * s }));
    },
  },
  {
    type: 'beatStrobe', name: 'Beat Strobe', category: 'music',
    params: [
      { key: 'division', label: 'Every (beats)', type: 'select', options: ['0.25', '0.5', '1', '2'], default: '0.5' },
      { key: 'duty', label: 'On time', type: 'number', min: 0.05, max: 0.95, step: 0.01, default: 0.4 },
    ],
    apply: (pts, p) => (beatPhase(str(p, 'division', '0.5')) < num(p, 'duty', 0.4) ? pts : map(pts, (q) => ({ ...q, r: 0, g: 0, b: 0, blank: true }))),
  },
  {
    type: 'beatHue', name: 'Beat Colour Step', category: 'music',
    params: [
      { key: 'division', label: 'Every (beats)', type: 'select', options: ['0.5', '1', '2', '4'], default: '1' },
      { key: 'step', label: 'Hue step', type: 'number', min: 10, max: 180, step: 1, default: 60, unit: '°' },
    ],
    apply: (pts, p) => {
      const n = Math.floor(music().beat / (parseFloat(str(p, 'division', '1')) || 1));
      const shift = (n * num(p, 'step', 60)) / 360;
      return map(pts, (q) => {
        if (q.blank) return q;
        const [h, s, v] = rgbToHsv(q.r, q.g, q.b);
        const [r, g, b] = hsvToRgb(h + shift, s, v);
        return { ...q, r, g, b };
      });
    },
  },
  {
    type: 'beatRotate', name: 'Beat Rotate Step', category: 'music',
    params: [
      { key: 'division', label: 'Every (beats)', type: 'select', options: ['0.5', '1', '2', '4'], default: '1' },
      { key: 'angle', label: 'Angle per step', type: 'number', min: -180, max: 180, step: 1, default: 45, unit: '°' },
      { key: 'snap', label: 'Snap speed', type: 'number', min: 1, max: 30, step: 0.5, default: 10 },
    ],
    apply: (pts, p) => {
      const div = parseFloat(str(p, 'division', '1')) || 1, pos = music().beat / div;
      const n = Math.floor(pos), ease = 1 - Math.exp(-num(p, 'snap', 10) * (pos - n));
      const a = ((n + ease) * num(p, 'angle', 45) * Math.PI) / 180;
      return map(pts, (q) => { const [x, y] = rot(q.x, q.y, a); return { ...q, x, y }; });
    },
  },
  {
    type: 'audioLevel', name: 'Audio Level → Intensity', category: 'music',
    params: [
      { key: 'band', label: 'Follow', type: 'select', options: ['level', 'bass'], default: 'level' },
      { key: 'floor', label: 'Minimum', type: 'number', min: 0, max: 1, step: 0.01, default: 0.15 },
      { key: 'gain', label: 'Sensitivity', type: 'number', min: 0.2, max: 5, step: 0.05, default: 1.5 },
    ],
    apply: (pts, p) => {
      const m = music();
      const v = Math.min(1, (str(p, 'band', 'level') === 'bass' ? m.bass : m.level) * num(p, 'gain', 1.5));
      const k = num(p, 'floor', 0.15) + (1 - num(p, 'floor', 0.15)) * v;
      return map(pts, (q) => ({ ...q, r: q.r * k, g: q.g * k, b: q.b * k }));
    },
  },
  {
    type: 'audioScale', name: 'Audio Level → Size', category: 'music',
    params: [
      { key: 'band', label: 'Follow', type: 'select', options: ['bass', 'level'], default: 'bass' },
      { key: 'min', label: 'Smallest', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.5 },
      { key: 'gain', label: 'Sensitivity', type: 'number', min: 0.2, max: 5, step: 0.05, default: 1.5 },
    ],
    apply: (pts, p) => {
      const m = music();
      const v = Math.min(1, (str(p, 'band', 'bass') === 'bass' ? m.bass : m.level) * num(p, 'gain', 1.5));
      const s = num(p, 'min', 0.5) + (1 - num(p, 'min', 0.5)) * v;
      return map(pts, (q) => ({ ...q, x: q.x * s, y: q.y * s }));
    },
  },
];

export const EFFECT_MAP: Record<string, EffectDef> = Object.fromEntries(EFFECTS.map((e) => [e.type, e]));

export function effectDefaults(type: string): Params {
  const d = EFFECT_MAP[type];
  const p: Params = {};
  if (d) for (const k of d.params) p[k.key] = k.default;
  return p;
}

export function newEffect(type: string, params: Params = {}): EffectInstance {
  return { id: uid('fx'), type, enabled: true, params: { ...effectDefaults(type), ...params } };
}

export function applyEffects(points: LaserPoint[], effects: EffectInstance[] | undefined, t: number): LaserPoint[] {
  if (!effects || !effects.length) return points;
  let pts = points;
  for (const e of effects) {
    if (!e.enabled) continue;
    const d = EFFECT_MAP[e.type];
    if (!d) continue;
    try {
      pts = d.apply(pts, { ...effectDefaults(e.type), ...e.params }, t);
    } catch {
      /* an effect failure must never break output; skip it */
    }
  }
  return pts;
}

export function scaleIntensity(points: LaserPoint[], k: number): LaserPoint[] {
  if (k >= 0.999) return points;
  return points.map((q) => ({ ...q, r: q.r * k, g: q.g * k, b: q.b * k }));
}

export { centroid };
