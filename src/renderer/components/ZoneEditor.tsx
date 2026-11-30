// Interactive safety-zone editor. Shows the projector's real output (after geometry) and
// lets the operator draw / move / resize masking zones and the permitted output area
// with the mouse or a finger. Coordinates are output space (-1..1, y up), the same space
// the safety stage of the output pipeline works in.

import { useEffect, useRef, useState } from 'react';
import type { LaserPoint, Projector, ProjectorSafety, SafetyZone } from '../../shared/types';
import { applyGeometry, runPipeline } from '../../shared/pipeline';
import { drawGrid, drawPoints } from '../lib/render';
import { uid } from '../../shared/util';
import { Check } from './ui';
import { engine, useEngineStatus } from '../lib/engine';
import { AIM_MAX_POWER } from '../../shared/aim';

type Rect = { x1: number; y1: number; x2: number; y2: number };
type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Target = { kind: 'zone'; id: string } | { kind: 'area' };
type Drag =
  | { type: 'draw'; start: { x: number; y: number }; rect: Rect }
  | { type: 'edit'; target: Target; handle: Handle; start: { x: number; y: number }; orig: Rect };

const FULL: Rect = { x1: -1, y1: -1, x2: 1, y2: 1 };
const MIN = 0.02;
const norm = (r: Rect): Rect => ({ x1: Math.min(r.x1, r.x2), y1: Math.min(r.y1, r.y2), x2: Math.max(r.x1, r.x2), y2: Math.max(r.y1, r.y2) });
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const CURSOR: Record<Handle, string> = { move: 'move', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };

function applyHandle(o: Rect, h: Handle, dx: number, dy: number): Rect {
  const r = { ...o };
  if (h === 'move') {
    const w = o.x2 - o.x1, hgt = o.y2 - o.y1;
    r.x1 = Math.max(-1, Math.min(1 - w, o.x1 + dx)); r.x2 = r.x1 + w;
    r.y1 = Math.max(-1, Math.min(1 - hgt, o.y1 + dy)); r.y2 = r.y1 + hgt;
    return r;
  }
  if (h.includes('w')) r.x1 = Math.min(o.x2 - MIN, clamp1(o.x1 + dx));
  if (h.includes('e')) r.x2 = Math.max(o.x1 + MIN, clamp1(o.x2 + dx));
  if (h.includes('s')) r.y1 = Math.min(o.y2 - MIN, clamp1(o.y1 + dy));
  if (h.includes('n')) r.y2 = Math.max(o.y1 + MIN, clamp1(o.y2 + dy));
  return r;
}

