// Procedural laser content: graphics, text, live patterns and beam effects.
// Every generator is a pure function of time (seconds) and parameters.

import type { LaserPoint, ParamDef, Params } from './types';
import { bool, hexToRgb, hsvToRgb, num, str, TAU } from './util';
import { textPaths, textWidth } from './font';

export interface GeneratorDef {
  id: string;
  name: string;
  category: 'graphic' | 'text' | 'pattern' | 'beam';
  /** beam content produces static/near-static beams and is restricted by projector safety */
  beam: boolean;
  description: string;
  params: ParamDef[];
  render(t: number, p: Params): LaserPoint[];
}

type Stroke = { pts: [number, number][]; closed?: boolean; rgb?: [number, number, number] };

function strokes(list: Stroke[], rgb: [number, number, number]): LaserPoint[] {
  const out: LaserPoint[] = [];
  for (const s of list) {
    if (!s.pts.length) continue;
    const [r, g, b] = s.rgb ?? rgb;
    const pts = s.closed ? [...s.pts, s.pts[0]] : s.pts;
    out.push({ x: pts[0][0], y: pts[0][1], r: 0, g: 0, b: 0, blank: true });
    for (const [x, y] of pts) out.push({ x, y, r, g, b, blank: false });
  }
  return out;
}

function beams(positions: { x: number; y: number; rgb: [number, number, number] }[], dwell: number): LaserPoint[] {
  const out: LaserPoint[] = [];
  const d = Math.max(1, Math.round(dwell));
  for (const p of positions) {
    out.push({ x: p.x, y: p.y, r: 0, g: 0, b: 0, blank: true });
    for (let i = 0; i < d; i++) out.push({ x: p.x, y: p.y, r: p.rgb[0], g: p.rgb[1], b: p.rgb[2], blank: false });
  }
  return out;
}

function colorOf(p: Params, t: number, i = 0, n = 1): [number, number, number] {
  if (bool(p, 'rainbow')) return hsvToRgb(i / Math.max(1, n) + t * num(p, 'hueSpeed', 0.1), 1, 1);
  return hexToRgb(str(p, 'color', '#00ff00'));
}

const C: ParamDef = { key: 'color', label: 'Colour', type: 'color', default: '#00ff00' };
const RAINBOW: ParamDef = { key: 'rainbow', label: 'Rainbow', type: 'bool', default: false };
const SIZE = (d = 0.6): ParamDef => ({ key: 'size', label: 'Size', type: 'number', min: 0.02, max: 1, step: 0.01, default: d });
const SPEED = (d = 0.25, label = 'Speed'): ParamDef => ({ key: 'speed', label, type: 'number', min: -4, max: 4, step: 0.01, default: d, unit: 'rev/s' });

