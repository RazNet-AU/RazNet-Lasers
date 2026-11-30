import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnimFrame, Animation, VectorPath, Vertex } from '../../shared/types';
import { bezierPath, ellipsePath, frameToPoints, linePath, pathsBounds, polygonPath, rectPath, simplify, starPath, textToPaths, transformPaths, frameDurationMs } from '../../shared/frames';
import { defaultCue } from '../../shared/defaults';
import { deepClone, uid, clamp } from '../../shared/util';
import { drawPoints, drawGrid, renderThumbnail } from '../lib/render';
import { useApp, loadAnimation, cacheAnimation } from '../lib/store';
import { call } from '../lib/api';
import { Check, ColorChips, Field, NumberInput, Slider, confirmDialog, promptDialog } from '../components/ui';
import { cueThumbnail } from '../components/CueEditor';

type Tool = 'select' | 'points' | 'pencil' | 'freehand' | 'line' | 'rect' | 'circle' | 'ellipse' | 'polygon' | 'bezier' | 'text';
const TOOLS: { id: Tool; label: string; tip: string }[] = [
  { id: 'select', label: '⬚ Select', tip: 'Select & move paths (Shift = add)' },
  { id: 'points', label: '• Points', tip: 'Drag points · double-click a segment to insert · Delete removes point' },
  { id: 'pencil', label: '✎ Pencil', tip: 'Click to add points · double-click / Enter / right-click to finish' },
  { id: 'freehand', label: '〰 Free', tip: 'Drag to draw freehand' },
  { id: 'line', label: '╱ Line', tip: 'Drag to draw a line' },
  { id: 'rect', label: '▭ Rect', tip: 'Drag to draw a rectangle' },
  { id: 'circle', label: '◯ Circle', tip: 'Drag from centre' },
  { id: 'ellipse', label: '⬭ Ellipse', tip: 'Drag a bounding box' },
  { id: 'polygon', label: '⬠ Poly', tip: 'Drag from centre – regular polygon / star' },
  { id: 'bezier', label: '∿ Bézier', tip: 'Press to place anchor, drag to set handle · Enter / double-click to finish' },
  { id: 'text', label: 'T Text', tip: 'Click to place text' },
];

function newAnimation(name = 'Untitled'): Animation {
  return { id: uid('anim_'), name, fps: 30, frames: [{ id: uid('f'), paths: [] }], source: 'drawn' };
}

const thumbCache = new WeakMap<AnimFrame, string>();
function frameThumb(f: AnimFrame) {
  let t = thumbCache.get(f);
  if (!t) { t = renderThumbnail(frameToPoints(f), 64); thumbCache.set(f, t); }
  return t;
}

function distToSeg(px: number, py: number, a: Vertex, b: Vertex) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - a.x) * dx + (py - a.y) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

