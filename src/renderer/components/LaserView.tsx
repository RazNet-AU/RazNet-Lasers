// Canvas views: LaserView renders local content (editor/library previews – NOT output),
// OutputMonitor renders the frames the engine is actually sending to each DAC.

import { useEffect, useRef, type ReactNode } from 'react';
import type { LaserPoint } from '../../shared/types';
import type { PreviewFrame } from '../../shared/protocol';
import { drawPoints, countOf } from '../lib/render';
import { engine, useEngineStatus } from '../lib/engine';
import { useApp } from '../lib/store';

function useCanvasSize(ref: React.RefObject<HTMLCanvasElement | null>) {
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(10, Math.round(r.width * dpr));
      c.height = Math.max(10, Math.round(r.height * dpr));
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [ref]);
}

/** Local preview. `source` is called every animation frame with seconds since mount. */
export function LaserView(props: { source: (t: number) => LaserPoint[]; height?: number | string; label?: ReactNode; footer?: ReactNode; grid?: boolean; paused?: boolean; style?: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const src = useRef(props.source);
  src.current = props.source;
  const settings = useApp((s) => s.settings);
  useCanvasSize(ref);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    let pausedAt = 0;
    const loop = () => {
      const c = ref.current;
      if (c) {
        const ctx = c.getContext('2d')!;
        let pts: LaserPoint[] = [];
        try { pts = src.current(props.paused ? pausedAt : (performance.now() - t0) / 1000); } catch { pts = []; }
        if (!props.paused) pausedAt = (performance.now() - t0) / 1000;
        drawPoints(ctx, pts, c.width, c.height, { glow: settings.previewGlow, showBlanking: settings.previewShowBlanking, pointSize: settings.previewPointSize * (window.devicePixelRatio || 1), grid: props.grid });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [settings.previewGlow, settings.previewShowBlanking, settings.previewPointSize, props.grid, props.paused]);
  return (
    <div className="laser-view" style={{ height: props.height ?? 240, ...props.style }}>
      <canvas ref={ref} />
      <div className="laser-label">{props.label ?? <span className="badge info">Preview · not output</span>}</div>
      {props.footer && <div className="laser-foot">{props.footer}</div>}
    </div>
  );
}

/** Real output monitor: shows what the engine sends to the DAC(s). */
export function OutputMonitor(props: { projectorId?: string | null; height?: number | string; mode?: 'auto' | 'stage'; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const frames = useRef<PreviewFrame[]>([]);
  const settings = useApp((s) => s.settings);
  const projectors = useApp((s) => s.projectors);
  const status = useEngineStatus();
  useCanvasSize(ref);
  useEffect(() => engine.onPreview((f) => { frames.current = f; }), []);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const c = ref.current;
      if (c) {
        const ctx = c.getContext('2d')!;
        const W = c.width, H = c.height;
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#05060a';
        ctx.fillRect(0, 0, W, H);
        const list = frames.current.filter((f) => !props.projectorId || f.projectorId === props.projectorId);
        const opts = { glow: settings.previewGlow, showBlanking: settings.previewShowBlanking, pointSize: settings.previewPointSize * (window.devicePixelRatio || 1), clear: false };
        if (props.mode === 'stage' || (list.length > 1 && !props.projectorId)) {
          for (const f of list) {
            const p = projectors.find((x) => x.id === f.projectorId);
            drawPoints(ctx, f.data, W, H, { ...opts, transform: p?.preview ?? { x: 0, y: 0, scale: 1, rotation: 0 }, dim: f.emitting ? 1 : 0.55 });
          }
        } else if (list[0]) {
          drawPoints(ctx, list[0].data, W, H, { ...opts, dim: list[0].emitting ? 1 : 0.55 });
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [settings, projectors, props.projectorId, props.mode]);

  const projs = status?.projectors.filter((p) => !props.projectorId || p.id === props.projectorId) ?? [];
  const emitting = projs.some((p) => p.emitting);
  const anySim = projs.some((p) => status?.dacs.find((d) => d.key === p.dacKey)?.simulated);
  const anyReal = projs.some((p) => { const d = status?.dacs.find((x) => x.key === p.dacKey); return d && !d.simulated; });
  const points = projs.reduce((n, p) => n + p.points, 0);
  return (
    <div className="laser-view" style={{ height: props.height ?? 260 }}>
      <canvas ref={ref} />
      <div className="laser-label">
        {!status ? <span className="badge danger">Engine offline</span>
          : status.safety.estop ? <span className="badge danger">E-STOP – no output</span>
          : emitting ? <span className="badge danger">● Output – emitting</span>
          : <span className="badge">Output monitor – not emitting</span>}
        {anySim && <span className="badge sim">Simulated DAC</span>}
        {anyReal && <span className="badge warn">Helios hardware</span>}
        {!anySim && !anyReal && status && <span className="badge">No DAC assigned</span>}
        {status?.safety.blackout && <span className="badge warn">Blackout</span>}
        {projs.some((p) => p.beamBlocked) && <span className="badge warn">Beams blocked</span>}
      </div>
      {!props.compact && <div className="laser-foot"><span>{projs.map((p) => p.name).join(', ') || 'No projectors'}</span><span>{points} pts · {projs[0]?.fps ?? 0} fps</span></div>}
    </div>
  );
}

export function framePointCount(f: PreviewFrame) { return countOf(f.data); }
