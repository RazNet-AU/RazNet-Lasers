// Output pipeline: turns composed scene points into a scanner-safe frame for one projector.
//   1. projector geometry (scale / offset / rotation / keystone / pincushion / invert / swap)
//   2. safety: max size clamp, masking zones, static-beam protection
//   3. scanner optimisation: blank jumps with dwell, lit interpolation, corner dwell, colour shift
//   4. colour calibration: per-channel gain, gamma, diode threshold, brightness limit
//   5. point budget: decimate to DAC limit, repeat tiny frames, always end blanked

import type { LaserPoint, Projector } from './types';
import { clamp, isLit, litExtent } from './util';

export interface PipelineResult {
  points: LaserPoint[];
  /** reasons output was modified for safety (shown in diagnostics) */
  safetyEvents: string[];
  beamBlocked: boolean;
}

export function applyGeometry(points: LaserPoint[], proj: Projector): LaserPoint[] {
  const g = proj.geometry;
  const a = (g.rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return points.map((p) => {
    let x = p.x, y = p.y;
    if (g.swapXY) [x, y] = [y, x];
    x *= g.scaleX; y *= g.scaleY;
    const rx = x * c - y * s, ry = x * s + y * c;
    x = rx; y = ry;
    // simple keystone: scale x by y-position and y by x-position
    if (g.keystoneX) x *= 1 + g.keystoneX * y;
    if (g.keystoneY) y *= 1 + g.keystoneY * x;
    // pincushion / barrel: bends the edges, strongest at the ends of each axis
    if (g.pincushionX || g.pincushionY) {
      const px = g.pincushionX ?? 0, py = g.pincushionY ?? 0, x0 = x;
      x *= 1 + px * y * y;
      y *= 1 + py * x0 * x0;
    }
    x += g.offsetX; y += g.offsetY;
    if (g.invertX) x = -x;
    if (g.invertY) y = -y;
    return { ...p, x, y };
  });
}

export function applySafety(points: LaserPoint[], proj: Projector, containsBeams: boolean): PipelineResult {
  const events: string[] = [];
  const sf = proj.safety;
  let beamBlocked = false;
  if (containsBeams && !sf.allowBeams) {
    beamBlocked = true;
    events.push('Beam content blocked – beams not permitted on this projector');
    // remove nothing here: caller filters beam sources before composition
  }
  const lim = clamp(sf.maxSize, 0.05, 1);
  let clipped = false;
  let out = points.map((p) => {
    let { x, y } = p;
    if (x > lim) { x = lim; clipped = true; } else if (x < -lim) { x = -lim; clipped = true; }
    if (y > lim) { y = lim; clipped = true; } else if (y < -lim) { y = -lim; clipped = true; }
    return x === p.x && y === p.y ? p : { ...p, x, y, blank: true, r: 0, g: 0, b: 0 };
  });
  if (clipped) events.push('Output clipped to safety size limit');
  // Output area: a free (not necessarily centred) rectangle. Points outside are blanked and
  // pulled onto its edge so the scanners never travel outside the permitted area.
  const oa = sf.outputArea;
  if (oa && (oa.x1 > -1 || oa.y1 > -1 || oa.x2 < 1 || oa.y2 < 1)) {
    const ax1 = Math.min(oa.x1, oa.x2), ax2 = Math.max(oa.x1, oa.x2), ay1 = Math.min(oa.y1, oa.y2), ay2 = Math.max(oa.y1, oa.y2);
    const mode = sf.outputAreaMode ?? 'cut';
    if (mode !== 'cut') {
      // map the full -1..1 output square into the area (fit = uniform + centred, stretch = fill)
      const hw = (ax2 - ax1) / 2, hh = (ay2 - ay1) / 2, mx = (ax1 + ax2) / 2, my = (ay1 + ay2) / 2;
      const sx = mode === 'fit' ? Math.min(hw, hh) : hw, sy = mode === 'fit' ? Math.min(hw, hh) : hh;
      out = out.map((p) => ({ ...p, x: mx + p.x * sx, y: my + p.y * sy }));
    }
    let outside = false;
    out = out.map((p) => {
      const x = clamp(p.x, ax1, ax2), y = clamp(p.y, ay1, ay2);
      if (x === p.x && y === p.y) return p;
      outside = true;
      return { ...p, x, y, blank: true, r: 0, g: 0, b: 0 };
    });
    if (outside) events.push('Points outside the output area blanked');
  }
  if (sf.zones.length) {
    let masked = false;
    out = out.map((p) => {
      if (p.blank) return p;
      for (const z of sf.zones) {
        const x1 = Math.min(z.x1, z.x2), x2 = Math.max(z.x1, z.x2), y1 = Math.min(z.y1, z.y2), y2 = Math.max(z.y1, z.y2);
        if (p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2) { masked = true; return { ...p, blank: true, r: 0, g: 0, b: 0 }; }
      }
      return p;
    });
    if (masked) events.push('Points blanked by masking zone');
  }
  // Static / concentrated beam protection: a frame whose lit points all sit in a tiny
  // area concentrates the full laser power into a near-static beam.
  if (!sf.allowBeams && sf.minLitExtent > 0) {
    const ext = litExtent(out);
    if (ext !== Infinity && ext < sf.minLitExtent) {
      events.push(`Static beam protection: lit extent ${ext.toFixed(3)} below minimum ${sf.minLitExtent}`);
      out = out.map((p) => ({ ...p, blank: true, r: 0, g: 0, b: 0 }));
    }
  }
  return { points: out, safetyEvents: events, beamBlocked };
}

export function optimise(points: LaserPoint[], proj: Projector): LaserPoint[] {
  const o = proj.optimisation;
  const out: LaserPoint[] = [];
  const maxLit = Math.max(0.002, o.maxLitStep);
  const maxBlank = Math.max(0.005, o.maxBlankStep);
  const cornerCos = Math.cos((clamp(o.cornerAngle, 0, 180) * Math.PI) / 180);
  let last: LaserPoint | null = null;
  const blankAt = (x: number, y: number): LaserPoint => ({ x, y, r: 0, g: 0, b: 0, blank: true });

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const lit = isLit(p);
    if (!last) {
      last = blankAt(p.x, p.y);
      out.push(last);
      for (let k = 0; k < o.blankDwellPost; k++) out.push(blankAt(p.x, p.y));
    }
    const dx = p.x - last.x, dy = p.y - last.y, d = Math.hypot(dx, dy);
    if (!lit) {
      // blank jump: dwell, eased move, dwell
      if (d > 0.001) {
        if (isLit(last)) for (let k = 0; k < o.blankDwellPre; k++) out.push(blankAt(last.x, last.y));
        const n = Math.ceil(d / maxBlank);
        for (let k = 1; k <= n; k++) {
          const t = k / n, e = t * t * (3 - 2 * t); // smoothstep easing reduces galvo overshoot
          out.push(blankAt(last.x + dx * e, last.y + dy * e));
        }
        for (let k = 0; k < o.blankDwellPost; k++) out.push(blankAt(p.x, p.y));
      } else out.push(blankAt(p.x, p.y));
      last = out[out.length - 1];
      continue;
    }
    // lit segment
    if (!isLit(last) && d > 0.001) {
      // turning on away from the beam position: jump blanked first
      const n = Math.ceil(d / maxBlank);
      for (let k = 1; k <= n; k++) { const t = k / n, e = t * t * (3 - 2 * t); out.push(blankAt(last.x + dx * e, last.y + dy * e)); }
      for (let k = 0; k < o.blankDwellPost; k++) out.push(blankAt(p.x, p.y));
      out.push(p);
    } else {
      const n = Math.ceil(d / maxLit);
      for (let k = 1; k < n; k++) { const t = k / n; out.push({ ...p, x: last.x + dx * t, y: last.y + dy * t }); }
      out.push(p);
    }
    // corner dwell
    const next = points[i + 1];
    if (o.cornerDwell > 0 && next && isLit(next) && d > 0.0005) {
      const nx = next.x - p.x, ny = next.y - p.y, nd = Math.hypot(nx, ny);
      if (nd > 0.0005) {
        const cos = (dx * nx + dy * ny) / (d * nd);
        if (cos < cornerCos) for (let k = 0; k < o.cornerDwell; k++) out.push({ ...p });
      }
    }
    last = out[out.length - 1];
  }
  // End blanked so a DAC holding its last point never leaves a static beam.
  if (last && isLit(last)) for (let k = 0; k < Math.max(2, o.blankDwellPre); k++) out.push(blankAt(last.x, last.y));

  // colour shift: delay colour relative to position to compensate scanner lag. The frame
  // loops, so colour wraps from the end to the start: shapes keep their tails, and the
  // frame still starts and ends blanked as long as the blank padding covers the shift.
  const shift = Math.round(o.colorShift);
  if (shift > 0 && out.length > shift) {
    const n = out.length;
    // pad the end with blanks so the wrapped colour never lights the frame's first points
    let pad = 0;
    for (let i = n - 1; i >= 0 && !isLit(out[i]); i--) pad++;
    const tail = out[n - 1];
    for (let k = pad; k < shift + 1; k++) out.push({ ...tail, r: 0, g: 0, b: 0, blank: true });
    const m = out.length;
    return out.map((p, i) => {
      const src = out[(i - shift + m) % m];
      return { ...p, r: src.r, g: src.g, b: src.b, blank: src.blank };
    });
  }
  return out;
}