export function ZoneEditor(props: { p: Projector; onChange: (s: Partial<ProjectorSafety>) => void; source: (t: number) => LaserPoint[] }) {
  const { p } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<'zones' | 'area'>('zones');
  const [sel, setSel] = useState<Target | null>(null);
  const [snap, setSnap] = useState(true);
  const [showCut, setShowCut] = useState(true);
  const drag = useRef<Drag | null>(null);
  // live draft so dragging is smooth; committed on release
  const draft = useRef<{ zones: SafetyZone[]; area: Rect }>({ zones: p.safety.zones, area: p.safety.outputArea ?? FULL });
  const [, rerender] = useState(0);
  const st = useEngineStatus();
  const [aimOn, setAimOn] = useState(false);
  const [aimPower, setAimPower] = useState(0.05);
  const [aimContent, setAimContent] = useState(false);
  const lastAimSend = useRef(0);
  const sendAim = (force = false) => {
    if (!aimOn) return;
    const now = performance.now();
    if (!force && now - lastAimSend.current < 33) return; // ~30 updates/s while dragging
    lastAimSend.current = now;
    const d = draft.current;
    const live = drag.current?.type === 'draw' ? [...d.zones, { id: 'drawing', name: '', mode: 'mask' as const, ...norm(drag.current.rect) }] : d.zones;
    engine.send({ t: 'aim', projectorId: p.id, on: true, power: aimPower, content: aimContent, zones: live.map((z) => ({ ...z, ...norm(z) })), area: norm(d.area) });
  };
  // keep the laser in sync with toggles; always switch aiming off when leaving the editor
  useEffect(() => { if (aimOn) sendAim(true); else engine.send({ t: 'aim', projectorId: p.id, on: false }); }, [aimOn, aimPower, aimContent, p.safety.zones, p.safety.outputArea]);
  useEffect(() => () => engine.send({ t: 'aim', projectorId: p.id, on: false }), [p.id]);
  // engine drops aiming on disarm / E-STOP – reflect that here
  useEffect(() => { if (aimOn && st && !st.safety.aim && !st.safety.armed) setAimOn(false); }, [st?.safety.aim, st?.safety.armed]);
  const src = useRef(props.source);
  src.current = props.source;
  useEffect(() => { if (!drag.current) draft.current = { zones: p.safety.zones, area: p.safety.outputArea ?? FULL }; rerender((n) => n + 1); }, [p.safety.zones, p.safety.outputArea]);

  const geom = () => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    const S = Math.min(r.width, r.height) * 0.94;
    return { r, half: S / 2, cx: r.width / 2, cy: r.height / 2 };
  };
  const toWorld = (e: { clientX: number; clientY: number }, doSnap = snap) => {
    const { r, half, cx, cy } = geom();
    let x = (e.clientX - r.left - cx) / half, y = (cy - (e.clientY - r.top)) / half;
    if (doSnap) { x = Math.round(x * 20) / 20; y = Math.round(y * 20) / 20; }
    return { x: clamp1(x), y: clamp1(y) };
  };

  const rectOf = (t: Target): Rect | null => (t.kind === 'area' ? draft.current.area : (() => { const z = draft.current.zones.find((x) => x.id === t.id); return z ? norm(z) : null; })());

  /** which handle of `r` is under world point w (null = none) */
  const handleAt = (r: Rect, w: { x: number; y: number }, edgesOnly = false): Handle | null => {
    const tol = 12 / geom().half;
    const nearL = Math.abs(w.x - r.x1) < tol, nearR = Math.abs(w.x - r.x2) < tol, nearB = Math.abs(w.y - r.y1) < tol, nearT = Math.abs(w.y - r.y2) < tol;
    const inX = w.x > r.x1 - tol && w.x < r.x2 + tol, inY = w.y > r.y1 - tol && w.y < r.y2 + tol;
    if (nearT && nearL) return 'nw'; if (nearT && nearR) return 'ne'; if (nearB && nearL) return 'sw'; if (nearB && nearR) return 'se';
    if (nearT && inX) return 'n'; if (nearB && inX) return 's'; if (nearL && inY) return 'w'; if (nearR && inY) return 'e';
    if (!edgesOnly && w.x > r.x1 && w.x < r.x2 && w.y > r.y1 && w.y < r.y2) return 'move';
    return null;
  };

  const hit = (w: { x: number; y: number }): { target: Target; handle: Handle } | null => {
    if (mode === 'area') { const h = handleAt(draft.current.area, w); return h ? { target: { kind: 'area' }, handle: h } : null; }
    // selected zone first (so its handles win), then topmost zone
    if (sel?.kind === 'zone') { const r = rectOf(sel); const h = r && handleAt(r, w); if (h) return { target: sel, handle: h }; }
    for (let i = draft.current.zones.length - 1; i >= 0; i--) {
      const z = draft.current.zones[i];
      const h = handleAt(norm(z), w);
      if (h) return { target: { kind: 'zone', id: z.id }, handle: h };
    }
    return null;
  };

  const commit = () => {
    const d = draft.current;
    if (mode === 'area') props.onChange({ outputArea: { ...d.area } });
    else props.onChange({ zones: d.zones.map((z) => ({ ...z, ...norm(z) })) });
  };

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    (e.currentTarget as HTMLElement).focus();
    const w = toWorld(e, false);
    const h = hit(w);
    if (h) {
      setSel(h.target);
      drag.current = { type: 'edit', target: h.target, handle: h.handle, start: toWorld(e), orig: { ...rectOf(h.target)! } };
    } else if (mode === 'zones') {
      const s = toWorld(e);
      setSel(null);
      drag.current = { type: 'draw', start: s, rect: { x1: s.x, y1: s.y, x2: s.x, y2: s.y } };
    } else setSel(null);
    rerender((n) => n + 1);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const c = canvas.current!;
    if (!d) { const h = hit(toWorld(e, false)); c.style.cursor = h ? CURSOR[h.handle] : mode === 'zones' ? 'crosshair' : 'default'; return; }
    const w = toWorld(e);
    if (d.type === 'draw') { d.rect = { x1: d.start.x, y1: d.start.y, x2: w.x, y2: w.y }; sendAim(); return; }
    const r = applyHandle(d.orig, d.handle, w.x - d.start.x, w.y - d.start.y);
    if (d.target.kind === 'area') draft.current = { ...draft.current, area: r };
    else { const id = d.target.id; draft.current = { ...draft.current, zones: draft.current.zones.map((z) => (z.id === id ? { ...z, ...r } : z)) }; }
    sendAim();
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.type === 'draw') {
      const r = norm(d.rect);
      if (r.x2 - r.x1 < MIN || r.y2 - r.y1 < MIN) { rerender((n) => n + 1); return; }
      const z: SafetyZone = { id: uid('z'), name: `Zone ${draft.current.zones.length + 1}`, mode: 'mask', ...r };
      draft.current = { ...draft.current, zones: [...draft.current.zones, z] };
      setSel({ kind: 'zone', id: z.id });
    }
    commit();
    rerender((n) => n + 1);
  };

  const deleteSel = () => {
    if (sel?.kind !== 'zone') return;
    draft.current = { ...draft.current, zones: draft.current.zones.filter((z) => z.id !== sel.id) };
    setSel(null);
    props.onChange({ zones: draft.current.zones });
  };

  // render loop
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      const c = canvas.current;
      if (c) {
        const dpr = window.devicePixelRatio || 1;
        const rr = c.getBoundingClientRect();
        if (c.width !== Math.round(rr.width * dpr) || c.height !== Math.round(rr.height * dpr)) { c.width = Math.round(rr.width * dpr); c.height = Math.round(rr.height * dpr); }
        const ctx = c.getContext('2d')!;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, c.width, c.height);
        const S = Math.min(c.width, c.height) * 0.94, ox = (c.width - S) / 2, oy = (c.height - S) / 2;
        const X = (x: number) => ox + (x + 1) * S / 2, Y = (y: number) => oy + (1 - y) * S / 2;
        ctx.save(); ctx.translate(ox, oy); drawGrid(ctx, S, S); ctx.restore();
        const t = (performance.now() - t0) / 1000;
        let raw: LaserPoint[] = [];
        try { raw = src.current(t); } catch { raw = []; }
        const d = draft.current;
        const proj = { ...p, safety: { ...p.safety, zones: d.zones, outputArea: d.area } }; // includes outputAreaMode
        ctx.save(); ctx.translate(ox, oy);
        if (showCut) drawPoints(ctx, applyGeometry(raw, p), S, S, { glow: false, showBlanking: false, pointSize: dpr, clear: false, dim: 0.22 });
        drawPoints(ctx, runPipeline(raw, proj, { containsBeams: false, master: 1, maxPoints: 4095, pps: p.scanRate }).points, S, S, { glow: true, showBlanking: false, pointSize: 1.6 * dpr, clear: false });
        ctx.restore();
        // output area: darken outside
        const a = norm(d.area);
        ctx.save();
        ctx.beginPath(); ctx.rect(ox, oy, S, S); ctx.rect(X(a.x1), Y(a.y2), (a.x2 - a.x1) * S / 2, (a.y2 - a.y1) * S / 2);
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill('evenodd');
        ctx.strokeStyle = mode === 'area' ? '#3dff8f' : 'rgba(61,255,143,0.55)'; ctx.lineWidth = 2 * dpr; ctx.setLineDash(mode === 'area' ? [] : [6 * dpr, 4 * dpr]);
        ctx.strokeRect(X(a.x1), Y(a.y2), (a.x2 - a.x1) * S / 2, (a.y2 - a.y1) * S / 2);
        ctx.setLineDash([]);
        ctx.fillStyle = '#3dff8f'; ctx.font = `${11 * dpr}px Segoe UI`; ctx.fillText('OUTPUT AREA', X(a.x1) + 4 * dpr, Y(a.y2) + 13 * dpr);
        ctx.restore();
        // masking zones
        const drawRect = (r: Rect, label: string, selected: boolean, ghost = false) => {
          const n = norm(r);
          const x = X(n.x1), y = Y(n.y2), w = (n.x2 - n.x1) * S / 2, h = (n.y2 - n.y1) * S / 2;
          ctx.save();
          ctx.fillStyle = ghost ? 'rgba(255,70,70,0.12)' : selected ? 'rgba(255,60,60,0.32)' : 'rgba(255,60,60,0.2)';
          ctx.fillRect(x, y, w, h);
          ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
          ctx.strokeStyle = 'rgba(255,90,90,0.25)'; ctx.lineWidth = dpr;
          for (let k = -h; k < w; k += 10 * dpr) { ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke(); }
          ctx.restore();
          ctx.strokeStyle = selected ? '#ffffff' : '#ff4d4d'; ctx.lineWidth = (selected ? 2 : 1.5) * dpr;
          if (ghost) ctx.setLineDash([5 * dpr, 4 * dpr]);
          ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
          if (label) { ctx.fillStyle = '#ffb0b0'; ctx.font = `${11 * dpr}px Segoe UI`; ctx.fillText(label, x + 4 * dpr, y + 13 * dpr); }
        };
        for (const z of d.zones) drawRect(z, z.name, sel?.kind === 'zone' && sel.id === z.id);
        if (drag.current?.type === 'draw') drawRect(drag.current.rect, '', false, true);
        // handles for the selection
        const selRect = sel ? rectOf(sel) : null;
        if (selRect) {
          const r = norm(selRect), hs = 5 * dpr;
          ctx.fillStyle = '#fff';
          for (const [hx, hy] of [[r.x1, r.y1], [r.x2, r.y1], [r.x1, r.y2], [r.x2, r.y2], [(r.x1 + r.x2) / 2, r.y1], [(r.x1 + r.x2) / 2, r.y2], [r.x1, (r.y1 + r.y2) / 2], [r.x2, (r.y1 + r.y2) / 2]]) {
            ctx.fillRect(X(hx) - hs, Y(hy) - hs, hs * 2, hs * 2);
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p, mode, sel, showCut]);

  const selZone = sel?.kind === 'zone' ? draft.current.zones.find((z) => z.id === sel.id) : undefined;
  const area = draft.current.area;
  return (
    <div className="col">
      <div className="row">
        <div className="btn-group">
          <button className={`btn sm ${mode === 'zones' ? 'on' : ''}`} onClick={() => { setMode('zones'); setSel(null); }}>Masking zones</button>
          <button className={`btn sm ${mode === 'area' ? 'on' : ''}`} onClick={() => { setMode('area'); setSel({ kind: 'area' }); }}>Output area</button>
        </div>
        <Check label="Snap" checked={snap} onChange={setSnap} />
        <Check label="Show what is cut" checked={showCut} onChange={setShowCut} />
        {mode === 'zones' && <button className="btn sm danger" disabled={!selZone} onClick={deleteSel}>Delete zone</button>}
        {mode === 'area' && <button className="btn sm" onClick={() => { draft.current = { ...draft.current, area: { ...FULL } }; props.onChange({ outputArea: { ...FULL } }); }}>Reset to full area</button>}
        {mode === 'area' && (
          <div className="btn-group" title="How content relates to the output area">
            {(['cut', 'fit', 'stretch'] as const).map((m) => (
              <button key={m} className={`btn sm ${(p.safety.outputAreaMode ?? 'cut') === m ? 'on' : ''}`} onClick={() => props.onChange({ outputAreaMode: m })}>{m === 'cut' ? 'Cut' : m === 'fit' ? 'Scale to fit' : 'Stretch'}</button>
            ))}
          </div>
        )}
      </div>
      <div className="row" style={{ background: aimOn ? '#2a1f08' : 'var(--panel2)', border: `1px solid ${aimOn ? '#8a6213' : 'var(--line)'}`, borderRadius: 6, padding: '6px 8px' }}>
        <button className={`btn sm ${aimOn ? 'warn' : ''}`} disabled={!st?.safety.armed && !aimOn} onClick={() => setAimOn(!aimOn)}>{aimOn ? '◉ Aiming on laser' : '◎ Aim on laser'}</button>
        <span className="muted small">Power</span>
        <input type="range" min={0.01} max={AIM_MAX_POWER} step={0.005} value={aimPower} onChange={(e) => setAimPower(+e.target.value)} style={{ width: 120 }} />
        <span className="mono small">{Math.round(aimPower * 100)} %</span>
        <Check label="Include content" checked={aimContent} onChange={setAimContent} />
        <span className="muted small">{!st?.safety.armed ? 'Arm output to aim with the real laser.' : aimOn ? 'Outlines follow your edits live: green = output area, red = masking zones.' : `Low-power outlines on the real projector (max ${Math.round(AIM_MAX_POWER * 100)} %).`}</span>
      </div>
      <div tabIndex={0} onKeyDown={(e) => { if (e.key === 'Delete') { e.preventDefault(); deleteSel(); } }} style={{ outline: 'none', position: 'relative', height: 420, background: '#05060a', border: '1px solid var(--line)', borderRadius: 6, touchAction: 'none' }}>
        <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        <div className="laser-label"><span className="badge info">Safety editor · output space · not output</span></div>
      </div>
      <div className="muted small">
        {mode === 'zones'
          ? 'Drag on an empty area to draw a masking zone (blanked). Drag a zone to move it, drag its edges or corners to resize, Delete removes the selected zone. Dim lines show content that is cut.'
          : `Drag the green box or its edges/corners to set where this projector may draw. ${(p.safety.outputAreaMode ?? 'cut') === 'cut' ? 'Cut: content outside the box is blanked.' : p.safety.outputAreaMode === 'fit' ? 'Scale to fit: the whole show is scaled into the box, keeping its proportions.' : 'Stretch: the whole show is stretched to fill the box.'} Masking zones still apply at their absolute positions. Current: X ${area.x1.toFixed(2)} … ${area.x2.toFixed(2)}, Y ${area.y1.toFixed(2)} … ${area.y2.toFixed(2)}.`}
      </div>
    </div>
  );
}
