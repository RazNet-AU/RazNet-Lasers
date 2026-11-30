import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BlockKind, Cue, LaserPoint, Marker, Show, Timeline, TimelineBlock, Track } from '../../shared/types';
import { defaultTrack } from '../../shared/defaults';
import { renderCue } from '../../shared/content';
import { applyEffects, newEffect } from '../../shared/effects';
import { defaultCue } from '../../shared/defaults';
import { formatSecondsTc, formatTime } from '../../shared/timecode';
import { deepClone, uid } from '../../shared/util';
import { defaultsForGenerator } from '../lib/genHelpers';
import { useApp, useActiveShow, uiAssets } from '../lib/store';
import { call } from '../lib/api';
import { audio, transport } from '../lib/audio';
import { clockNow, engine, useEngineStatus } from '../lib/engine';
import { LaserView, OutputMonitor } from '../components/LaserView';
import { ContentEditor, EffectStack } from '../components/CueEditor';
import { Check, Field, NumberInput, Select, confirmDialog } from '../components/ui';
import { MARKER_ACTIONS } from './Timecode';

const ROW = 56;
const HEAD = 200;

let clipboard: { blocks: TimelineBlock[]; trackOffset: number[] } | null = null;

type Sel = { kind: 'block'; ids: string[] } | { kind: 'track'; id: string } | { kind: 'marker'; id: string } | null;

/** Local (UI-only) timeline evaluation for the preview pane. */
export function evalTimeline(tl: Timeline, cues: Map<string, Cue>, T: number): LaserPoint[] {
  const tracks = tl.tracks.filter((t) => t.kind === 'laser');
  const solo = tracks.some((t) => t.solo);
  const parts: LaserPoint[][] = [];
  const fx: { e: TimelineBlock['effects']; k: number }[] = [];
  for (const tr of tracks) {
    if (tr.muted || (solo && !tr.solo)) continue;
    for (const b of tr.blocks) {
      if (T < b.start || T >= b.start + b.duration) continue;
      let k = 1;
      if (b.fadeIn > 0) k = Math.min(k, (T - b.start) / b.fadeIn);
      if (b.fadeOut > 0) k = Math.min(k, (b.start + b.duration - T) / b.fadeOut);
      const tau = (T - b.start) * (b.speed || 1);
      if (b.kind === 'effect' || b.kind === 'color') { fx.push({ e: b.effects, k }); continue; }
      const cue = b.cueId ? cues.get(b.cueId) : b.content ? defaultCue({ content: b.content, effects: [] }) : undefined;
      if (!cue) continue;
      const pts = renderCue(cue, tau, uiAssets, b.effects).points;
      parts.push(pts.map((p) => ({ ...p, r: p.r * k, g: p.g * k, b: p.b * k })));
    }
  }
  let out: LaserPoint[] = [];
  for (const p of parts) { if (p.length) { out.push({ ...p[0], r: 0, g: 0, b: 0, blank: true }); out.push(...p); } }
  for (const f of fx) out = applyEffects(out, f.e, T);
  return out;
}

export function TimelinePage() {
  const show = useActiveShow();
  if (!show) return <div className="page">No show</div>;
  return <TimelineEditor key={show.id} show={show} />;
}

