// Low-power aiming pattern: outlines of the output area and masking zones (in output
// space) plus a centre cross, so zones can be lined up with the real room.

import type { LaserPoint, SafetyZone } from './types';

export type AimRect = { x1: number; y1: number; x2: number; y2: number };

/** hard ceiling for aiming power (fraction of full output) */
export const AIM_MAX_POWER = 0.2;

function outline(r: AimRect, rgb: [number, number, number], inset: number): LaserPoint[] {
  const x1 = Math.min(r.x1, r.x2) + inset, x2 = Math.max(r.x1, r.x2) - inset;
  const y1 = Math.min(r.y1, r.y2) + inset, y2 = Math.max(r.y1, r.y2) - inset;
  if (x2 <= x1 || y2 <= y1) return [];
  const [cr, cg, cb] = rgb;
  const lit = (x: number, y: number): LaserPoint => ({ x, y, r: cr, g: cg, b: cb, blank: false });
  return [{ x: x1, y: y1, r: 0, g: 0, b: 0, blank: true }, lit(x1, y1), lit(x2, y1), lit(x2, y2), lit(x1, y2), lit(x1, y1)];
}

/** Outline frame in OUTPUT space (no projector geometry must be applied to it). */
export function aimFrame(area: AimRect, zones: SafetyZone[]): LaserPoint[] {
  const out: LaserPoint[] = [];
  // drawn a hair inside each box so the outline itself is not clipped / masked
  out.push(...outline(area, [0, 1, 0], 0.004));
  for (const z of zones) out.push(...outline(z, [1, 0, 0], 0.004));
  const cx = (area.x1 + area.x2) / 2, cy = (area.y1 + area.y2) / 2, s = 0.04;
  out.push({ x: cx - s, y: cy, r: 0, g: 0, b: 0, blank: true }, { x: cx - s, y: cy, r: 1, g: 1, b: 1, blank: false }, { x: cx + s, y: cy, r: 1, g: 1, b: 1, blank: false });
  out.push({ x: cx, y: cy - s, r: 0, g: 0, b: 0, blank: true }, { x: cx, y: cy - s, r: 1, g: 1, b: 1, blank: false }, { x: cx, y: cy + s, r: 1, g: 1, b: 1, blank: false });
  return out;
}