export function FrameEditorPage() {
  const { assets, saveAsset, editAssetId, toast, saveCue, setPage, refreshAssets } = useApp();
  const [anim, setAnim] = useState<Animation>(() => newAnimation());
  const [fi, setFi] = useState(0);
  const [tool, setTool] = useState<Tool>('pencil');
  const [color, setColor] = useState('#00ff00');
  const [sides, setSides] = useState(5);
  const [star, setStar] = useState(false);
  const [textSize, setTextSize] = useState(0.2);
  const [spacing, setSpacing] = useState(0.03);
  const [onion, setOnion] = useState(true);
  const [snapGrid, setSnapGrid] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [selPaths, setSelPaths] = useState<string[]>([]);
  const [selVertex, setSelVertex] = useState<{ path: string; i: number } | null>(null);
  const [tf, setTf] = useState({ dx: 0, dy: 0, rot: 0, scale: 100 });
  const hist = useRef<{ u: Animation[]; r: Animation[] }>({ u: [], r: [] });
  const canvas = useRef<HTMLCanvasElement>(null);
  const draft = useRef<{ pts: { x: number; y: number }[]; start?: { x: number; y: number }; cur?: { x: number; y: number }; handles?: { x: number; y: number }[] } | null>(null);
  const [, redrawTick] = useState(0);
  const redraw = () => redrawTick((n) => n + 1);

  const frame = anim.frames[Math.min(fi, anim.frames.length - 1)];

  // open asset requested from elsewhere
  useEffect(() => {
    if (!editAssetId) return;
    void loadAnimation(editAssetId).then((a) => { if (a) { setAnim(deepClone(a)); setFi(0); setDirty(false); hist.current = { u: [], r: [] }; } });
    useApp.setState({ editAssetId: null });
  }, [editAssetId]);

  const commit = useCallback((next: Animation) => {
    hist.current.u.push(anim);
    if (hist.current.u.length > 80) hist.current.u.shift();
    hist.current.r = [];
    setAnim(next);
    setDirty(true);
  }, [anim]);
  const setFrame = (f: AnimFrame) => commit({ ...anim, frames: anim.frames.map((x, i) => (i === fi ? f : x)) });
  const addPaths = (paths: VectorPath[]) => { setFrame({ ...frame, paths: [...frame.paths, ...paths] }); setSelPaths(paths.map((p) => p.id)); };
  const undo = () => { const p = hist.current.u.pop(); if (p) { hist.current.r.push(anim); setAnim(p); setDirty(true); } };
  const redo = () => { const n = hist.current.r.pop(); if (n) { hist.current.u.push(anim); setAnim(n); setDirty(true); } };

  // ------------------------------------------------------------ coordinates
  const geom = () => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    const s = Math.min(r.width, r.height) / 2 * 0.95;
    return { r, s, cx: r.width / 2, cy: r.height / 2 };
  };
  const toWorld = (e: { clientX: number; clientY: number }) => {
    const { r, s, cx, cy } = geom();
    let x = (e.clientX - r.left - cx) / s, y = (cy - (e.clientY - r.top)) / s;
    if (snapGrid) { x = Math.round(x * 16) / 16; y = Math.round(y * 16) / 16; }
    return { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
  };

  // ------------------------------------------------------------ render
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const r = c.getBoundingClientRect();
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, c.width, c.height);
    const S = Math.min(c.width, c.height) * 0.95;
    const ox = (c.width - S) / 2, oy = (c.height - S) / 2;
    ctx.save(); ctx.translate(ox, oy);
    drawGrid(ctx, S, S);
    if (onion && fi > 0 && !playing) drawPoints(ctx, frameToPoints(anim.frames[fi - 1]), S, S, { glow: false, showBlanking: false, pointSize: dpr, clear: false, dim: 0.25 });
    drawPoints(ctx, frameToPoints(frame), S, S, { glow: true, showBlanking: true, pointSize: 1.6 * dpr, clear: false });
    const map = (x: number, y: number): [number, number] => [S / 2 + x * S / 2, S / 2 - y * S / 2];
    // selection & vertices
    if (!playing) for (const p of frame.paths) {
      const selected = selPaths.includes(p.id);
      if (!selected && tool !== 'points') continue;
      ctx.strokeStyle = selected ? 'rgba(90,160,255,.9)' : 'rgba(255,255,255,.25)';
      ctx.fillStyle = ctx.strokeStyle;
      for (let i = 0; i < p.vertices.length; i++) {
        const [X, Y] = map(p.vertices[i].x, p.vertices[i].y);
        const isSel = selVertex?.path === p.id && selVertex.i === i;
        ctx.beginPath(); ctx.arc(X, Y, (isSel ? 5 : 3) * dpr, 0, Math.PI * 2);
        if (isSel) { ctx.fillStyle = '#fff'; ctx.fill(); ctx.fillStyle = 'rgba(90,160,255,.9)'; } else ctx.stroke();
      }
      if (selected && tool === 'select') {
        const b = pathsBounds([p]);
        const [x1, y1] = map(b.minX, b.maxY), [x2, y2] = map(b.maxX, b.minY);
        ctx.setLineDash([4, 4]); ctx.strokeRect(x1 - 4, y1 - 4, x2 - x1 + 8, y2 - y1 + 8); ctx.setLineDash([]);
      }
    }
    // draft
    const d = draft.current;
    if (d) {
      const preview = draftPaths(d);
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = dpr; ctx.setLineDash([3, 3]);
      for (const p of preview) {
        ctx.beginPath();
        p.vertices.forEach((v, i) => { const [X, Y] = map(v.x, v.y); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); });
        if (p.closed) ctx.closePath();
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.restore();
  });

  // ------------------------------------------------------------ drafts → paths
  const draftPaths = (d: NonNullable<typeof draft.current>): VectorPath[] => {
    const s = d.start, c = d.cur;
    switch (tool) {
      case 'pencil': return d.pts.length ? [{ id: 'd', closed: false, vertices: [...d.pts, ...(c ? [c] : [])].map((p) => ({ ...p, c: color })) }] : [];
      case 'freehand': return d.pts.length > 1 ? [{ id: 'd', closed: false, vertices: d.pts.map((p) => ({ ...p, c: color })) }] : [];
      case 'line': return s && c ? [linePath(s.x, s.y, c.x, c.y, color)] : [];
      case 'rect': return s && c ? [rectPath(s.x, s.y, c.x, c.y, color)] : [];
      case 'circle': { if (!s || !c) return []; const r = Math.hypot(c.x - s.x, c.y - s.y); return [ellipsePath(s.x, s.y, r, r, color, 48)]; }
      case 'ellipse': return s && c ? [ellipsePath((s.x + c.x) / 2, (s.y + c.y) / 2, Math.abs(c.x - s.x) / 2, Math.abs(c.y - s.y) / 2, color, 48)] : [];
      case 'polygon': {
        if (!s || !c) return [];
        const r = Math.hypot(c.x - s.x, c.y - s.y), rot = Math.atan2(c.y - s.y, c.x - s.x) - Math.PI / 2;
        return [star ? starPath(s.x, s.y, r, r * 0.45, sides, color, rot) : polygonPath(s.x, s.y, r, sides, color, rot)];
      }
      case 'bezier': {
        const anchors = d.pts, hs = d.handles ?? [];
        if (anchors.length < 2) return anchors.length && c ? [linePath(anchors[0].x, anchors[0].y, c.x, c.y, color)] : [];
        const cps: { x: number; y: number }[] = [];
        for (let i = 0; i < anchors.length - 1; i++) {
          const a = anchors[i], b = anchors[i + 1], ha = hs[i] ?? a, hb = hs[i + 1] ?? b;
          if (i === 0) cps.push(a);
          cps.push({ x: ha.x, y: ha.y }, { x: 2 * b.x - hb.x, y: 2 * b.y - hb.y }, b);
        }
        return [bezierPath(cps, color, 20)];
      }
    }
    return [];
  };

  const finishDraft = () => {
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if (tool === 'pencil') { if (d.pts.length >= 2) addPaths([{ id: uid('p'), closed: false, kind: 'pencil', vertices: d.pts.map((p) => ({ ...p, c: color })) }]); }
    else if (tool === 'bezier') { d.cur = undefined; const p = draftPaths(d); if (d.pts.length >= 2) addPaths(p.map((x) => ({ ...x, id: uid('p') }))); }
    redraw();
  };

  // ------------------------------------------------------------ pointer handling
  const hitPath = (w: { x: number; y: number }) => {
    const tol = 0.03;
    for (let k = frame.paths.length - 1; k >= 0; k--) {
      const p = frame.paths[k], v = p.vertices;
      if (v.length === 1 && Math.hypot(v[0].x - w.x, v[0].y - w.y) < tol) return p;
      const list = p.closed ? [...v, v[0]] : v;
      for (let i = 1; i < list.length; i++) if (distToSeg(w.x, w.y, list[i - 1], list[i]) < tol) return p;
    }
    return null;
  };
  const hitVertex = (w: { x: number; y: number }) => {
    let best: { path: string; i: number; d: number } | null = null;
    for (const p of frame.paths) p.vertices.forEach((v, i) => { const d = Math.hypot(v.x - w.x, v.y - w.y); if (d < 0.035 && (!best || d < best.d)) best = { path: p.id, i, d }; });
    return best as { path: string; i: number; d: number } | null;
  };

  const onDown = (e: React.PointerEvent) => {
    if (playing) return;
    const w = toWorld(e);
    if (e.button === 2) { if (tool === 'pencil' || tool === 'bezier') finishDraft(); return; }
    try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (tool === 'select') {
      const p = hitPath(w);
      if (!p) { setSelPaths([]); return; }
      const ids = e.shiftKey ? (selPaths.includes(p.id) ? selPaths.filter((x) => x !== p.id) : [...selPaths, p.id]) : selPaths.includes(p.id) ? selPaths : [p.id];
      setSelPaths(ids);
      const before = anim; let last = w; let moved = false; let cur = frame;
      const move = (ev: PointerEvent) => {
        const q = toWorld(ev); const dx = q.x - last.x, dy = q.y - last.y; last = q; moved = true;
        cur = { ...cur, paths: cur.paths.map((pp) => (ids.includes(pp.id) ? transformPaths([pp], (x, y) => [x + dx, y + dy])[0] : pp)) };
        setAnim({ ...before, frames: before.frames.map((f, i) => (i === fi ? cur : f)) });
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (moved) { hist.current.u.push(before); hist.current.r = []; setDirty(true); } };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      return;
    }
    if (tool === 'points') {
      const hv = hitVertex(w);
      if (!hv) { setSelVertex(null); return; }
      setSelVertex({ path: hv.path, i: hv.i });
      const before = anim; let moved = false;
      const move = (ev: PointerEvent) => {
        const q = toWorld(ev); moved = true;
        const f2 = { ...frame, paths: frame.paths.map((p) => (p.id === hv.path ? { ...p, vertices: p.vertices.map((v, i) => (i === hv.i ? { ...v, x: q.x, y: q.y } : v)) } : p)) };
        setAnim({ ...before, frames: before.frames.map((f, i) => (i === fi ? f2 : f)) });
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (moved) { hist.current.u.push(before); hist.current.r = []; setDirty(true); } };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      return;
    }
    if (tool === 'text') {
      void promptDialog('Text', 'LASER').then((t) => { if (t) addPaths(textToPaths(t, w.x, w.y, textSize, color)); });
      return;
    }
    if (tool === 'pencil') {
      if (!draft.current) draft.current = { pts: [] };
      draft.current.pts.push(w);
      redraw();
      return;
    }
    if (tool === 'bezier') {
      if (!draft.current) draft.current = { pts: [], handles: [] };
      const d = draft.current;
      d.pts.push(w); d.handles!.push(w);
      const idx = d.pts.length - 1;
      const move = (ev: PointerEvent) => { d.handles![idx] = toWorld(ev); redraw(); };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      redraw();
      return;
    }
    // drag tools
    draft.current = { pts: [w], start: w, cur: w };
    const move = (ev: PointerEvent) => {
      const q = toWorld(ev);
      if (!draft.current) return;
      draft.current.cur = q;
      if (tool === 'freehand') draft.current.pts.push(q);
      redraw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const d = draft.current; draft.current = null;
      if (!d) return;
      if (tool === 'freehand') {
        const pts = simplify(d.pts, 0.006);
        if (pts.length >= 2) addPaths([{ id: uid('p'), closed: false, kind: 'freehand', vertices: pts.map((p) => ({ ...p, c: color })) }]);
      } else if (d.start && d.cur && Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y) > 0.01) {
        addPaths(draftPaths(d).map((p) => ({ ...p, id: uid('p') })));
      }
      redraw();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const onMove = (e: React.PointerEvent) => {
    if ((tool === 'pencil' || tool === 'bezier') && draft.current) { draft.current.cur = toWorld(e); redraw(); }
  };

  const onDouble = (e: React.MouseEvent) => {
    if (tool === 'pencil' || tool === 'bezier') { if (draft.current && tool === 'pencil') draft.current.pts.pop(); finishDraft(); return; }
    if (tool === 'points') {
      const w = toWorld(e);
      for (const p of frame.paths) {
        const list = p.closed ? [...p.vertices, p.vertices[0]] : p.vertices;
        for (let i = 1; i < list.length; i++) {
          if (distToSeg(w.x, w.y, list[i - 1], list[i]) < 0.02) {
            const v = { x: w.x, y: w.y, c: list[i - 1].c };
            setFrame({ ...frame, paths: frame.paths.map((pp) => (pp.id === p.id ? { ...pp, vertices: [...pp.vertices.slice(0, i), v, ...pp.vertices.slice(i)] } : pp)) });
            setSelVertex({ path: p.id, i });
            return;
          }
        }
      }
    }
  };

  // keyboard (Delete / Enter / undo)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Enter') { finishDraft(); }
      else if (e.key === 'Delete') {
        if (tool === 'points' && selVertex) {
          setFrame({ ...frame, paths: frame.paths.map((p) => (p.id === selVertex.path ? { ...p, vertices: p.vertices.filter((_, i) => i !== selVertex.i) } : p)).filter((p) => p.vertices.length > 0) });
          setSelVertex(null);
        } else if (selPaths.length) { setFrame({ ...frame, paths: frame.paths.filter((p) => !selPaths.includes(p.id)) }); setSelPaths([]); }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setTool('select'); setSelPaths(frame.paths.map((p) => p.id)); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // playback
  useEffect(() => {
    if (!playing) return;
    let to: ReturnType<typeof setTimeout>;
    let i = fi;
    const step = () => { i = (i + 1) % anim.frames.length; setFi(i); to = setTimeout(step, frameDurationMs(anim.frames[i], anim.fps)); };
    to = setTimeout(step, frameDurationMs(anim.frames[i], anim.fps));
    return () => clearTimeout(to);
  }, [playing, anim]);

  // ------------------------------------------------------------ actions
  const applyColor = (c: string) => {
    setColor(c);
    if (tool === 'points' && selVertex) setFrame({ ...frame, paths: frame.paths.map((p) => (p.id === selVertex.path ? { ...p, vertices: p.vertices.map((v, i) => (i === selVertex.i ? { ...v, c } : v)) } : p)) });
    else if (selPaths.length) setFrame({ ...frame, paths: frame.paths.map((p) => (selPaths.includes(p.id) ? { ...p, vertices: p.vertices.map((v) => ({ ...v, c })) } : p)) });
  };
  const applyTransform = () => {
    const targets = selPaths.length ? selPaths : frame.paths.map((p) => p.id);
    const b = pathsBounds(frame.paths.filter((p) => targets.includes(p.id)));
    const a = (tf.rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a), k = tf.scale / 100;
    setFrame({ ...frame, paths: frame.paths.map((p) => (targets.includes(p.id) ? transformPaths([p], (x, y) => { const u = (x - b.cx) * k, v = (y - b.cy) * k; return [b.cx + u * cs - v * sn + tf.dx, b.cy + u * sn + v * cs + tf.dy]; })[0] : p)) });
    setTf({ dx: 0, dy: 0, rot: 0, scale: 100 });
  };
  const resample = () => {
    const targets = selPaths.length ? selPaths : frame.paths.map((p) => p.id);
    setFrame({ ...frame, paths: frame.paths.map((p) => {
      if (!targets.includes(p.id) || p.vertices.length < 2) return p;
      const list = p.closed ? [...p.vertices, p.vertices[0]] : p.vertices;
      const out: Vertex[] = [list[0]];
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
        for (let j = 1; j <= n; j++) out.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n, c: b.c });
      }
      if (p.closed) out.pop();
      return { ...p, vertices: out };
    }) });
  };
  const frameOps = {
    add: () => { commit({ ...anim, frames: [...anim.frames.slice(0, fi + 1), { id: uid('f'), paths: [] }, ...anim.frames.slice(fi + 1)] }); setFi(fi + 1); },
    dup: () => { const c = { ...deepClone(frame), id: uid('f') }; commit({ ...anim, frames: [...anim.frames.slice(0, fi + 1), c, ...anim.frames.slice(fi + 1)] }); setFi(fi + 1); },
    del: () => { if (anim.frames.length < 2) return; commit({ ...anim, frames: anim.frames.filter((_, i) => i !== fi) }); setFi(Math.max(0, fi - 1)); },
    move: (from: number, to: number) => { if (to < 0 || to >= anim.frames.length) return; const fr = anim.frames.slice(); const [x] = fr.splice(from, 1); fr.splice(to, 0, x); commit({ ...anim, frames: fr }); setFi(to); },
  };
  const save = async () => {
    const thumb = renderThumbnail(frameToPoints(anim.frames[0]), 96);
    cacheAnimation(anim);
    await saveAsset(anim, { thumbnail: thumb, name: anim.name });
    setDirty(false);
    toast(`Saved "${anim.name}"`, 'ok');
  };
  const open = async (id: string) => {
    if (dirty && !(await confirmDialog('Discard unsaved changes?', undefined, { danger: true, okLabel: 'Discard' }))) return;
    const a = await loadAnimation(id);
    if (a) { setAnim(deepClone(a)); setFi(0); setDirty(false); setSelPaths([]); hist.current = { u: [], r: [] }; }
  };
  const importIlda = async () => {
    const res = await call<{ ok: boolean; meta?: { id: string; name: string; frameCount: number }; error?: string; warnings?: string[] }[]>('asset:importIlda');
    await refreshAssets();
    for (const r of res) {
      if (r.ok && r.meta) { toast(`Imported ${r.meta.name} (${r.meta.frameCount} frames)${r.warnings?.length ? ' – ' + r.warnings.join('; ') : ''}`, r.warnings?.length ? 'warn' : 'ok'); await open(r.meta.id); }
      else toast(`Import failed: ${r.error}`, 'error');
    }
  };
  const toCue = async () => {
    await save();
    const cue = defaultCue({ name: anim.name, content: { kind: 'animation', assetId: anim.id }, category: 'Animations', loop: true });
    cue.thumbnail = cueThumbnail(cue);
    await saveCue(cue);
    toast(`Cue "${cue.name}" created in the Cue Library`, 'ok');
  };

  const animList = useMemo(() => assets.filter((a) => a.kind !== 'audio'), [assets]);
  const totalPts = frameToPoints(frame).length;

  return (
    <div className="page noscroll">
      <div className="page-head" style={{ marginBottom: 8 }}>
        <h1>Frame Editor</h1>
        <input type="text" value={anim.name} onChange={(e) => { setAnim({ ...anim, name: e.target.value }); setDirty(true); }} style={{ width: 200 }} />
        {dirty && <span className="badge warn">unsaved</span>}
        <button className="btn primary" onClick={save}>Save</button>
        <button className="btn" onClick={async () => { if (dirty && !(await confirmDialog('Discard unsaved changes?', undefined, { danger: true }))) return; setAnim(newAnimation()); setFi(0); setDirty(false); hist.current = { u: [], r: [] }; }}>New</button>
        <button className="btn" onClick={() => { setAnim({ ...deepClone(anim), id: uid('anim_'), name: anim.name + ' copy' }); setDirty(true); }}>Duplicate</button>
        <button className="btn" onClick={importIlda}>Import ILDA…</button>
        <button className="btn" onClick={async () => { await save(); const f = await call<string | null>('asset:exportIlda', anim.id, 5); if (f) toast(`Exported ${f}`, 'ok'); }}>Export ILDA…</button>
        <button className="btn" onClick={toCue}>Convert to cue</button>
        <div className="btn-group"><button className="btn sm" onClick={undo}>↶</button><button className="btn sm" onClick={redo}>↷</button></div>
        <span className="muted small right">{anim.frames.length} frames · {totalPts} pts this frame · {anim.fps} fps</span>
      </div>
      <div className="editor" style={{ flex: 1, minHeight: 0 }}>
        <div className="col" style={{ minHeight: 0 }}>
          <div className="panel" style={{ padding: 8 }}>
            <h3>Tools</h3>
            <div className="tools">{TOOLS.map((t) => <button key={t.id} title={t.tip} className={`btn ${tool === t.id ? 'on' : ''}`} onClick={() => { finishDraft(); setTool(t.id); }}>{t.label}</button>)}</div>
            <div className="muted small" style={{ marginTop: 6 }}>{TOOLS.find((t) => t.id === tool)?.tip}</div>
          </div>
          <div className="panel" style={{ padding: 8, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <h3>Graphics & animations</h3>
            <div className="list" style={{ flex: 1 }}>
              {animList.map((a) => (
                <div key={a.id} className={`list-item ${a.id === anim.id ? 'sel' : ''}`} onClick={() => open(a.id)}>
                  {a.thumbnail ? <img src={a.thumbnail} width={26} height={26} style={{ borderRadius: 3 }} /> : <span className="swatch" />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span><span className="right dim small">{a.frameCount}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="canvas-wrap" onContextMenu={(e) => e.preventDefault()}>
          <canvas ref={canvas} onPointerDown={onDown} onPointerMove={onMove} onDoubleClick={onDouble} style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }} />
          <div className="laser-label"><span className="badge info">Editor · not output</span>{playing && <span className="badge ok">playing</span>}</div>
        </div>
        <div className="col" style={{ minHeight: 0, overflow: 'auto' }}>
          <div className="panel" style={{ padding: 10 }}>
            <h3>Colour</h3>
            <div className="row"><input type="color" value={color} onChange={(e) => applyColor(e.target.value)} /><ColorChips onPick={applyColor} /></div>
            <div className="muted small" style={{ marginTop: 4 }}>Applies to new drawing{tool === 'points' ? ' and the selected point' : ' and selected paths'}.</div>
          </div>
          <div className="panel" style={{ padding: 10 }}>
            <h3>Drawing</h3>
            <Slider label="Polygon sides" value={sides} min={3} max={12} step={1} onChange={setSides} />
            <Check label="Star shape" checked={star} onChange={setStar} />
            <Slider label="Text size" value={textSize} min={0.05} max={0.8} onChange={setTextSize} />
            <Slider label="Point spacing" value={spacing} min={0.005} max={0.2} step={0.005} onChange={setSpacing} />
            <button className="btn sm" onClick={resample}>Resample {selPaths.length ? 'selection' : 'frame'} with spacing</button>
            <div className="row" style={{ marginTop: 6 }}>
              <Check label="Onion skin" checked={onion} onChange={setOnion} />
              <Check label="Snap to grid" checked={snapGrid} onChange={setSnapGrid} />
            </div>
          </div>
          <div className="panel" style={{ padding: 10 }}>
            <h3>Transform {selPaths.length ? `(${selPaths.length} selected)` : '(whole frame)'}</h3>
            <Slider label="Move X" value={tf.dx} min={-1} max={1} onChange={(dx) => setTf({ ...tf, dx })} />
            <Slider label="Move Y" value={tf.dy} min={-1} max={1} onChange={(dy) => setTf({ ...tf, dy })} />
            <Slider label="Rotate °" value={tf.rot} min={-180} max={180} step={1} onChange={(rot) => setTf({ ...tf, rot })} />
            <Slider label="Scale %" value={tf.scale} min={5} max={400} step={1} onChange={(scale) => setTf({ ...tf, scale })} />
            <div className="row">
              <button className="btn sm primary" onClick={applyTransform}>Apply</button>
              <button className="btn sm" onClick={() => setFrame({ ...frame, paths: frame.paths.map((p) => (selPaths.length && !selPaths.includes(p.id) ? p : transformPaths([p], (x, y) => [-x, y])[0])) })}>Flip H</button>
              <button className="btn sm" onClick={() => setFrame({ ...frame, paths: frame.paths.map((p) => (selPaths.length && !selPaths.includes(p.id) ? p : transformPaths([p], (x, y) => [x, -y])[0])) })}>Flip V</button>
              <button className="btn sm" disabled={!selPaths.length} onClick={() => setFrame({ ...frame, paths: frame.paths.map((p) => (selPaths.includes(p.id) ? { ...p, closed: !p.closed } : p)) })}>Open/close</button>
              <button className="btn sm danger" disabled={!selPaths.length} onClick={() => { setFrame({ ...frame, paths: frame.paths.filter((p) => !selPaths.includes(p.id)) }); setSelPaths([]); }}>Delete</button>
            </div>
          </div>
          {selVertex && tool === 'points' && (() => {
            const p = frame.paths.find((x) => x.id === selVertex.path); const v = p?.vertices[selVertex.i];
            if (!p || !v) return null;
            const setV = (nv: Partial<Vertex>) => setFrame({ ...frame, paths: frame.paths.map((pp) => (pp.id === p.id ? { ...pp, vertices: pp.vertices.map((x, i) => (i === selVertex.i ? { ...x, ...nv } : x)) } : pp)) });
            return (
              <div className="panel" style={{ padding: 10 }}>
                <h3>Point {selVertex.i + 1} / {p.vertices.length}</h3>
                <div className="row"><Field label="X"><NumberInput value={+v.x.toFixed(4)} min={-1} max={1} step={0.01} onChange={(x) => setV({ x })} /></Field><Field label="Y"><NumberInput value={+v.y.toFixed(4)} min={-1} max={1} step={0.01} onChange={(y) => setV({ y })} /></Field><Field label="Colour"><input type="color" value={v.c} onChange={(e) => setV({ c: e.target.value })} /></Field></div>
              </div>
            );
          })()}
          <div className="panel" style={{ padding: 10 }}>
            <h3>Timing</h3>
            <div className="row">
              <Field label="Animation fps"><NumberInput value={anim.fps} min={1} max={120} step={1} onChange={(fps) => commit({ ...anim, fps })} /></Field>
              <Field label="This frame (ms, 0=auto)"><NumberInput value={frame.durationMs ?? 0} min={0} max={60000} step={10} onChange={(ms) => setFrame({ ...frame, durationMs: ms || undefined })} /></Field>
            </div>
            <button className="btn sm" style={{ marginTop: 6 }} onClick={() => commit({ ...anim, frames: anim.frames.map((f) => ({ ...f, durationMs: frame.durationMs })) })}>Apply duration to all frames</button>
          </div>
        </div>
        <div className="frames">
          <div className="col" style={{ flex: 'none' }}>
            <button className={`btn sm ${playing ? 'on' : ''}`} onClick={() => setPlaying(!playing)}>{playing ? '■ Stop' : '▶ Play'}</button>
            <div className="row nowrap" style={{ gap: 3 }}>
              <button className="btn sm icon" onClick={frameOps.add} title="Add blank frame">＋</button>
              <button className="btn sm icon" onClick={frameOps.dup} title="Duplicate frame">⧉</button>
              <button className="btn sm icon danger" onClick={frameOps.del} title="Delete frame">✕</button>
            </div>
            <div className="row nowrap" style={{ gap: 3 }}>
              <button className="btn sm icon" onClick={() => frameOps.move(fi, fi - 1)}>◀</button>
              <button className="btn sm icon" onClick={() => frameOps.move(fi, fi + 1)}>▶</button>
            </div>
          </div>
          {anim.frames.map((f, i) => (
            <div key={f.id} className={`frame-thumb ${i === fi ? 'sel' : ''}`} onClick={() => { setFi(i); setSelPaths([]); setSelVertex(null); }}
              draggable onDragStart={(e) => e.dataTransfer.setData('text/frame', String(i))} onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { const from = +e.dataTransfer.getData('text/frame'); if (!Number.isNaN(from)) frameOps.move(from, i); }}>
              <img src={frameThumb(f)} draggable={false} /><span>{i + 1}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