/** deterministic pseudo-random 0..1 (same input → same output, so previews match output) */
function hash(n: number): number {
  const v = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function circlePts(cx: number, cy: number, r: number, n: number, phase = 0): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * TAU;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

export const GENERATORS: GeneratorDef[] = [
  {
    id: 'circle', name: 'Circle', category: 'graphic', beam: false, description: 'A circle',
    params: [SIZE(0.5), { key: 'points', label: 'Segments', type: 'number', min: 8, max: 200, step: 1, default: 60 }, C, RAINBOW],
    render: (t, p) => {
      const n = num(p, 'points', 60);
      if (bool(p, 'rainbow')) {
        const pts = circlePts(0, 0, num(p, 'size', 0.5), n);
        return strokes(pts.map((q, i) => ({ pts: [q, pts[(i + 1) % n]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]).filter((x, i, a) => !(x.blank && i > 0 && a[i - 1].x === x.x && a[i - 1].y === x.y));
      }
      return strokes([{ pts: circlePts(0, 0, num(p, 'size', 0.5), n), closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'polygon', name: 'Polygon', category: 'graphic', beam: false, description: 'Regular polygon, optionally rotating',
    params: [SIZE(0.5), { key: 'sides', label: 'Sides', type: 'number', min: 3, max: 12, step: 1, default: 3 }, SPEED(0.1, 'Rotation'), C, RAINBOW],
    render: (t, p) => {
      const n = Math.round(num(p, 'sides', 3));
      const pts = circlePts(0, 0, num(p, 'size', 0.5), n, Math.PI / 2 + t * num(p, 'speed') * TAU);
      if (bool(p, 'rainbow')) return strokes(pts.map((q, i) => ({ pts: [q, pts[(i + 1) % n]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts, closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'star', name: 'Star', category: 'graphic', beam: false, description: 'Star with adjustable spikes',
    params: [SIZE(0.55), { key: 'spikes', label: 'Spikes', type: 'number', min: 3, max: 12, step: 1, default: 5 }, { key: 'inner', label: 'Inner ratio', type: 'number', min: 0.1, max: 0.9, step: 0.01, default: 0.45 }, SPEED(0.05, 'Rotation'), C, RAINBOW],
    render: (t, p) => {
      const n = Math.round(num(p, 'spikes', 5)) * 2;
      const R = num(p, 'size', 0.55), ri = R * num(p, 'inner', 0.45);
      const rot = Math.PI / 2 + t * num(p, 'speed') * TAU;
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) { const a = rot + (i / n) * TAU; const r = i % 2 ? ri : R; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
      if (bool(p, 'rainbow')) return strokes(pts.map((q, i) => ({ pts: [q, pts[(i + 1) % n]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts, closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'line', name: 'Line', category: 'graphic', beam: false, description: 'Straight line, optionally rotating',
    params: [SIZE(0.8), { key: 'angle', label: 'Angle', type: 'number', min: 0, max: 360, step: 1, default: 0, unit: '°' }, SPEED(0, 'Rotation'), C],
    render: (t, p) => {
      const a = (num(p, 'angle') / 360 + t * num(p, 'speed')) * TAU;
      const s = num(p, 'size', 0.8);
      return strokes([{ pts: [[-Math.cos(a) * s, -Math.sin(a) * s], [Math.cos(a) * s, Math.sin(a) * s]] }], colorOf(p, t));
    },
  },
  {
    id: 'text', name: 'Text', category: 'text', beam: false, description: 'Laser text, static or scrolling',
    params: [
      { key: 'text', label: 'Text', type: 'text', default: 'RAZNET' },
      { key: 'size', label: 'Height', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.3 },
      { key: 'spacing', label: 'Letter spacing', type: 'number', min: 0, max: 1, step: 0.01, default: 0.2 },
      { key: 'scroll', label: 'Scroll speed', type: 'number', min: -2, max: 2, step: 0.01, default: 0, unit: 'u/s' },
      { key: 'window', label: 'Scroll window', type: 'number', min: 0.2, max: 2, step: 0.01, default: 1.6 },
      C, RAINBOW,
    ],
    render: (t, p) => {
      const text = str(p, 'text', 'RAZNET');
      const size = num(p, 'size', 0.3), sp = num(p, 'spacing', 0.2);
      const scroll = num(p, 'scroll');
      let st = textPaths(text, size, sp);
      if (scroll !== 0) {
        const w = textWidth(text, size, sp), win = num(p, 'window', 1.6);
        const span = w + win;
        // text enters from the right edge of the window and leaves on the left (reverse for negative speed)
        const shift = span / 2 - ((((t * scroll) % span) + span) % span);
        st = st.map((s) => s.map(([x, y]) => [x + shift, y] as [number, number]))
          .map((s) => s.filter(([x]) => Math.abs(x) <= win / 2))
          .filter((s) => s.length > 1);
      }
      const n = st.length;
      return strokes(st.map((pts, i) => ({ pts, rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined })), colorOf(p, t));
    },
  },
  {
    id: 'wave', name: 'Sine Wave', category: 'pattern', beam: false, description: 'Travelling sine wave line',
    params: [
      { key: 'amplitude', label: 'Amplitude', type: 'number', min: 0, max: 1, step: 0.01, default: 0.3 },
      { key: 'cycles', label: 'Cycles', type: 'number', min: 0.25, max: 8, step: 0.05, default: 2 },
      SPEED(0.5), { key: 'width', label: 'Width', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.9 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = 80, w = num(p, 'width', 0.9), A = num(p, 'amplitude', 0.3), k = num(p, 'cycles', 2);
      const pts: [number, number][] = [];
      for (let i = 0; i <= n; i++) { const u = i / n; pts.push([-w + 2 * w * u, A * Math.sin((u * k - t * num(p, 'speed', 0.5)) * TAU)]); }
      if (bool(p, 'rainbow')) return strokes(pts.slice(0, -1).map((q, i) => ({ pts: [q, pts[i + 1]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts }], colorOf(p, t));
    },
  },
  {
    id: 'lissajous', name: 'Lissajous', category: 'pattern', beam: false, description: 'Animated Lissajous figure',
    params: [SIZE(0.6), { key: 'a', label: 'Freq A', type: 'number', min: 1, max: 9, step: 1, default: 3 }, { key: 'b', label: 'Freq B', type: 'number', min: 1, max: 9, step: 1, default: 2 }, SPEED(0.1, 'Phase speed'), C, RAINBOW],
    render: (t, p) => {
      const n = 200, s = num(p, 'size', 0.6), a = num(p, 'a', 3), b = num(p, 'b', 2), ph = t * num(p, 'speed', 0.1) * TAU;
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) { const u = (i / n) * TAU; pts.push([s * Math.sin(a * u + ph), s * Math.sin(b * u)]); }
      if (bool(p, 'rainbow')) return strokes(pts.map((q, i) => ({ pts: [q, pts[(i + 1) % n]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts, closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'spiral', name: 'Spiral', category: 'pattern', beam: false, description: 'Rotating spiral',
    params: [SIZE(0.6), { key: 'turns', label: 'Turns', type: 'number', min: 1, max: 10, step: 0.5, default: 4 }, SPEED(0.2, 'Rotation'), C, RAINBOW],
    render: (t, p) => {
      const n = 220, s = num(p, 'size', 0.6), turns = num(p, 'turns', 4), rot = t * num(p, 'speed', 0.2) * TAU;
      const pts: [number, number][] = [];
      for (let i = 0; i <= n; i++) { const u = i / n; const a = rot + u * turns * TAU; pts.push([Math.cos(a) * s * u, Math.sin(a) * s * u]); }
      if (bool(p, 'rainbow')) return strokes(pts.slice(0, -1).map((q, i) => ({ pts: [q, pts[i + 1]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts }], colorOf(p, t));
    },
  },
  {
    id: 'rose', name: 'Flower', category: 'pattern', beam: false, description: 'Rose curve flower',
    params: [SIZE(0.6), { key: 'petals', label: 'Petals', type: 'number', min: 2, max: 12, step: 1, default: 5 }, SPEED(0.1, 'Rotation'), C, RAINBOW],
    render: (t, p) => {
      const n = 240, s = num(p, 'size', 0.6), k = num(p, 'petals', 5), rot = t * num(p, 'speed', 0.1) * TAU;
      const pts: [number, number][] = [];
      const period = k % 2 ? Math.PI : TAU;
      for (let i = 0; i < n; i++) { const a = (i / n) * period; const r = s * Math.cos(k * a); pts.push([Math.cos(a + rot) * r, Math.sin(a + rot) * r]); }
      if (bool(p, 'rainbow')) return strokes(pts.map((q, i) => ({ pts: [q, pts[(i + 1) % n]], rgb: colorOf(p, t, i, n) })), [1, 1, 1]);
      return strokes([{ pts, closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'grid', name: 'Grid', category: 'pattern', beam: false, description: 'Line grid (also useful for alignment)',
    params: [SIZE(0.8), { key: 'cols', label: 'Columns', type: 'number', min: 1, max: 12, step: 1, default: 4 }, { key: 'rows', label: 'Rows', type: 'number', min: 1, max: 12, step: 1, default: 4 }, C],
    render: (t, p) => {
      const s = num(p, 'size', 0.8), c = Math.round(num(p, 'cols', 4)), r = Math.round(num(p, 'rows', 4));
      const st: Stroke[] = [];
      for (let i = 0; i <= c; i++) { const x = -s + (2 * s * i) / c; st.push({ pts: i % 2 ? [[x, s], [x, -s]] : [[x, -s], [x, s]] }); }
      for (let j = 0; j <= r; j++) { const y = -s + (2 * s * j) / r; st.push({ pts: j % 2 ? [[s, y], [-s, y]] : [[-s, y], [s, y]] }); }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'tunnel', name: 'Tunnel', category: 'pattern', beam: false, description: 'Concentric rings flowing outward',
    params: [SIZE(0.7), { key: 'rings', label: 'Rings', type: 'number', min: 1, max: 8, step: 1, default: 4 }, { key: 'sides', label: 'Sides (0=circle)', type: 'number', min: 0, max: 8, step: 1, default: 0 }, SPEED(0.4), C, RAINBOW],
    render: (t, p) => {
      const n = Math.round(num(p, 'rings', 4)), s = num(p, 'size', 0.7), sides = Math.round(num(p, 'sides', 0));
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const u = (((i / n + t * num(p, 'speed', 0.4)) % 1) + 1) % 1;
        const r = s * (0.05 + 0.95 * u);
        const seg = sides >= 3 ? sides : 40;
        st.push({ pts: circlePts(0, 0, r, seg, Math.PI / 2), closed: true, rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'testpattern', name: 'Test Pattern', category: 'graphic', beam: false, description: 'Alignment / colour test pattern (square, circle, RGB bars)',
    params: [SIZE(0.8)],
    render: (_t, p) => {
      const s = num(p, 'size', 0.8);
      return strokes([
        { pts: [[-s, -s], [s, -s], [s, s], [-s, s]], closed: true, rgb: [1, 1, 1] },
        { pts: circlePts(0, 0, s * 0.6, 48), closed: true, rgb: [0, 1, 0] },
        { pts: [[-s * 0.6, -s * 0.85], [-s * 0.2, -s * 0.85]], rgb: [1, 0, 0] },
        { pts: [[-s * 0.2, -s * 0.85], [s * 0.2, -s * 0.85]], rgb: [0, 1, 0] },
        { pts: [[s * 0.2, -s * 0.85], [s * 0.6, -s * 0.85]], rgb: [0, 0, 1] },
        { pts: [[0, -s * 0.15], [0, s * 0.15]], rgb: [1, 1, 1] },
        { pts: [[-s * 0.15, 0], [s * 0.15, 0]], rgb: [1, 1, 1] },
      ], [1, 1, 1]);
    },
  },
  {
    id: 'scanTest', name: 'Scanner Test', category: 'graphic', beam: false, description: 'Commissioning pattern: frame, circle, corner ticks and an R in the top-left to check orientation and scanner tuning',
    params: [SIZE(0.8)],
    render: (_t, p) => {
      const s = num(p, 'size', 0.8);
      const st: Stroke[] = [
        { pts: [[-s, -s], [s, -s], [s, s], [-s, s]], closed: true, rgb: [1, 1, 1] },
        { pts: circlePts(0, 0, s * 0.5, 40), closed: true, rgb: [0, 1, 0] },
        { pts: [[-s * 0.3, 0], [s * 0.3, 0]], rgb: [1, 0, 0] },
        { pts: [[0, -s * 0.3], [0, s * 0.3]], rgb: [0, 0.4, 1] },
        { pts: [[-s * 0.85, -s * 0.85], [-s * 0.55, -s * 0.55]], rgb: [1, 1, 0] },
        { pts: [[s * 0.85, -s * 0.85], [s * 0.55, -s * 0.55]], rgb: [1, 1, 0] },
        { pts: [[s * 0.85, s * 0.85], [s * 0.55, s * 0.55]], rgb: [1, 1, 0] },
      ];
      // an "R" in the top-left corner: readable only when orientation is correct
      for (const stroke of textPaths('R', s * 0.25, 0.2)) st.push({ pts: stroke.map(([x, y]) => [x - s * 0.72, y + s * 0.72] as [number, number]), rgb: [0, 1, 1] });
      return strokes(st, [1, 1, 1]);
    },
  },
  {
    id: 'colourBars', name: 'Colour Bars', category: 'graphic', beam: false, description: 'Commissioning pattern: red, green, blue and white bars for colour balance',
    params: [SIZE(0.7)],
    render: (_t, p) => {
      const s = num(p, 'size', 0.7);
      const cols: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]];
      const st: Stroke[] = [];
      cols.forEach((rgb, i) => {
        const y = s - (i + 0.5) * ((2 * s) / 4);
        for (let k = 0; k < 3; k++) { const yy = y + (k - 1) * 0.02; st.push({ pts: k % 2 ? [[s, yy], [-s, yy]] : [[-s, yy], [s, yy]], rgb }); }
      });
      return strokes(st, [1, 1, 1]);
    },
  },
  // ------------------------------------------------------------- beam effects
  {
    id: 'beamFan', name: 'Beam Fan', category: 'beam', beam: true, description: 'Fan of static beams sweeping side to side',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 1, max: 16, step: 1, default: 7 },
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      SPEED(0.2, 'Sweep'), { key: 'sweep', label: 'Sweep amount', type: 'number', min: 0, max: 1, step: 0.01, default: 0.2 },
      { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 18 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 7)), w = num(p, 'width', 0.8);
      const sw = Math.sin(t * num(p, 'speed', 0.2) * TAU) * num(p, 'sweep', 0.2);
      const pos = Array.from({ length: n }, (_, i) => ({ x: (n === 1 ? 0 : -w + (2 * w * i) / (n - 1)) + sw, y: num(p, 'y', 0.3), rgb: colorOf(p, t, i, n) }));
      return beams(pos, num(p, 'dwell', 18));
    },
  },
  {
    id: 'beamWave', name: 'Beam Wave', category: 'beam', beam: true, description: 'Beams rising and falling in a wave',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 2, max: 16, step: 1, default: 8 },
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'amplitude', label: 'Wave height', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 },
      { key: 'y', label: 'Centre height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      SPEED(0.5), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 16 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 8)), w = num(p, 'width', 0.8), A = num(p, 'amplitude', 0.25);
      const pos = Array.from({ length: n }, (_, i) => ({
        x: -w + (2 * w * i) / (n - 1),
        y: num(p, 'y', 0.3) + A * Math.sin((i / n - t * num(p, 'speed', 0.5)) * TAU),
        rgb: colorOf(p, t, i, n),
      }));
      return beams(pos, num(p, 'dwell', 16));
    },
  },
  {
    id: 'beamRotate', name: 'Rotating Beams', category: 'beam', beam: true, description: 'Beams arranged in a ring, rotating',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 1, max: 16, step: 1, default: 6 },
      { key: 'radius', label: 'Radius', type: 'number', min: 0, max: 1, step: 0.01, default: 0.4 },
      SPEED(0.15, 'Rotation'), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 18 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 6)), r = num(p, 'radius', 0.4), rot = t * num(p, 'speed', 0.15) * TAU;
      return beams(circlePts(0, 0, r, n, rot).map(([x, y], i) => ({ x, y, rgb: colorOf(p, t, i, n) })), num(p, 'dwell', 18));
    },
  },
  {
    id: 'beamPulse', name: 'Pulsing Beams', category: 'beam', beam: true, description: 'Beam row that pulses on and off in sequence',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 2, max: 16, step: 1, default: 6 },
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.7 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      { key: 'rate', label: 'Chase rate', type: 'number', min: 0.1, max: 10, step: 0.1, default: 2, unit: 'Hz' },
      { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 18 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 6)), w = num(p, 'width', 0.7);
      const active = Math.floor(t * num(p, 'rate', 2) * n) % n;
      const pos = Array.from({ length: n }, (_, i) => ({ x: -w + (2 * w * i) / (n - 1), y: num(p, 'y', 0.3), rgb: (i === active ? colorOf(p, t, i, n) : [0, 0, 0]) as [number, number, number] }));
      return beams(pos.filter((q) => q.rgb[0] + q.rgb[1] + q.rgb[2] > 0), num(p, 'dwell', 18));
    },
  },
  {
    id: 'beamCone', name: 'Cone', category: 'beam', beam: true, description: 'Small circle – appears as a cone in haze',
    params: [
      { key: 'radius', label: 'Cone radius', type: 'number', min: 0.01, max: 0.5, step: 0.005, default: 0.06 },
      { key: 'x', label: 'X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Y', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      { key: 'orbit', label: 'Orbit radius', type: 'number', min: 0, max: 1, step: 0.01, default: 0 },
      SPEED(0.1, 'Orbit speed'), C,
    ],
    render: (t, p) => {
      const a = t * num(p, 'speed', 0.1) * TAU, o = num(p, 'orbit');
      const cx = num(p, 'x') + Math.cos(a) * o, cy = num(p, 'y', 0.3) + Math.sin(a) * o;
      return strokes([{ pts: circlePts(cx, cy, num(p, 'radius', 0.06), 24), closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'beamSheet', name: 'Light Sheet', category: 'beam', beam: true, description: 'Fast horizontal line – a flat sheet of light in haze',
    params: [
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.4 },
      { key: 'tilt', label: 'Tilt amount', type: 'number', min: 0, max: 0.5, step: 0.01, default: 0.1 },
      SPEED(0.1, 'Tilt speed'), C,
    ],
    render: (t, p) => {
      const w = num(p, 'width', 0.8), y = num(p, 'y', 0.4), tl = Math.sin(t * num(p, 'speed', 0.1) * TAU) * num(p, 'tilt', 0.1);
      return strokes([{ pts: [[-w, y - tl], [w, y + tl]] }, { pts: [[w, y + tl], [-w, y - tl]] }], colorOf(p, t));
    },
  },
  {
    id: 'beamTunnel', name: 'Tunnel Cone', category: 'beam', beam: true, description: 'Large circle with a moving gap – the classic tunnel beam',
    params: [
      { key: 'radius', label: 'Radius', type: 'number', min: 0.05, max: 0.8, step: 0.01, default: 0.35 },
      { key: 'gap', label: 'Gap', type: 'number', min: 0, max: 0.9, step: 0.01, default: 0.25 },
      SPEED(0.3, 'Rotation'), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = 60, r = num(p, 'radius', 0.35), gap = num(p, 'gap', 0.25), rot = t * num(p, 'speed', 0.3) * TAU;
      const m = Math.max(2, Math.round(n * (1 - gap)));
      const pts: [number, number][] = [];
      for (let i = 0; i <= m; i++) { const a = rot + (i / n) * TAU; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
      if (bool(p, 'rainbow')) return strokes(pts.slice(0, -1).map((q, i) => ({ pts: [q, pts[i + 1]], rgb: colorOf(p, t, i, m) })), [1, 1, 1]);
      return strokes([{ pts }], colorOf(p, t));
    },
  },
  // ------------------------------------------------------------- additional beam effects
  {
    id: 'beamScan', name: 'Beam Scanner', category: 'beam', beam: true, description: 'Beams sweeping side to side like moving-head scanners',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 1, max: 8, step: 1, default: 2 },
      { key: 'width', label: 'Sweep width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      { key: 'spread', label: 'Beam spacing', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 },
      { key: 'shape', label: 'Motion', type: 'select', options: ['sine', 'triangle'], default: 'sine' },
      SPEED(0.3, 'Sweep rate'), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 16 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 2)), w = num(p, 'width', 0.8), sp = num(p, 'spread', 0.25);
      const ph = t * num(p, 'speed', 0.3);
      const u = str(p, 'shape', 'sine') === 'triangle' ? 1 - 4 * Math.abs((((ph % 1) + 1) % 1) - 0.5) : Math.sin(ph * TAU);
      return beams(Array.from({ length: n }, (_, i) => ({ x: Math.max(-1, Math.min(1, u * w + (i - (n - 1) / 2) * sp)), y: num(p, 'y', 0.3), rgb: colorOf(p, t, i, n) })), num(p, 'dwell', 16));
    },
  },
  {
    id: 'beamCross', name: 'Beam Cross', category: 'beam', beam: true, description: 'Two crossing beam lines rotating around the centre',
    params: [
      { key: 'perArm', label: 'Beams per line', type: 'number', min: 2, max: 8, step: 1, default: 4 },
      SIZE(0.5), SPEED(0.1, 'Rotation'), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 14 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'perArm', 4)), s = num(p, 'size', 0.5), rot = t * num(p, 'speed', 0.1) * TAU;
      const pos: { x: number; y: number; rgb: [number, number, number] }[] = [];
      for (let arm = 0; arm < 2; arm++) {
        const a = rot + (arm * Math.PI) / 2 + Math.PI / 4;
        for (let i = 0; i < n; i++) { const r = -s + (2 * s * i) / (n - 1); pos.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, rgb: colorOf(p, t, arm * n + i, 2 * n) }); }
      }
      return beams(pos, num(p, 'dwell', 14));
    },
  },
  {
    id: 'beamGrid', name: 'Beam Matrix', category: 'beam', beam: true, description: 'Matrix of beams with chase, checker and random modes',
    params: [
      { key: 'cols', label: 'Columns', type: 'number', min: 2, max: 8, step: 1, default: 4 },
      { key: 'rows', label: 'Rows', type: 'number', min: 1, max: 6, step: 1, default: 3 },
      SIZE(0.6), { key: 'mode', label: 'Mode', type: 'select', options: ['all', 'chase', 'checker', 'random', 'rows'], default: 'chase' },
      { key: 'rate', label: 'Rate', type: 'number', min: 0.1, max: 10, step: 0.1, default: 2, unit: 'Hz' },
      { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 12 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const c = Math.round(num(p, 'cols', 4)), r = Math.round(num(p, 'rows', 3)), s = num(p, 'size', 0.6), mode = str(p, 'mode', 'chase');
      const step = Math.floor(t * num(p, 'rate', 2));
      const pos: { x: number; y: number; rgb: [number, number, number] }[] = [];
      for (let j = 0; j < r; j++) for (let i = 0; i < c; i++) {
        const idx = j * c + i;
        let on = true;
        if (mode === 'chase') on = idx === step % (c * r);
        else if (mode === 'checker') on = (i + j + step) % 2 === 0;
        else if (mode === 'random') on = hash(idx * 7919 + step * 104729) > 0.55;
        else if (mode === 'rows') on = j === step % r;
        if (!on) continue;
        pos.push({ x: c === 1 ? 0 : -s + (2 * s * i) / (c - 1), y: r === 1 ? 0 : -s + (2 * s * j) / (r - 1), rgb: colorOf(p, t, idx, c * r) });
      }
      return beams(pos, num(p, 'dwell', 12));
    },
  },
  {
    id: 'beamSpiral', name: 'Spiral Beams', category: 'beam', beam: true, description: 'Beams arranged on rotating spiral arms',
    params: [
      { key: 'arms', label: 'Arms', type: 'number', min: 1, max: 6, step: 1, default: 3 },
      { key: 'perArm', label: 'Beams per arm', type: 'number', min: 2, max: 6, step: 1, default: 3 },
      SIZE(0.6), SPEED(0.15, 'Rotation'), { key: 'twist', label: 'Twist', type: 'number', min: 0, max: 2, step: 0.01, default: 0.6 },
      { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 12 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const arms = Math.round(num(p, 'arms', 3)), per = Math.round(num(p, 'perArm', 3)), s = num(p, 'size', 0.6), tw = num(p, 'twist', 0.6), rot = t * num(p, 'speed', 0.15) * TAU;
      const pos: { x: number; y: number; rgb: [number, number, number] }[] = [];
      for (let a = 0; a < arms; a++) for (let i = 1; i <= per; i++) {
        const r = (s * i) / per, ang = rot + (a / arms) * TAU + tw * (i / per) * Math.PI;
        pos.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r, rgb: colorOf(p, t, a * per + i, arms * per) });
      }
      return beams(pos, num(p, 'dwell', 12));
    },
  },
  {
    id: 'beamTwinkle', name: 'Beam Twinkle', category: 'beam', beam: true, description: 'Beams popping on at random positions',
    params: [
      { key: 'count', label: 'Beams at once', type: 'number', min: 1, max: 16, step: 1, default: 6 },
      { key: 'width', label: 'Area width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'height', label: 'Area height', type: 'number', min: 0, max: 1, step: 0.01, default: 0.3 },
      { key: 'y', label: 'Area centre Y', type: 'number', min: -1, max: 1, step: 0.01, default: 0.4 },
      { key: 'rate', label: 'Change rate', type: 'number', min: 0.2, max: 20, step: 0.1, default: 4, unit: 'Hz' },
      { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 14 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 6)), w = num(p, 'width', 0.8), h = num(p, 'height', 0.3), cy = num(p, 'y', 0.4);
      const step = Math.floor(t * num(p, 'rate', 4));
      return beams(Array.from({ length: n }, (_, i) => ({
        x: (hash(step * 131 + i * 17) * 2 - 1) * w,
        y: cy + (hash(step * 977 + i * 31) * 2 - 1) * h,
        rgb: colorOf(p, t, i + step, n),
      })), num(p, 'dwell', 14));
    },
  },
  {
    id: 'beamZigzag', name: 'Beam Zigzag', category: 'beam', beam: true, description: 'Alternate beams moving up and down in opposition',
    params: [
      { key: 'count', label: 'Beams', type: 'number', min: 2, max: 16, step: 1, default: 8 },
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.8 },
      { key: 'amplitude', label: 'Travel', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 },
      { key: 'y', label: 'Centre height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.3 },
      SPEED(0.5, 'Rate'), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 14 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 8)), w = num(p, 'width', 0.8), A = num(p, 'amplitude', 0.25);
      const v = Math.sin(t * num(p, 'speed', 0.5) * TAU) * A;
      return beams(Array.from({ length: n }, (_, i) => ({ x: -w + (2 * w * i) / (n - 1), y: num(p, 'y', 0.3) + (i % 2 ? v : -v), rgb: colorOf(p, t, i, n) })), num(p, 'dwell', 14));
    },
  },
  {
    id: 'beamRingChase', name: 'Beam Ring Chase', category: 'beam', beam: true, description: 'Ring of beams with a lit segment running around',
    params: [
      { key: 'count', label: 'Beams in ring', type: 'number', min: 4, max: 24, step: 1, default: 12 },
      { key: 'radius', label: 'Radius', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.45 },
      { key: 'lit', label: 'Lit beams', type: 'number', min: 1, max: 12, step: 1, default: 3 },
      SPEED(0.4, 'Chase speed'), { key: 'dwell', label: 'Beam dwell (points)', type: 'number', min: 2, max: 60, step: 1, default: 14 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 12)), lit = Math.round(num(p, 'lit', 3)), r = num(p, 'radius', 0.45);
      const head = Math.floor((((t * num(p, 'speed', 0.4)) % 1) + 1) % 1 * n);
      const pos: { x: number; y: number; rgb: [number, number, number] }[] = [];
      for (let k = 0; k < lit; k++) { const i = (head + k) % n, a = (i / n) * TAU + Math.PI / 2; pos.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, rgb: colorOf(p, t, i, n) }); }
      return beams(pos, num(p, 'dwell', 14));
    },
  },
  // ------------------------------------------------------------- additional animated patterns
  {
    id: 'helix', name: 'DNA Helix', category: 'pattern', beam: false, description: 'Two intertwined strands with rungs, scrolling',
    params: [
      { key: 'width', label: 'Width', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.85 },
      { key: 'amplitude', label: 'Amplitude', type: 'number', min: 0.05, max: 0.8, step: 0.01, default: 0.3 },
      { key: 'turns', label: 'Turns', type: 'number', min: 0.5, max: 6, step: 0.5, default: 2 },
      { key: 'rungs', label: 'Rungs', type: 'number', min: 0, max: 20, step: 1, default: 10 },
      SPEED(0.3), C, { key: 'color2', label: 'Second strand colour', type: 'color', default: '#ff00ff' }, RAINBOW,
    ],
    render: (t, p) => {
      const n = 70, w = num(p, 'width', 0.85), A = num(p, 'amplitude', 0.3), k = num(p, 'turns', 2), ph = t * num(p, 'speed', 0.3) * TAU;
      const c1 = colorOf(p, t), c2: [number, number, number] = bool(p, 'rainbow') ? colorOf(p, t + 0.5) : hexToRgb(str(p, 'color2', '#ff00ff'));
      const y = (u: number, o: number) => A * Math.sin(u * k * TAU + ph + o);
      const s1: [number, number][] = [], s2: [number, number][] = [];
      for (let i = 0; i <= n; i++) { const u = i / n; s1.push([-w + 2 * w * u, y(u, 0)]); s2.push([w - 2 * w * u, y(1 - u, Math.PI)]); }
      const st: Stroke[] = [{ pts: s1, rgb: c1 }, { pts: s2, rgb: c2 }];
      const rn = Math.round(num(p, 'rungs', 10));
      for (let i = 0; i < rn; i++) { const u = (i + 0.5) / rn, x = -w + 2 * w * u; st.push({ pts: [[x, y(u, 0)], [x, y(u, Math.PI)]], rgb: [0.6, 0.6, 0.6] }); }
      return strokes(st, c1);
    },
  },
  {
    id: 'radar', name: 'Radar', category: 'pattern', beam: false, description: 'Radar screen with rotating sweep and trail',
    params: [SIZE(0.6), SPEED(0.3, 'Sweep speed'), { key: 'trail', label: 'Trail lines', type: 'number', min: 0, max: 8, step: 1, default: 4 }, C],
    render: (t, p) => {
      const s = num(p, 'size', 0.6), a = t * num(p, 'speed', 0.3) * TAU, rgb = colorOf(p, t);
      const st: Stroke[] = [{ pts: circlePts(0, 0, s, 48), closed: true }, { pts: circlePts(0, 0, s * 0.5, 32), closed: true, rgb: rgb.map((v) => v * 0.5) as [number, number, number] }];
      const tr = Math.round(num(p, 'trail', 4));
      for (let i = 0; i <= tr; i++) {
        const aa = -a + (i * 0.12), k = 1 - i / (tr + 1);
        st.push({ pts: [[0, 0], [Math.cos(aa) * s, Math.sin(aa) * s]], rgb: rgb.map((v) => v * k) as [number, number, number] });
      }
      return strokes(st, rgb);
    },
  },
  {
    id: 'equalizer', name: 'Equalizer', category: 'pattern', beam: false, description: 'Animated spectrum bars',
    params: [
      { key: 'bars', label: 'Bars', type: 'number', min: 3, max: 16, step: 1, default: 8 },
      { key: 'width', label: 'Width', type: 'number', min: 0.2, max: 1, step: 0.01, default: 0.8 },
      { key: 'height', label: 'Height', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.6 },
      SPEED(1, 'Rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'bars', 8)), w = num(p, 'width', 0.8), h = num(p, 'height', 0.6), sp = num(p, 'speed', 1);
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const x = -w + ((2 * w) / n) * (i + 0.5), bw = (w / n) * 0.7;
        const v = 0.15 + 0.85 * Math.abs(Math.sin(t * sp * (1.3 + 0.37 * i) + i * 1.7) * Math.cos(t * sp * 0.7 + i));
        const top = -h + 2 * h * v;
        st.push({ pts: [[x - bw, -h], [x - bw, top], [x + bw, top], [x + bw, -h]], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'spirograph', name: 'Spirograph', category: 'pattern', beam: false, description: 'Hypotrochoid curve that draws and rotates',
    params: [
      SIZE(0.6), { key: 'R', label: 'Outer ratio', type: 'number', min: 2, max: 12, step: 1, default: 5 },
      { key: 'r', label: 'Inner ratio', type: 'number', min: 1, max: 9, step: 1, default: 3 },
      { key: 'd', label: 'Pen offset', type: 'number', min: 0.1, max: 2, step: 0.05, default: 1.2 },
      SPEED(0.05, 'Rotation'), { key: 'draw', label: 'Draw-on speed', type: 'number', min: 0, max: 2, step: 0.01, default: 0 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const R = num(p, 'R', 5), r = num(p, 'r', 3), d = num(p, 'd', 1.2), s = num(p, 'size', 0.6), rot = t * num(p, 'speed', 0.05) * TAU;
      const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
      const period = (r / gcd(R, r)) * TAU;
      const n = 260, drawSp = num(p, 'draw', 0);
      const frac = drawSp > 0 ? 0.05 + 0.95 * (0.5 - 0.5 * Math.cos(t * drawSp * TAU)) : 1;
      const m = Math.max(2, Math.round(n * frac));
      const scale = s / (R - r + d);
      const pts: [number, number][] = [];
      for (let i = 0; i <= m; i++) {
        const th = (i / n) * period;
        const x = (R - r) * Math.cos(th) + d * Math.cos(((R - r) / r) * th), y = (R - r) * Math.sin(th) - d * Math.sin(((R - r) / r) * th);
        pts.push([(x * Math.cos(rot) - y * Math.sin(rot)) * scale, (x * Math.sin(rot) + y * Math.cos(rot)) * scale]);
      }
      if (bool(p, 'rainbow')) return strokes(pts.slice(0, -1).map((q, i) => ({ pts: [q, pts[i + 1]], rgb: colorOf(p, t, i, m) })), [1, 1, 1]);
      return strokes([{ pts }], colorOf(p, t));
    },
  },
  {
    id: 'waveGrid', name: 'Wave Grid', category: 'pattern', beam: false, description: 'Stacked horizontal lines rippling like a flag',
    params: [
      { key: 'lines', label: 'Lines', type: 'number', min: 2, max: 10, step: 1, default: 5 },
      SIZE(0.7), { key: 'amplitude', label: 'Ripple', type: 'number', min: 0, max: 0.4, step: 0.01, default: 0.1 },
      SPEED(0.5), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'lines', 5)), s = num(p, 'size', 0.7), A = num(p, 'amplitude', 0.1), sp = num(p, 'speed', 0.5);
      const st: Stroke[] = [];
      for (let j = 0; j < n; j++) {
        const y0 = n === 1 ? 0 : -s + (2 * s * j) / (n - 1);
        const pts: [number, number][] = [];
        for (let i = 0; i <= 40; i++) { const u = i / 40, x = -s + 2 * s * u; pts.push([x, y0 + A * Math.sin((u * 2 - t * sp) * TAU + j * 0.6)]); }
        st.push({ pts: j % 2 ? pts.reverse() : pts, rgb: bool(p, 'rainbow') ? colorOf(p, t, j, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sunburst', name: 'Sunburst', category: 'pattern', beam: false, description: 'Radial rays that grow and shrink in sequence',
    params: [
      { key: 'rays', label: 'Rays', type: 'number', min: 4, max: 24, step: 1, default: 12 },
      SIZE(0.7), { key: 'inner', label: 'Inner radius', type: 'number', min: 0, max: 0.5, step: 0.01, default: 0.1 },
      SPEED(0.5, 'Pulse'), { key: 'spin', label: 'Spin', type: 'number', min: -2, max: 2, step: 0.01, default: 0.05 }, C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'rays', 12)), s = num(p, 'size', 0.7), r0 = num(p, 'inner', 0.1), sp = num(p, 'speed', 0.5), rot = t * num(p, 'spin', 0.05) * TAU;
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * TAU, len = r0 + (s - r0) * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin((t * sp - i / n) * TAU)));
        st.push({ pts: [[Math.cos(a) * r0, Math.sin(a) * r0], [Math.cos(a) * len, Math.sin(a) * len]], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'heart', name: 'Beating Heart', category: 'graphic', beam: false, description: 'Heart shape with a heartbeat pulse',
    params: [SIZE(0.5), { key: 'bpm', label: 'Beats per minute', type: 'number', min: 20, max: 200, step: 1, default: 90 }, { key: 'beat', label: 'Beat strength', type: 'number', min: 0, max: 0.5, step: 0.01, default: 0.15 }, { ...C, default: '#ff0030' }],
    render: (t, p) => {
      const n = 80, bt = (t * num(p, 'bpm', 90)) / 60, ph = bt - Math.floor(bt);
      const k = 1 + num(p, 'beat', 0.15) * (Math.exp(-ph * 14) + 0.6 * Math.exp(-Math.max(0, ph - 0.22) * 14) * (ph > 0.22 ? 1 : 0));
      const s = (num(p, 'size', 0.5) * k) / 17;
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        pts.push([16 * Math.pow(Math.sin(a), 3) * s, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * s]);
      }
      return strokes([{ pts, closed: true }], colorOf(p, t));
    },
  },
  {
    id: 'infinity', name: 'Infinity Chase', category: 'pattern', beam: false, description: 'Figure-of-eight with a travelling colour chase',
    params: [SIZE(0.7), SPEED(0.4, 'Chase speed'), { key: 'length', label: 'Lit fraction', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.5 }, C, RAINBOW],
    render: (t, p) => {
      const n = 120, s = num(p, 'size', 0.7), head = (((t * num(p, 'speed', 0.4)) % 1) + 1) % 1, len = num(p, 'length', 0.5);
      const pts: [number, number][] = [];
      for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, d = 1 + Math.sin(a) ** 2; pts.push([(s * Math.cos(a)) / d, (s * Math.sin(a) * Math.cos(a)) / d]); }
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const u = i / n, dist = (((head - u) % 1) + 1) % 1;
        if (dist >= len) continue;
        const k = 1 - dist / len;
        const base = colorOf(p, t, i, n);
        st.push({ pts: [pts[i], pts[i + 1]], rgb: [base[0] * k, base[1] * k, base[2] * k] });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  // ------------------------------------------------------------- light-sheet effects
  {
    id: 'sheetMulti', name: 'Multi Sheet', category: 'beam', beam: true, description: 'Stacked parallel light sheets – static, breathing, scrolling or see-saw',
    params: [
      { key: 'count', label: 'Sheets', type: 'number', min: 1, max: 8, step: 1, default: 3 },
      { key: 'width', label: 'Width', type: 'number', min: 0.05, max: 1, step: 0.01, default: 0.85 },
      { key: 'y', label: 'Centre height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.45 },
      { key: 'spacing', label: 'Spacing', type: 'number', min: 0, max: 0.5, step: 0.005, default: 0.12 },
      { key: 'tilt', label: 'Tilt', type: 'number', min: -45, max: 45, step: 1, default: 0, unit: '°' },
      { key: 'motion', label: 'Motion', type: 'select', options: ['static', 'breathe', 'scroll', 'seesaw', 'converge'], default: 'static' },
      SPEED(0.25, 'Motion rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 3)), w = num(p, 'width', 0.85), cy = num(p, 'y', 0.45), motion = str(p, 'motion', 'static'), sp0 = num(p, 'spacing', 0.12), rate = num(p, 'speed', 0.25);
      let sp = sp0;
      if (motion === 'breathe') sp = sp0 * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * rate * TAU)));
      if (motion === 'converge') sp = sp0 * Math.abs(Math.sin(t * rate * Math.PI));
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        let y = cy + (i - (n - 1) / 2) * sp;
        if (motion === 'scroll') { const band = sp0 * n; y = cy - band / 2 + ((((i * sp0 + t * rate * band) % band) + band) % band); }
        const tiltDeg = num(p, 'tilt') + (motion === 'seesaw' ? (i % 2 ? 1 : -1) * 12 * Math.sin(t * rate * TAU) : 0);
        const dy = Math.tan((tiltDeg * Math.PI) / 180) * w;
        const a: [number, number] = [-w, y - dy], b: [number, number] = [w, y + dy];
        st.push({ pts: i % 2 ? [b, a] : [a, b], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sheetWave', name: 'Liquid Sky', category: 'beam', beam: true, description: 'Rippling light sheet – the classic liquid-sky wave',
    params: [
      { key: 'width', label: 'Width', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.9 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.5 },
      { key: 'amplitude', label: 'Ripple height', type: 'number', min: 0, max: 0.4, step: 0.005, default: 0.06 },
      { key: 'cycles', label: 'Ripples', type: 'number', min: 0.5, max: 8, step: 0.25, default: 2 },
      { key: 'layers', label: 'Layers', type: 'number', min: 1, max: 4, step: 1, default: 1 },
      { key: 'gap', label: 'Layer gap', type: 'number', min: 0, max: 0.3, step: 0.005, default: 0.08 },
      SPEED(0.4, 'Ripple speed'), C, RAINBOW,
    ],
    render: (t, p) => {
      const w = num(p, 'width', 0.9), A = num(p, 'amplitude', 0.06), k = num(p, 'cycles', 2), sp = num(p, 'speed', 0.4), L = Math.round(num(p, 'layers', 1)), gap = num(p, 'gap', 0.08);
      const st: Stroke[] = [];
      for (let l = 0; l < L; l++) {
        const y0 = num(p, 'y', 0.5) + (l - (L - 1) / 2) * gap;
        const pts: [number, number][] = [];
        for (let i = 0; i <= 60; i++) { const u = i / 60; pts.push([-w + 2 * w * u, y0 + A * Math.sin((u * k - t * sp) * TAU + l * 1.3)]); }
        // forward and back along the same path: no blank return, even sheet brightness
        st.push({ pts: [...pts, ...pts.slice().reverse()], rgb: bool(p, 'rainbow') ? colorOf(p, t, l, L) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sheetV', name: 'V Sheet', category: 'beam', beam: true, description: 'Two sheets meeting in a V (or Λ) that opens, closes and swings',
    params: [
      { key: 'length', label: 'Arm length', type: 'number', min: 0.1, max: 1.2, step: 0.01, default: 0.7 },
      { key: 'x', label: 'Apex X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Apex height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.2 },
      { key: 'angle', label: 'Opening', type: 'number', min: 5, max: 170, step: 1, default: 60, unit: '°' },
      { key: 'breathe', label: 'Open/close amount', type: 'number', min: 0, max: 60, step: 1, default: 20, unit: '°' },
      { key: 'swing', label: 'Swing', type: 'number', min: 0, max: 60, step: 1, default: 0, unit: '°' },
      { key: 'inverted', label: 'Inverted (Λ)', type: 'bool', default: false },
      SPEED(0.25, 'Motion rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const L = num(p, 'length', 0.7), ax = num(p, 'x'), ay = num(p, 'y', 0.2), r = num(p, 'speed', 0.25);
      const open = ((num(p, 'angle', 60) + num(p, 'breathe', 20) * Math.sin(t * r * TAU)) * Math.PI) / 180;
      const base = (bool(p, 'inverted') ? -Math.PI / 2 : Math.PI / 2) + (num(p, 'swing') * Math.sin(t * r * 0.5 * TAU) * Math.PI) / 180;
      const a1 = base - open / 2, a2 = base + open / 2;
      const e1: [number, number] = [ax + Math.cos(a1) * L, ay + Math.sin(a1) * L], e2: [number, number] = [ax + Math.cos(a2) * L, ay + Math.sin(a2) * L];
      return strokes([{ pts: [e1, [ax, ay], e2, [ax, ay], e1], rgb: bool(p, 'rainbow') ? colorOf(p, t) : undefined }], colorOf(p, t));
    },
  },
  {
    id: 'sheetRotate', name: 'Rotating Sheet', category: 'beam', beam: true, description: 'Sheet blades rotating or swinging around a pivot',
    params: [
      { key: 'blades', label: 'Blades', type: 'number', min: 1, max: 6, step: 1, default: 1 },
      { key: 'length', label: 'Length', type: 'number', min: 0.1, max: 1.2, step: 0.01, default: 0.8 },
      { key: 'x', label: 'Pivot X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Pivot Y', type: 'number', min: -1, max: 1, step: 0.01, default: 0.4 },
      { key: 'mode', label: 'Motion', type: 'select', options: ['spin', 'swing'], default: 'spin' },
      { key: 'swing', label: 'Swing angle', type: 'number', min: 5, max: 90, step: 1, default: 30, unit: '°' },
      { key: 'centred', label: 'Blade centred on pivot', type: 'bool', default: true },
      SPEED(0.1, 'Rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'blades', 1)), L = num(p, 'length', 0.8), px = num(p, 'x'), py = num(p, 'y', 0.4), r = num(p, 'speed', 0.1);
      const base = str(p, 'mode', 'spin') === 'swing' ? (num(p, 'swing', 30) * Math.sin(t * r * TAU) * Math.PI) / 180 : t * r * TAU;
      const centred = bool(p, 'centred', true);
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const a = base + (i / n) * (centred ? Math.PI : TAU);
        const e: [number, number] = [px + Math.cos(a) * L, py + Math.sin(a) * L];
        const s: [number, number] = centred ? [px - Math.cos(a) * L, py - Math.sin(a) * L] : [px, py];
        st.push({ pts: [s, e, s], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sheetFan', name: 'Sheet Fan', category: 'beam', beam: true, description: 'Fan of sheets radiating from one point, sweeping',
    params: [
      { key: 'count', label: 'Sheets', type: 'number', min: 2, max: 10, step: 1, default: 5 },
      { key: 'spread', label: 'Spread', type: 'number', min: 5, max: 170, step: 1, default: 70, unit: '°' },
      { key: 'length', label: 'Length', type: 'number', min: 0.1, max: 1.5, step: 0.01, default: 0.9 },
      { key: 'x', label: 'Origin X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Origin Y', type: 'number', min: -1, max: 1, step: 0.01, default: -0.2 },
      { key: 'sweep', label: 'Sweep', type: 'number', min: 0, max: 60, step: 1, default: 15, unit: '°' },
      SPEED(0.2, 'Sweep rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const n = Math.round(num(p, 'count', 5)), spr = (num(p, 'spread', 70) * Math.PI) / 180, L = num(p, 'length', 0.9), ox = num(p, 'x'), oy = num(p, 'y', -0.2);
      const sw = (num(p, 'sweep', 15) * Math.sin(t * num(p, 'speed', 0.2) * TAU) * Math.PI) / 180;
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        const a = Math.PI / 2 + sw - spr / 2 + (n === 1 ? 0 : (spr * i) / (n - 1));
        const e: [number, number] = [ox + Math.cos(a) * L, oy + Math.sin(a) * L];
        st.push({ pts: [[ox, oy], e, [ox, oy]], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sheetSegment', name: 'Sheet Chase', category: 'beam', beam: true, description: 'Sheet with lit segments chasing, bouncing or dashed',
    params: [
      { key: 'width', label: 'Width', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.9 },
      { key: 'y', label: 'Height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.45 },
      { key: 'segments', label: 'Segments', type: 'number', min: 1, max: 8, step: 1, default: 1 },
      { key: 'length', label: 'Segment length', type: 'number', min: 0.02, max: 1, step: 0.01, default: 0.3 },
      { key: 'mode', label: 'Mode', type: 'select', options: ['chase', 'bounce', 'grow'], default: 'chase' },
      SPEED(0.4, 'Rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const w = num(p, 'width', 0.9), y = num(p, 'y', 0.45), n = Math.round(num(p, 'segments', 1)), len = num(p, 'length', 0.3), mode = str(p, 'mode', 'chase'), r = num(p, 'speed', 0.4);
      const st: Stroke[] = [];
      for (let i = 0; i < n; i++) {
        let a: number, b: number;
        if (mode === 'grow') { const g = 0.5 + 0.5 * Math.sin(t * r * TAU); const c = -1 + (2 * (i + 0.5)) / n; const h = (g * len * 2) / n + 0.01; a = c - h; b = c + h; }
        else {
          let u = t * r + i / n;
          u = mode === 'bounce' ? 1 - Math.abs(((u % 2) + 2) % 2 - 1) : ((u % 1) + 1) % 1;
          a = -1 + u * (2 + len) - len; b = a + len;
        }
        a = Math.max(-1, a); b = Math.min(1, b);
        if (b <= a) continue;
        st.push({ pts: [[a * w, y], [b * w, y], [a * w, y]], rgb: bool(p, 'rainbow') ? colorOf(p, t, i, n) : undefined });
      }
      return strokes(st, colorOf(p, t));
    },
  },
  {
    id: 'sheetScan', name: 'Scanning Sheet', category: 'beam', beam: true, description: 'Sheet moving up and down through the haze',
    params: [
      { key: 'width', label: 'Width', type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.9 },
      { key: 'yMin', label: 'Lowest', type: 'number', min: -1, max: 1, step: 0.01, default: 0.15 },
      { key: 'yMax', label: 'Highest', type: 'number', min: -1, max: 1, step: 0.01, default: 0.8 },
      { key: 'shape', label: 'Motion', type: 'select', options: ['sine', 'triangle', 'saw'], default: 'sine' },
      { key: 'tilt', label: 'Tilt', type: 'number', min: -30, max: 30, step: 1, default: 0, unit: '°' },
      SPEED(0.2, 'Rate'), C, RAINBOW,
    ],
    render: (t, p) => {
      const w = num(p, 'width', 0.9), lo = num(p, 'yMin', 0.15), hi = num(p, 'yMax', 0.8), ph = t * num(p, 'speed', 0.2), shape = str(p, 'shape', 'sine');
      const u0 = ((ph % 1) + 1) % 1;
      const u = shape === 'triangle' ? 1 - Math.abs(u0 * 2 - 1) : shape === 'saw' ? u0 : 0.5 - 0.5 * Math.cos(ph * TAU);
      const y = lo + (hi - lo) * u, dy = Math.tan((num(p, 'tilt') * Math.PI) / 180) * w;
      return strokes([{ pts: [[-w, y - dy], [w, y + dy], [-w, y - dy]], rgb: bool(p, 'rainbow') ? colorOf(p, t) : undefined }], colorOf(p, t));
    },
  },
  {
    id: 'sheetCross', name: 'Scissor Sheets', category: 'beam', beam: true, description: 'Two sheets crossing like scissors',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 0.1, max: 1.2, step: 0.01, default: 0.85 },
      { key: 'x', label: 'Cross X', type: 'number', min: -1, max: 1, step: 0.01, default: 0 },
      { key: 'y', label: 'Cross height', type: 'number', min: -1, max: 1, step: 0.01, default: 0.45 },
      { key: 'angle', label: 'Base angle', type: 'number', min: 0, max: 60, step: 1, default: 10, unit: '°' },
      { key: 'scissor', label: 'Scissor amount', type: 'number', min: 0, max: 45, step: 1, default: 15, unit: '°' },
      SPEED(0.3, 'Rate'), C, { key: 'color2', label: 'Second colour', type: 'color', default: '#ff00ff' }, RAINBOW,
    ],
    render: (t, p) => {
      const L = num(p, 'length', 0.85), cx = num(p, 'x'), cy = num(p, 'y', 0.45);
      const a = ((num(p, 'angle', 10) + num(p, 'scissor', 15) * (0.5 + 0.5 * Math.sin(t * num(p, 'speed', 0.3) * TAU))) * Math.PI) / 180;
      const line = (ang: number): [number, number][] => { const e: [number, number] = [cx + Math.cos(ang) * L, cy + Math.sin(ang) * L], s: [number, number] = [cx - Math.cos(ang) * L, cy - Math.sin(ang) * L]; return [s, e, s]; };
      const c2: [number, number, number] = bool(p, 'rainbow') ? colorOf(p, t + 0.5) : hexToRgb(str(p, 'color2', '#ff00ff'));
      return strokes([{ pts: line(a) }, { pts: line(-a), rgb: c2 }], colorOf(p, t));
    },
  },
];

export const GENERATOR_MAP: Record<string, GeneratorDef> = Object.fromEntries(GENERATORS.map((g) => [g.id, g]));

export function renderGenerator(id: string, t: number, params: Params): LaserPoint[] {
  const g = GENERATOR_MAP[id];
  if (!g) return [];
  try {
    return g.render(t, { ...defaultParams(g), ...params });
  } catch {
    return [];
  }
}

function defaultParams(g: GeneratorDef): Params {
  const out: Params = {};
  for (const d of g.params) out[d.key] = d.default;
  return out;
}

export function isBeamGenerator(id: string): boolean {
  return !!GENERATOR_MAP[id]?.beam;
}