export function calibrateColour(points: LaserPoint[], proj: Projector, master: number): LaserPoint[] {
  const c = proj.color;
  const gamma = c.gamma > 0 ? c.gamma : 1;
  const maxB = clamp(c.maxBrightness, 0, 1) * clamp(master, 0, 1);
  const min = clamp(c.minLevel, 0, 0.5);
  const ch = (v: number, gain: number) => {
    if (v <= 0.002) return 0;
    let o = Math.pow(clamp(v, 0, 1), gamma) * gain * maxB;
    if (o <= 0.002) return 0;
    o = min + o * (1 - min);
    return clamp(o, 0, 1);
  };
  return points.map((p) => (p.blank ? { ...p, r: 0, g: 0, b: 0 } : { ...p, r: ch(p.r, c.red), g: ch(p.g, c.green), b: ch(p.b, c.blue) }));
}

export function fitPointBudget(points: LaserPoint[], maxPoints: number, minPoints: number): LaserPoint[] {
  let pts = points;
  if (!pts.length) pts = [{ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }];
  if (pts.length > maxPoints) {
    // uniform decimation keeps the frame shape; always keep the final (blank) point
    const step = pts.length / (maxPoints - 1);
    const dec: LaserPoint[] = [];
    for (let i = 0; i < maxPoints - 1; i++) dec.push(pts[Math.floor(i * step)]);
    dec.push(pts[pts.length - 1]);
    pts = dec;
  }
  if (pts.length < minPoints) {
    const rep: LaserPoint[] = [];
    while (rep.length + pts.length <= minPoints || rep.length === 0) rep.push(...pts);
    pts = rep.length > maxPoints ? rep.slice(0, maxPoints) : rep;
  }
  return pts;
}

