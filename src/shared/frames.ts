// Conversion between editable vector frames (paths/vertices) and laser point lists,
// plus shape builders used by the drawing tools and generators.

import type { AnimFrame, LaserPoint, VectorPath, Vertex } from './types';
import { hexToRgb, rgbToHex, uid, TAU } from './util';
import { textPaths } from './font';

function withZ<T extends { z?: number }>(v: T, z: number | undefined): T {
  if (z !== undefined && z !== 0) v.z = z;
  return v;
}

/** Split an ILDA point list into lit paths. Blank points become jumps. */
export function pointsToFrame(points: LaserPoint[]): AnimFrame {
  const paths: VectorPath[] = [];
  let cur: Vertex[] | null = null;
  let prev: LaserPoint | null = null;
  for (const p of points) {
    const lit = !p.blank && p.r + p.g + p.b > 0.001;
    if (lit) {
      if (!cur) {
        cur = [];
        // the segment begins where the beam was when it turned on
        if (prev && (Math.abs(prev.x - p.x) > 1e-6 || Math.abs(prev.y - p.y) > 1e-6)) cur.push(withZ<Vertex>({ x: prev.x, y: prev.y, c: rgbToHex(p.r, p.g, p.b) }, prev.z));
      }
      cur.push(withZ<Vertex>({ x: p.x, y: p.y, c: rgbToHex(p.r, p.g, p.b) }, p.z));
    } else if (cur) {
      paths.push({ id: uid('p'), closed: false, vertices: cur, kind: 'ilda' });
      cur = null;
    }
    prev = p;
  }
  if (cur) paths.push({ id: uid('p'), closed: false, vertices: cur, kind: 'ilda' });
  return { id: uid('f'), paths };
}

/**
 * Convert a vector frame into laser points. Each path starts with a blank jump.
 * `spacing` > 0 resamples straight segments so no lit step exceeds it (used for
 * the editor "point spacing" control). The output optimiser adds galvo-friendly
 * blanking and interpolation later, so spacing may be left at 0.
 */
export function frameToPoints(frame: AnimFrame, spacing = 0): LaserPoint[] {
  const out: LaserPoint[] = [];
  for (const path of frame.paths) {
    const v = path.vertices;
    if (!v.length) continue;
    const first = v[0];
    out.push(withZ({ x: first.x, y: first.y, r: 0, g: 0, b: 0, blank: true } as LaserPoint, first.z));
    const list = path.closed && v.length > 2 ? [...v, v[0]] : v;
    if (list.length === 1) {
      const [r, g, b] = hexToRgb(first.c);
      out.push(withZ({ x: first.x, y: first.y, r, g, b, blank: false } as LaserPoint, first.z));
      continue;
    }
    let [pr, pg, pb] = hexToRgb(list[0].c);
    out.push(withZ({ x: list[0].x, y: list[0].y, r: pr, g: pg, b: pb, blank: false } as LaserPoint, list[0].z));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b2 = list[i];
      const [r, g, b] = hexToRgb(b2.c);
      if (spacing > 0) {
        const d = Math.hypot(b2.x - a.x, b2.y - a.y);
        const n = Math.floor(d / spacing);
        for (let k = 1; k < n; k++) {
          const t = k / n;
          const za = a.z ?? 0, zb = b2.z ?? 0;
          out.push(withZ({ x: a.x + (b2.x - a.x) * t, y: a.y + (b2.y - a.y) * t, r, g, b, blank: false } as LaserPoint, za + (zb - za) * t));
        }
      }
      out.push(withZ({ x: b2.x, y: b2.y, r, g, b, blank: false } as LaserPoint, b2.z));
      pr = r; pg = g; pb = b;
    }
  }
  return out;
}

// ---------------------------------------------------------------- shape builders

export function linePath(x1: number, y1: number, x2: number, y2: number, c: string): VectorPath {
  return { id: uid('p'), closed: false, kind: 'line', vertices: [{ x: x1, y: y1, c }, { x: x2, y: y2, c }] };
}

export function rectPath(x1: number, y1: number, x2: number, y2: number, c: string): VectorPath {
  return {
    id: uid('p'), closed: true, kind: 'rect',
    vertices: [{ x: x1, y: y1, c }, { x: x2, y: y1, c }, { x: x2, y: y2, c }, { x: x1, y: y2, c }],
  };
}