function TimelineEditor({ show }: { show: Show }) {
  const { saveShow, cues, toast, projectors } = useApp();
  const st = useEngineStatus();
  const [tl, setTl] = useState<Timeline>(() => deepClone(show.timeline));
  const [sel, setSel] = useState<Sel>(null);
  const [pps, setPps] = useState(40);
  const [snap, setSnap] = useState(true);
  const [dragTrack, setDragTrack] = useState<string | null>(null);
  const [cueFilter, setCueFilter] = useState('');
  const hist = useRef<{ undo: Timeline[]; redo: Timeline[] }>({ undo: [], redo: [] });
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const cueMap = useMemo(() => new Map(cues.map((c) => [c.id, c])), [cues]);
  const width = Math.max(tl.durationSec, 10) * pps;
  const [, force] = useState(0);
  useEffect(() => audio.onChange(() => force((n) => n + 1)), []);

  // external changes (e.g. markers edited on the Timecode page) flow in when not mid-edit
  const lastSaved = useRef(JSON.stringify(show.timeline));
  useEffect(() => {
    const s = JSON.stringify(show.timeline);
    if (s !== lastSaved.current) { lastSaved.current = s; setTl(deepClone(show.timeline)); }
  }, [show.timeline]);

  const commit = useCallback((next: Timeline, prev: Timeline = tl) => {
    hist.current.undo.push(deepClone(prev));
    if (hist.current.undo.length > 100) hist.current.undo.shift();
    hist.current.redo = [];
    setTl(next);
    lastSaved.current = JSON.stringify(next);
    void saveShow({ ...show, timeline: next });
  }, [tl, show, saveShow]);

  const undo = () => { const p = hist.current.undo.pop(); if (!p) return; hist.current.redo.push(deepClone(tl)); setTl(p); lastSaved.current = JSON.stringify(p); void saveShow({ ...show, timeline: p }); };
  const redo = () => { const n = hist.current.redo.pop(); if (!n) return; hist.current.undo.push(deepClone(tl)); setTl(n); lastSaved.current = JSON.stringify(n); void saveShow({ ...show, timeline: n }); };

  const snapT = (t: number, force2 = false) => (snap || force2) && tl.snapSec > 0 ? Math.round(t / tl.snapSec) * tl.snapSec : Math.round(t * 1000) / 1000;
  const selIds = sel?.kind === 'block' ? sel.ids : [];
  const findBlock = (id: string) => { for (const t of tl.tracks) { const b = t.blocks.find((x) => x.id === id); if (b) return { t, b }; } return null; };
  const selBlock = selIds.length === 1 ? findBlock(selIds[0]) : null;
  const updateBlock = (id: string, p: Partial<TimelineBlock>) => commit({ ...tl, tracks: tl.tracks.map((t) => ({ ...t, blocks: t.blocks.map((b) => (b.id === id ? { ...b, ...p } : b)) })) });
  const updateTrack = (id: string, p: Partial<Track>) => commit({ ...tl, tracks: tl.tracks.map((t) => (t.id === id ? { ...t, ...p } : t)) });

  // playhead animation without re-rendering React
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const T = clockNow();
      if (playhead.current) playhead.current.style.left = `${HEAD + T * pps}px`;
      const sc = scroller.current;
      if (sc && engine.status?.clock.running) {
        const x = HEAD + T * pps;
        if (x > sc.scrollLeft + sc.clientWidth - 60) sc.scrollLeft = x - HEAD - 40;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [pps]);

  // ------------------------------------------------------------ editing ops
  const newBlock = (kind: BlockKind, start: number, cue?: Cue): TimelineBlock => ({
    id: uid('blk_'), kind, start: Math.max(0, start), duration: 4, fadeIn: 0.25, fadeOut: 0.25, speed: 1, transition: 'crossfade',
    label: cue?.name ?? { cue: 'Cue', animation: 'Animation', effect: 'Effect', text: 'Text', color: 'Colour' }[kind],
    color: cue?.color ?? { cue: '#2e7dff', animation: '#00a5a5', effect: '#fa4', text: '#0a8', color: '#f4a' }[kind],
    cueId: cue?.id,
    content: kind === 'text' ? { kind: 'generator', generator: 'text', params: { ...defaultsForGenerator('text'), text: 'TEXT' } } : kind === 'animation' ? { kind: 'animation', assetId: '' } : undefined,
    effects: kind === 'effect' ? [newEffect('rotate')] : kind === 'color' ? [newEffect('colorCycle')] : [],
  });
  const addBlock = (trackId: string, b: TimelineBlock) => {
    commit({ ...tl, durationSec: Math.max(tl.durationSec, b.start + b.duration), tracks: tl.tracks.map((t) => (t.id === trackId ? { ...t, blocks: [...t.blocks, b] } : t)) });
    setSel({ kind: 'block', ids: [b.id] });
  };
  const laserTracks = tl.tracks.filter((t) => t.kind === 'laser');
  const targetTrack = () => (sel?.kind === 'track' ? tl.tracks.find((t) => t.id === sel.id && t.kind === 'laser') : undefined) ?? (selBlock?.t.kind === 'laser' ? selBlock.t : undefined) ?? laserTracks[0];

  const deleteSel = () => {
    if (sel?.kind === 'block') commit({ ...tl, tracks: tl.tracks.map((t) => (t.locked ? t : { ...t, blocks: t.blocks.filter((b) => !sel.ids.includes(b.id)) })) });
    if (sel?.kind === 'marker') commit({ ...tl, markers: tl.markers.filter((m) => m.id !== sel.id) });
    setSel(null);
  };
  const copySel = () => {
    if (sel?.kind !== 'block') return false;
    const items = tl.tracks.flatMap((t, ti) => t.blocks.filter((b) => sel.ids.includes(b.id)).map((b) => ({ b, ti })));
    if (!items.length) return false;
    const minT = Math.min(...items.map((i) => i.b.start));
    const minTi = Math.min(...items.map((i) => i.ti));
    clipboard = { blocks: items.map((i) => ({ ...deepClone(i.b), start: i.b.start - minT })), trackOffset: items.map((i) => i.ti - minTi) };
    return true;
  };
  const paste = () => {
    if (!clipboard) return;
    const T = snapT(clockNow());
    const baseTi = Math.max(0, tl.tracks.indexOf(targetTrack() ?? tl.tracks[0]));
    const next = deepClone(tl);
    const ids: string[] = [];
    clipboard.blocks.forEach((b, i) => {
      const tr = next.tracks[Math.min(next.tracks.length - 1, baseTi + clipboard!.trackOffset[i])];
      if (tr.kind !== 'laser' || tr.locked) return;
      const nb = { ...deepClone(b), id: uid('blk_'), start: T + b.start };
      ids.push(nb.id);
      tr.blocks.push(nb);
      next.durationSec = Math.max(next.durationSec, nb.start + nb.duration);
    });
    commit(next);
    setSel({ kind: 'block', ids });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Delete') { e.preventDefault(); deleteSel(); }
      else if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); copySel(); }
      else if (ctrl && e.key.toLowerCase() === 'x') { e.preventDefault(); if (copySel()) deleteSel(); }
      else if (ctrl && e.key.toLowerCase() === 'v') { e.preventDefault(); paste(); }
      else if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); if (copySel()) paste(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------ mouse: blocks
  const startDrag = (e: React.MouseEvent, trackIdx: number, b: TimelineBlock, mode: 'move' | 'l' | 'r') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const track = tl.tracks[trackIdx];
    let ids = selIds.includes(b.id) ? selIds : [b.id];
    if (e.shiftKey) { ids = selIds.includes(b.id) ? selIds.filter((x) => x !== b.id) : [...selIds, b.id]; setSel({ kind: 'block', ids }); return; }
    setSel({ kind: 'block', ids });
    if (track.locked) return;
    const before = deepClone(tl);
    const x0 = e.clientX, y0 = e.clientY;
    const orig = new Map(tl.tracks.flatMap((t, ti) => t.blocks.map((bb) => [bb.id, { ...bb, ti }] as const)));
    let moved = false;
    let latest = tl;
    const onMove = (ev: MouseEvent) => {
      const dt = (ev.clientX - x0) / pps;
      const dRow = mode === 'move' ? Math.round((ev.clientY - y0) / ROW) : 0;
      if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return;
      moved = true;
      const next = deepClone(before);
      for (const id of ids) {
        const o = orig.get(id)!;
        let start = o.start, duration = o.duration;
        if (mode === 'move') start = Math.max(0, snapT(o.start + dt));
        if (mode === 'l') { const end = o.start + o.duration; start = Math.min(end - 0.1, Math.max(0, snapT(o.start + dt))); duration = end - start; }
        if (mode === 'r') duration = Math.max(0.1, snapT(o.start + o.duration + dt) - o.start);
        const srcT = next.tracks[o.ti];
        let dstIdx = Math.max(0, Math.min(next.tracks.length - 1, o.ti + dRow));
        if (next.tracks[dstIdx].kind !== 'laser' || next.tracks[dstIdx].locked) dstIdx = o.ti;
        const blk = srcT.blocks.find((x) => x.id === id)!;
        srcT.blocks = srcT.blocks.filter((x) => x.id !== id);
        next.tracks[dstIdx].blocks.push({ ...blk, start, duration });
        next.durationSec = Math.max(next.durationSec, start + duration);
      }
      latest = next;
      setTl(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (moved) commit(latest, before);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // ------------------------------------------------------------ scrubbing
  const scrub = (e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const seekAt = (cx: number) => transport.seek(Math.max(0, (cx - rect.left) / pps));
    seekAt(e.clientX);
    const onMove = (ev: MouseEvent) => seekAt(ev.clientX);
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const onLaneDrop = (e: React.DragEvent, track: Track) => {
    e.preventDefault();
    setDragTrack(null);
    if (track.kind !== 'laser' || track.locked) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const T = snapT((e.clientX - rect.left) / pps);
    const cueId = e.dataTransfer.getData('text/cue');
    const kind = e.dataTransfer.getData('text/blockkind') as BlockKind;
    const cue = cueMap.get(cueId);
    if (cue) addBlock(track.id, newBlock('cue', T, cue));
    else if (kind) addBlock(track.id, newBlock(kind, T));
  };

  // ruler ticks
  const major = pps >= 80 ? 1 : pps >= 30 ? 5 : pps >= 10 ? 10 : 30;
  const ticks: number[] = [];
  for (let t = 0; t <= tl.durationSec; t += major) ticks.push(t);
  const beat = 60 / Math.max(1, tl.bpm);

  const filteredCues = cues.filter((c) => c.name.toLowerCase().includes(cueFilter.toLowerCase()));
  const fps = show.timecode.fps;

  return (
    <div className="page noscroll">
      <div className="page-head" style={{ marginBottom: 8 }}>
        <h1>Timeline</h1>
        <div className="btn-group">
          <button className="btn" onClick={() => transport.play()} disabled={show.timecode.source === 'mtc' || show.timecode.source === 'ltc'}>▶ Play</button>
          <button className="btn" onClick={() => transport.pause()}>❚❚</button>
          <button className="btn" onClick={() => transport.stop()}>■</button>
        </div>
        <span className="tc-mid" style={{ fontSize: 20 }}><ClockText fps={fps} /></span>
        <span className={`badge ${st?.clock.running ? 'ok' : ''}`}>{show.timecode.source}</span>
        <div className="btn-group">
          <button className="btn sm" onClick={undo} disabled={!hist.current.undo.length} title="Undo (Ctrl+Z)">↶ Undo</button>
          <button className="btn sm" onClick={redo} disabled={!hist.current.redo.length} title="Redo (Ctrl+Y)">↷ Redo</button>
        </div>
        <div className="btn-group">
          <button className="btn sm" onClick={() => { if (copySel()) deleteSel(); }} disabled={sel?.kind !== 'block'}>Cut</button>
          <button className="btn sm" onClick={() => copySel()} disabled={sel?.kind !== 'block'}>Copy</button>
          <button className="btn sm" onClick={paste} disabled={!clipboard}>Paste</button>
          <button className="btn sm" onClick={deleteSel} disabled={!sel || sel.kind === 'track'}>Delete</button>
        </div>
        <Check label="Snap" checked={snap} onChange={setSnap} />
        <select value={String(tl.snapSec)} onChange={(e) => commit({ ...tl, snapSec: +e.target.value })}>
          {[0.04, 0.1, 0.25, 0.5, 1, beat / 4, beat / 2, beat, beat * 4].map((v, i) => <option key={i} value={String(v)}>{i >= 5 ? ['1/16 beat', '1/8 beat', '1 beat', '1 bar'][i - 5] : `${v}s`}</option>)}
        </select>
        <span className="muted small">Zoom</span>
        <input type="range" min={5} max={300} value={pps} onChange={(e) => setPps(+e.target.value)} style={{ width: 110 }} />
        <span className="muted small">BPM</span><NumberInput value={tl.bpm} min={20} max={300} step={1} width={56} onChange={(bpm) => commit({ ...tl, bpm })} />
        <span className="muted small">Length (s)</span><NumberInput value={tl.durationSec} min={1} max={36000} step={1} width={70} onChange={(durationSec) => commit({ ...tl, durationSec })} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: 10, flex: 1, minHeight: 0 }}>
        <div className="col" style={{ minHeight: 0 }}>
          <div ref={scroller} style={{ flex: 1, overflow: 'auto', position: 'relative', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--bg2)' }}>
            <div style={{ width: HEAD + width + 40, position: 'relative' }}>
              {/* ruler */}
              <div style={{ display: 'flex', position: 'sticky', top: 0, zIndex: 6 }}>
                <div className="tl-corner" style={{ width: HEAD, position: 'sticky', left: 0, background: 'var(--panel)', zIndex: 7, height: 40 }}>
                  <button className="btn sm" onClick={() => { const t = defaultTrack(`Laser ${laserTracks.length + 1}`); commit({ ...tl, tracks: [...tl.tracks, t] }); }}>+ Track</button>
                  <button className="btn sm" style={{ marginLeft: 4 }} onClick={() => { const m: Marker = { id: uid('m'), time: +clockNow().toFixed(3), label: `M${tl.markers.length + 1}`, color: '#ffc107', action: 'none' }; commit({ ...tl, markers: [...tl.markers, m] }); setSel({ kind: 'marker', id: m.id }); }}>+ Marker</button>
                </div>
                <div className="tl-ruler" style={{ width }} onMouseDown={scrub}>
                  {ticks.map((t) => <div key={t} style={{ position: 'absolute', left: t * pps, top: 0, bottom: 0, borderLeft: '1px solid #39425a', paddingLeft: 3, fontSize: 10.5, color: 'var(--muted)' }}>{formatTime(t)}</div>)}
                  {tl.markers.map((m) => (
                    <div key={m.id} className="tl-marker-flag" style={{ left: m.time * pps, background: m.color, outline: sel?.kind === 'marker' && sel.id === m.id ? '2px solid #fff' : undefined }}
                      onMouseDown={(e) => {
                        e.stopPropagation(); setSel({ kind: 'marker', id: m.id });
                        const before = deepClone(tl); const x0 = e.clientX; let latest = tl; let moved = false;
                        const mv = (ev: MouseEvent) => { moved = true; const time = Math.max(0, snapT(m.time + (ev.clientX - x0) / pps)); latest = { ...before, markers: before.markers.map((x) => (x.id === m.id ? { ...x, time } : x)) }; setTl(latest); };
                        const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); if (moved) commit(latest, before); };
                        window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
                      }}>{m.action !== 'none' ? '⚡' : ''}{m.label}</div>
                  ))}
                </div>
              </div>
              {/* tracks */}
              {tl.tracks.map((track, ti) => (
                <div key={track.id} style={{ display: 'flex' }}>
                  <div className="tl-head" style={{ width: HEAD, position: 'sticky', left: 0, zIndex: 3, borderRight: '1px solid var(--line)', outline: sel?.kind === 'track' && sel.id === track.id ? '1px solid var(--accent)' : undefined }} onMouseDown={() => setSel({ kind: 'track', id: track.id })}>
                    <div className="row nowrap"><span className="swatch" style={{ background: track.color }} /><input type="text" value={track.name} onChange={(e) => updateTrack(track.id, { name: e.target.value })} /></div>
                    <div className="row nowrap" style={{ gap: 3 }}>
                      {track.kind === 'laser' ? <>
                        <button className={`btn sm ${track.muted ? 'warn' : ''}`} onClick={() => updateTrack(track.id, { muted: !track.muted })} title="Mute">M</button>
                        <button className={`btn sm ${track.solo ? 'on' : ''}`} onClick={() => updateTrack(track.id, { solo: !track.solo })} title="Solo">S</button>
                        <button className={`btn sm ${track.locked ? 'on' : ''}`} onClick={() => updateTrack(track.id, { locked: !track.locked })} title="Lock">🔒</button>
                        <span className="small dim" style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{track.projectors.length ? track.projectors.map((id) => projectors.find((p) => p.id === id)?.name).join(',') : 'all proj.'}</span>
                      </> : <span className="small dim">{track.kind === 'audio' ? (show.audio?.name ?? 'no audio – select track to assign') : `${fps} fps`}</span>}
                    </div>
                  </div>
                  <div className={`tl-lane ${dragTrack === track.id ? 'dragover' : ''}`} style={{ width, background: track.muted ? 'repeating-linear-gradient(45deg,#11141b,#11141b 6px,#151922 6px,#151922 12px)' : undefined }}
                    onMouseDown={(e) => { if (e.target === e.currentTarget) setSel({ kind: 'track', id: track.id }); }}
                    onDoubleClick={(e) => { if (track.kind !== 'laser' || track.locked) return; const r = e.currentTarget.getBoundingClientRect(); addBlock(track.id, newBlock('cue', snapT((e.clientX - r.left) / pps), cues[0])); }}
                    onDragOver={(e) => { e.preventDefault(); setDragTrack(track.id); }} onDragLeave={() => setDragTrack(null)} onDrop={(e) => onLaneDrop(e, track)}>
                    {/* beat grid */}
                    {pps * beat > 12 && track.kind === 'laser' && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,.04) 0 1px, transparent 1px ${pps * beat}px)` }} />}
                    {track.kind === 'audio' && <Waveform width={width} pps={pps} offset={show.audio?.offsetSec ?? 0} />}
                    {track.kind === 'timecode' && ticks.map((t) => <div key={t} className="mono" style={{ position: 'absolute', left: t * pps + 3, top: 18, fontSize: 10.5, color: '#8fa0c0' }}>{formatSecondsTc(t, fps)}</div>)}
                    {track.blocks.map((b) => {
                      const c = b.cueId ? cueMap.get(b.cueId) : undefined;
                      return (
                        <div key={b.id} className={`tl-block ${selIds.includes(b.id) ? 'sel' : ''}`} style={{ left: b.start * pps, width: Math.max(4, b.duration * pps), background: `linear-gradient(180deg, ${b.color}cc, ${b.color}77)`, opacity: track.muted ? 0.4 : 1 }}
                          onMouseDown={(e) => startDrag(e, ti, b, 'move')} title={`${b.label}\n${formatTime(b.start)} → ${formatTime(b.start + b.duration)}`}>
                          <div className="fade" style={{ left: 0, width: b.fadeIn * pps, background: 'linear-gradient(90deg, rgba(0,0,0,.55), transparent)' }} />
                          <div className="fade" style={{ right: 0, width: b.fadeOut * pps, background: 'linear-gradient(270deg, rgba(0,0,0,.55), transparent)' }} />
                          <div style={{ position: 'relative', whiteSpace: 'nowrap', overflow: 'hidden' }}><b>{b.label}</b></div>
                          <div style={{ position: 'relative', fontSize: 10, opacity: 0.85 }}>{b.kind}{b.speed !== 1 ? ` · ${b.speed}×` : ''}{b.kind === 'cue' && !c ? ' · missing cue!' : ''}</div>
                          {!track.locked && <><div className="h l" onMouseDown={(e) => startDrag(e, ti, b, 'l')} /><div className="h r" onMouseDown={(e) => startDrag(e, ti, b, 'r')} /></>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {/* markers lines + playhead */}
              {tl.markers.map((m) => <div key={m.id} className="tl-marker" style={{ left: HEAD + m.time * pps, background: m.color }} />)}
              <div ref={playhead} className="tl-playhead" />
            </div>
          </div>
          <div className="muted small">Drag cues or block types from the right onto a track · double-click a lane to add a block · drag edges to resize · Shift-click multi-select · Delete / Ctrl+C / X / V / D / Z / Y · click the ruler to seek</div>
        </div>

        <div className="col" style={{ minHeight: 0, overflow: 'auto' }}>
          <LaserView height={170} label={<span className="badge info">Timeline preview · not output</span>} source={() => evalTimeline(tl, cueMap, clockNow())} />
          <OutputMonitor height={150} compact />
          <Inspector sel={sel} tl={tl} show={show} selBlock={selBlock} updateBlock={updateBlock} updateTrack={updateTrack} commit={commit} setSel={setSel} toast={toast} />
          <div className="panel" style={{ padding: 8 }}>
            <h3>Add to timeline</h3>
            <div className="row" style={{ marginBottom: 6 }}>
              {(['animation', 'text', 'effect', 'color'] as BlockKind[]).map((k) => (
                <span key={k} draggable onDragStart={(e) => e.dataTransfer.setData('text/blockkind', k)} className="badge" style={{ cursor: 'grab', padding: '3px 8px' }}
                  onClick={() => { const t = targetTrack(); if (t) addBlock(t.id, newBlock(k, snapT(clockNow()))); }}>{k === 'color' ? 'colour fx' : k}</span>
              ))}
            </div>
            <input type="search" placeholder="Filter cues" value={cueFilter} onChange={(e) => setCueFilter(e.target.value)} style={{ width: '100%', marginBottom: 4 }} />
            <div className="list" style={{ maxHeight: 220 }}>
              {filteredCues.map((c) => (
                <div key={c.id} className="list-item" draggable onDragStart={(e) => e.dataTransfer.setData('text/cue', c.id)} onDoubleClick={() => { const t = targetTrack(); if (t) addBlock(t.id, newBlock('cue', snapT(clockNow()), c)); }}>
                  <span className="swatch" style={{ background: c.color }} />{c.name}<span className="right muted small">{c.category}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ClockText(props: { fps: Show['timecode']['fps'] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => { if (ref.current) ref.current.textContent = formatSecondsTc(clockNow(), props.fps); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [props.fps]);
  return <span ref={ref} />;
}

function Waveform(props: { width: number; pps: number; offset: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wf = audio.waveform;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const W = Math.min(32000, Math.max(1, Math.round(props.width)));
    c.width = W; c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, W, 48);
    if (!wf) return;
    ctx.fillStyle = '#5fbf7a';
    const scale = W / props.width;
    const x0 = props.offset * props.pps * scale;
    const wpx = wf.duration * props.pps * scale;
    for (let x = 0; x < wpx && x0 + x < W; x++) {
      const i = Math.floor((x / wpx) * wf.peaks.length);
      const v = wf.peaks[i] * 22;
      ctx.fillRect(x0 + x, 24 - v, 1, v * 2);
    }
  }, [wf, props.width, props.pps, props.offset]);
  return <canvas ref={ref} style={{ position: 'absolute', left: 0, top: 4, width: props.width, height: 48, pointerEvents: 'none', opacity: 0.8 }} />;
}

function Inspector(props: {
  sel: Sel; tl: Timeline; show: Show; selBlock: { t: Track; b: TimelineBlock } | null;
  updateBlock: (id: string, p: Partial<TimelineBlock>) => void; updateTrack: (id: string, p: Partial<Track>) => void;
  commit: (t: Timeline) => void; setSel: (s: Sel) => void; toast: (m: string, k?: 'ok' | 'warn' | 'error' | 'info') => void;
}) {
  const { cues, projectors, saveShow } = useApp();
  const { sel, tl, selBlock, updateBlock, updateTrack, commit, show } = props;
  if (selBlock) {
    const { b } = selBlock;
    return (
      <div className="panel" style={{ padding: 10 }}>
        <h3>Block <span className="grow" /><span className="badge">{b.kind}</span></h3>
        <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Label"><input type="text" value={b.label} onChange={(e) => updateBlock(b.id, { label: e.target.value })} /></Field>
          <Field label="Colour"><input type="color" value={b.color} onChange={(e) => updateBlock(b.id, { color: e.target.value })} /></Field>
          <Field label="Start (s)"><NumberInput value={b.start} min={0} step={0.1} onChange={(start) => updateBlock(b.id, { start })} /></Field>
          <Field label="End (s)"><NumberInput value={+(b.start + b.duration).toFixed(3)} min={b.start + 0.05} step={0.1} onChange={(end) => updateBlock(b.id, { duration: Math.max(0.05, end - b.start) })} /></Field>
          <Field label="Duration (s)"><NumberInput value={b.duration} min={0.05} step={0.1} onChange={(duration) => updateBlock(b.id, { duration })} /></Field>
          <Field label="Speed (×)"><NumberInput value={b.speed} min={0} max={10} step={0.05} onChange={(speed) => updateBlock(b.id, { speed })} /></Field>
          <Field label="Fade in (s)"><NumberInput value={b.fadeIn} min={0} step={0.05} onChange={(fadeIn) => updateBlock(b.id, { fadeIn })} /></Field>
          <Field label="Fade out (s)"><NumberInput value={b.fadeOut} min={0} step={0.05} onChange={(fadeOut) => updateBlock(b.id, { fadeOut })} /></Field>
          <Field label="Transition"><Select value={b.transition} onChange={(transition) => updateBlock(b.id, { transition, fadeIn: transition === 'cut' ? 0 : b.fadeIn, fadeOut: transition === 'cut' ? 0 : b.fadeOut })} options={[{ value: 'cut', label: 'Cut' }, { value: 'crossfade', label: 'Crossfade' }, { value: 'fadeThroughBlack', label: 'Fade via black' }]} /></Field>
        </div>
        {b.kind === 'cue' && (
          <Field label="Cue">
            <select value={b.cueId ?? ''} onChange={(e) => { const c = cues.find((x) => x.id === e.target.value); updateBlock(b.id, { cueId: e.target.value, label: c?.name ?? b.label, color: c?.color ?? b.color }); }}>
              {cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        {(b.kind === 'animation' || b.kind === 'text') && b.content && <div style={{ marginTop: 8 }}><ContentEditor value={b.content} onChange={(content) => updateBlock(b.id, { content })} /></div>}
        <div style={{ marginTop: 8 }}>
          <div className="muted small" style={{ marginBottom: 4 }}>{b.kind === 'effect' || b.kind === 'color' ? 'Effects applied to all laser output of this track\'s projectors while active' : 'Additional block effects'}</div>
          <EffectStack value={b.effects ?? []} onChange={(effects) => updateBlock(b.id, { effects })} allowPresets />
        </div>
        <button className="btn sm" style={{ marginTop: 8 }} onClick={() => transport.seek(b.start)}>Seek to block</button>
      </div>
    );
  }
  if (sel?.kind === 'marker') {
    const m = tl.markers.find((x) => x.id === sel.id);
    if (!m) return null;
    const upd = (p: Partial<Marker>) => commit({ ...tl, markers: tl.markers.map((x) => (x.id === m.id ? { ...x, ...p } : x)) });
    return (
      <div className="panel" style={{ padding: 10 }}>
        <h3>Marker / trigger</h3>
        <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Label"><input type="text" value={m.label} onChange={(e) => upd({ label: e.target.value })} /></Field>
          <Field label="Colour"><input type="color" value={m.color} onChange={(e) => upd({ color: e.target.value })} /></Field>
          <Field label="Time (s)"><NumberInput value={m.time} min={0} step={0.1} onChange={(time) => upd({ time })} /></Field>
          <Field label="Action"><Select value={m.action} options={MARKER_ACTIONS} onChange={(action) => upd({ action })} /></Field>
        </div>
        {m.action === 'goCue' && <Field label="Cue"><select value={m.cueId ?? ''} onChange={(e) => upd({ cueId: e.target.value })}>{cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      </div>
    );
  }
  if (sel?.kind === 'track') {
    const t = tl.tracks.find((x) => x.id === sel.id);
    if (!t) return null;
    if (t.kind === 'audio') {
      return (
        <div className="panel" style={{ padding: 10 }}>
          <h3>Audio track</h3>
          <div className="col">
            <span>{show.audio ? <><b>{show.audio.name}</b> <span className="muted small">({show.audio.file})</span></> : <span className="dim">No audio assigned</span>}</span>
            <div className="row">
              <button className="btn sm primary" onClick={async () => {
                const r = await call<{ file: string; name: string } | null>('audio:import');
                if (r) { await saveShow({ ...show, audio: { file: r.file, name: r.name, offsetSec: show.audio?.offsetSec ?? 0 } }); props.toast(`Audio "${r.name}" assigned`, 'ok'); }
              }}>Import / assign audio…</button>
              {show.audio && <button className="btn sm danger" onClick={() => saveShow({ ...show, audio: null })}>Remove</button>}
            </div>
            {show.audio && <Field label="Audio starts at show time (s)"><NumberInput value={show.audio.offsetSec} step={0.01} onChange={(offsetSec) => saveShow({ ...show, audio: { ...show.audio!, offsetSec } })} /></Field>}
            {audio.info && <span className="muted small">{audio.duration.toFixed(2)} s · {audio.info.sampleRate} Hz · {audio.info.channels} ch</span>}
            {audio.error && <span className="danger-text small">{audio.error}</span>}
            <Field label="Volume"><input type="range" min={0} max={1} step={0.01} defaultValue={audio.volume} onChange={(e) => audio.setVolume(+e.target.value)} /></Field>
            {show.audio && audio.duration > 0 && <button className="btn sm" onClick={() => commit({ ...tl, durationSec: Math.ceil(audio.duration + show.audio!.offsetSec) })}>Set timeline length to audio</button>}
            <p className="muted small">Set the timecode source to “Audio track” (Timecode page) to make the audio the master clock; otherwise the audio follows the show clock.</p>
          </div>
        </div>
      );
    }
    if (t.kind !== 'laser') return <div className="panel"><h3>{t.name}</h3><span className="muted small">Timecode reference track ({show.timecode.fps} fps, offset {show.timecode.offsetSec}s).</span></div>;
    return (
      <div className="panel" style={{ padding: 10 }}>
        <h3>Track</h3>
        <div className="col">
          <Field label="Name"><input type="text" value={t.name} onChange={(e) => updateTrack(t.id, { name: e.target.value })} /></Field>
          <Field label="Colour"><input type="color" value={t.color} onChange={(e) => updateTrack(t.id, { color: e.target.value })} /></Field>
          <Field label="Projectors (none = all)">
            <div className="col">{projectors.map((p) => <Check key={p.id} label={p.name} checked={t.projectors.includes(p.id)} onChange={(v) => updateTrack(t.id, { projectors: v ? [...t.projectors, p.id] : t.projectors.filter((x) => x !== p.id) })} />)}</div>
          </Field>
          <div className="row">
            <button className="btn sm" onClick={() => { const i = tl.tracks.indexOf(t); if (i > 0) { const tr = tl.tracks.slice(); [tr[i - 1], tr[i]] = [tr[i], tr[i - 1]]; commit({ ...tl, tracks: tr }); } }}>Move up</button>
            <button className="btn sm" onClick={() => { const i = tl.tracks.indexOf(t); if (i < tl.tracks.length - 1) { const tr = tl.tracks.slice(); [tr[i + 1], tr[i]] = [tr[i], tr[i + 1]]; commit({ ...tl, tracks: tr }); } }}>Move down</button>
            <button className="btn sm danger" onClick={async () => { if (await confirmDialog(`Delete track "${t.name}"?`, `${t.blocks.length} blocks will be removed.`, { danger: true })) { commit({ ...tl, tracks: tl.tracks.filter((x) => x.id !== t.id) }); props.setSel(null); } }}>Delete track</button>
          </div>
        </div>
      </div>
    );
  }
  return <div className="panel muted small">Select a block, track or marker to edit it.</div>;
}