export interface RunPipelineOpts {
  containsBeams: boolean;
  master: number;
  maxPoints: number;
  pps: number;
}

/**
 * Subdivides lit segments so no step exceeds `step`. Needed before masking: zones and the
 * output area test points, so a long line crossing a zone edge must have points near the
 * edge, otherwise the whole line would be dropped instead of cut at the boundary.
 */
export function densify(points: LaserPoint[], step: number): LaserPoint[] {
  const out: LaserPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], prev = points[i - 1];
    if (prev && !p.blank && !prev.blank) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      const n = Math.ceil(d / step);
      for (let k = 1; k < n; k++) {
        const t = k / n;
        out.push({ ...p, x: prev.x + (p.x - prev.x) * t, y: prev.y + (p.y - prev.y) * t });
      }
    }
    out.push(p);
  }
  return out;
}

export function runPipeline(scene: LaserPoint[], proj: Projector, opts: RunPipelineOpts): PipelineResult {
  let geo = applyGeometry(scene, proj);
  const sf = proj.safety;
  const oa = sf.outputArea;
  const restricted = sf.zones.length > 0 || sf.maxSize < 1 || (oa && (oa.x1 > -1 || oa.y1 > -1 || oa.x2 < 1 || oa.y2 < 1));
  if (restricted) geo = densify(geo, Math.min(0.02, Math.max(0.005, proj.optimisation.maxLitStep)));
  const safe = applySafety(geo, proj, opts.containsBeams);
  let pts = optimise(safe.points, proj);
  pts = calibrateColour(pts, proj, opts.master);
  const minPoints = Math.max(20, Math.ceil(opts.pps / Math.max(10, proj.maxFps)));
  pts = fitPointBudget(pts, opts.maxPoints, minPoints);
  return { points: pts, safetyEvents: safe.safetyEvents, beamBlocked: safe.beamBlocked };
}

/** A frame that keeps the scanners centred with the laser off. */
export function blankFrame(n = 50): LaserPoint[] {
  return Array.from({ length: n }, () => ({ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }));
}
