// Canvas visualisation of laser frames (additive blending to mimic laser light).

import type { LaserPoint } from '../../shared/types';

export interface DrawOpts {
  glow: boolean;
  showBlanking: boolean;
  pointSize: number;
  /** extra transform for stage view */
  transform?: { x: number; y: number; scale: number; rotation: number };
  clear?: boolean;
  grid?: boolean;
  dim?: number;
}

type Pts = LaserPoint[] | Float32Array;

function getPt(p: Pts, i: number): [number, number, number, number, number, boolean] {
  if (p instanceof Float32Array) {
    const o = i * 6;
    return [p[o], p[o + 1], p[o + 2], p[o + 3], p[o + 4], p[o + 5] > 0.5];
  }
  const q = p[i];
  return [q.x, q.y, q.r, q.g, q.b, q.blank];
}

export function countOf(p: Pts) {
  return p instanceof Float32Array ? p.length / 6 : p.length;
}

export function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const s = Math.min(w, h) / 2, cx = w / 2, cy = h / 2;
  ctx.save();
  ctx.strokeStyle = 'rgba(120,140,170,0.12)';
  ctx.lineWidth = 1;
  for (let i = -4; i <= 4; i++) {
    const v = (i / 4) * s;
    ctx.beginPath(); ctx.moveTo(cx + v, cy - s); ctx.lineTo(cx + v, cy + s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - s, cy + v); ctx.lineTo(cx + s, cy + v); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(120,140,170,0.25)';
  ctx.strokeRect(cx - s, cy - s, 2 * s, 2 * s);
  ctx.restore();
}

export function drawPoints(ctx: CanvasRenderingContext2D, pts: Pts, w: number, h: number, o: DrawOpts) {
  if (o.clear !== false) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#05060a';
    ctx.fillRect(0, 0, w, h);
    if (o.grid) drawGrid(ctx, w, h);
  }
  const n = countOf(pts);
  if (!n) return;
  const tr = o.transform;
  const base = Math.min(w, h) / 2;
  const s = base * (tr?.scale ?? 1);
  const cx = w / 2 + (tr ? tr.x * base : 0), cy = h / 2 - (tr ? tr.y * base : 0);
  const rot = tr ? (tr.rotation * Math.PI) / 180 : 0;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const map = (x: number, y: number): [number, number] => {
    const rx = x * cr - y * sr, ry = x * sr + y * cr;
    return [cx + rx * s, cy - ry * s];
  };
  const dim = o.dim ?? 1;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const passes = o.glow ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    const glowPass = o.glow && pass === 0;
    ctx.lineWidth = glowPass ? o.pointSize * 4 : o.pointSize;
    let [px, py] = map(getPt(pts, 0)[0], getPt(pts, 0)[1]);
    for (let i = 1; i < n; i++) {
      const [x, y, r, g, b, blank] = getPt(pts, i);
      const [X, Y] = map(x, y);
      const lit = !blank && r + g + b > 0.004;
      if (lit) {
        const a = glowPass ? 0.18 : 0.9;
        ctx.strokeStyle = `rgba(${Math.round(r * 255 * dim)},${Math.round(g * 255 * dim)},${Math.round(b * 255 * dim)},${a})`;
        ctx.beginPath();
        if (Math.abs(X - px) < 0.3 && Math.abs(Y - py) < 0.3) {
          // a dwell point (beam) – draw a dot
          ctx.arc(X, Y, glowPass ? o.pointSize * 3 : o.pointSize * 1.4, 0, Math.PI * 2);
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fill();
        } else {
          ctx.moveTo(px, py); ctx.lineTo(X, Y); ctx.stroke();
        }
      } else if (o.showBlanking && !glowPass) {
        ctx.strokeStyle = 'rgba(110,110,140,0.35)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(X, Y); ctx.stroke();
        ctx.setLineDash([]);
      }
      px = X; py = Y;
    }
  }
  ctx.restore();
}

export function renderThumbnail(points: LaserPoint[], size = 96): string {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d')!;
  drawPoints(ctx, points, size, size, { glow: true, showBlanking: false, pointSize: 1.4 });
  return c.toDataURL('image/png');
}