export function ellipsePath(cx: number, cy: number, rx: number, ry: number, c: string, segments = 48, rotation = 0): VectorPath {
  const vertices: Vertex[] = [];
  const cr = Math.cos(rotation), sr = Math.sin(rotation);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    vertices.push({ x: cx + x * cr - y * sr, y: cy + x * sr + y * cr, c });
  }
  return { id: uid('p'), closed: true, kind: 'ellipse', vertices };
}

export function polygonPath(cx: number, cy: number, radius: number, sides: number, c: string, rotation = 0): VectorPath {
  const vertices: Vertex[] = [];
  const n = Math.max(3, Math.round(sides));
  for (let i = 0; i < n; i++) {
    const a = rotation + Math.PI / 2 + (i / n) * TAU;
    vertices.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, c });
  }
  return { id: uid('p'), closed: true, kind: 'polygon', vertices };
}

export function starPath(cx: number, cy: number, outer: number, inner: number, spikes: number, c: string, rotation = 0): VectorPath {
  const vertices: Vertex[] = [];
  const n = Math.max(2, Math.round(spikes)) * 2;
  for (let i = 0; i < n; i++) {
    const a = rotation + Math.PI / 2 + (i / n) * TAU;
    const r = i % 2 ? inner : outer;
    vertices.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, c });
  }
  return { id: uid('p'), closed: true, kind: 'star', vertices };
}

/** Cubic Bézier through control points p0..p3, flattened to vertices. */
export function bezierPath(p: { x: number; y: number }[], c: string, steps = 24): VectorPath {
  const vertices: Vertex[] = [];
  // p is a sequence of anchor, ctrl, ctrl, anchor, ctrl, ctrl, anchor ...
  for (let s = 0; s + 3 < p.length; s += 3) {
    const [a, b, d, e] = [p[s], p[s + 1], p[s + 2], p[s + 3]];
    for (let i = s === 0 ? 0 : 1; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      vertices.push({
        x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * d.x + t * t * t * e.x,
        y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * d.y + t * t * t * e.y,
        c,
      });
    }
  }
  return { id: uid('p'), closed: false, kind: 'bezier', vertices };
}

export function textToPaths(text: string, x: number, y: number, size: number, c: string, spacing = 0.2): VectorPath[] {
  return textPaths(text, size, spacing).map((stroke) => ({
    id: uid('p'),
    closed: false,
    kind: 'text',
    vertices: stroke.map(([sx, sy]) => ({ x: x + sx, y: y + sy, c })),
  }));
}

/** Simplify a freehand stroke (Ramer–Douglas–Peucker). */
export function simplify(points: { x: number; y: number }[], epsilon: number): { x: number; y: number }[] {
  if (points.length < 3) return points;
  const d2 = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = dx * dx + dy * dy;
    if (!l) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  let idx = 0, max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = d2(points[i], points[0], points[points.length - 1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max > epsilon) {
    const l = simplify(points.slice(0, idx + 1), epsilon);
    const r = simplify(points.slice(idx), epsilon);
    return [...l.slice(0, -1), ...r];
  }
  return [points[0], points[points.length - 1]];
}

// ---------------------------------------------------------------- path transforms

export function transformPaths(paths: VectorPath[], fn: (x: number, y: number) => [number, number]): VectorPath[] {
  return paths.map((p) => ({ ...p, vertices: p.vertices.map((v) => { const [x, y] = fn(v.x, v.y); return { ...v, x, y }; }) }));
}

export function pathsBounds(paths: VectorPath[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of paths) for (const v of p.vertices) {
    if (v.x < minX) minX = v.x; if (v.y < minY) minY = v.y;
    if (v.x > maxX) maxX = v.x; if (v.y > maxY) maxY = v.y;
  }
  if (minX === Infinity) return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0 };
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

export function frameDurationMs(frame: AnimFrame, fps: number): number {
  return frame.durationMs && frame.durationMs > 0 ? frame.durationMs : 1000 / Math.max(1, fps);
}

export function countPoints(frame: AnimFrame): number {
  let n = 0;
  for (const p of frame.paths) n += p.vertices.length + 1;
  return n;
}
