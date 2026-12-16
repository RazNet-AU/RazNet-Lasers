// Show runtime: live cue instances (with transitions, stacking, durations), timeline
// evaluation with fades and FX blocks, marker/timecode triggers, and per-projector composition.

import type { Cue, EffectInstance, LaserPoint, Projector, Show, TimelineBlock } from '../shared/types';
import type { LiveInstanceStatus } from '../shared/protocol';
import { renderCue } from '../shared/content';
import { applyEffects, scaleIntensity } from '../shared/effects';
import { renderGenerator } from '../shared/generators';
import { defaultCue } from '../shared/defaults';
import { applyOverlay, defaultMasterOverlay, defaultOverlay, type MasterOverlay, type PlaybackOverlay } from '../shared/overlay';
import { clamp } from '../shared/util';
import type { EngineAssets } from './assets';
import { log } from './log';

interface Instance {
  uid: string;
  cue: Cue;
  /** live-clock second when the instance became audible */
  start: number;
  fadeIn: number;
  outStart: number | null;
  outDur: number;
  source: string;
}

export interface ComposeResult {
  points: LaserPoint[];
  beamBlocked: boolean;
  hasContent: boolean;
}

let uidN = 0;

export class Scene {
  show: Show | null = null;
  cues = new Map<string, Cue>();
  live: Instance[] = [];
  liveTime = 0;
  paused = false;
  masterSpeed = 1;
  liveFx: EffectInstance[] = [];
  /** per-cue playback overlays (level fader, overlay FX, FX amount, colour); kept across re-triggers */
  overlays = new Map<string, PlaybackOverlay>();
  masterOverlay: MasterOverlay = defaultMasterOverlay();
  /** generator used for the test-pattern output */
  testPatternName = 'testpattern';
  sequence: string[] = [];
  currentCueId: string | null = null;
  onEvent: ((name: 'cueStarted' | 'cueEnded' | 'timelineEnded' | 'marker', data: Record<string, unknown>) => void) | null = null;
  onMarkerAction: ((action: string, cueId?: string) => void) | null = null;
  private lastTimelineT = -1;

  constructor(private assets: EngineAssets) {}

  loadShow(show: Show, cues: Cue[]) {
    this.show = show;
    this.cues = new Map(cues.map((c) => [c.id, c]));
    this.sequence = show.cueSequence?.length ? show.cueSequence.slice() : (show.banks[0]?.slots.filter(Boolean) as string[]) ?? [];
    this.lastTimelineT = -1;
    const assetIds = new Set<string>();
    for (const c of cues) if (c.content.kind === 'animation') assetIds.add(c.content.assetId);
    for (const tr of show.timeline.tracks) for (const b of tr.blocks) if (b.content?.kind === 'animation') assetIds.add(b.content.assetId);
    void this.assets.preload([...assetIds]);
    // refresh running instances with the new cue definitions
    for (const inst of this.live) { const c = this.cues.get(inst.cue.id); if (c) inst.cue = c; }
    log('info', 'scene', `Show loaded: "${show.name}" (${cues.length} cues, ${show.timeline.tracks.length} tracks)`);
  }

  updateCues(cues: Cue[]) {
    for (const c of cues) {
      this.cues.set(c.id, c);
      if (c.content.kind === 'animation') void this.assets.preload([c.content.assetId]);
      for (const inst of this.live) if (inst.cue.id === c.id) inst.cue = c;
    }
  }

  removeCue(id: string) {
    this.cues.delete(id);
    this.stopCue(id, 0);
  }

  /** advance live clock */
  advance(dtSec: number) {
    if (!this.paused) this.liveTime += dtSec * this.masterSpeed;
    const t = this.liveTime;
    for (const inst of this.live) {
      if (inst.outStart !== null) continue;
      const el = t - inst.start;
      if (inst.cue.durationSec > 0 && el >= inst.cue.durationSec) this.beginOut(inst, inst.cue.fadeOutMs / 1000);
    }
    const before = this.live.length;
    const ended = this.live.filter((i) => i.outStart !== null && t >= i.outStart + i.outDur);
    if (ended.length) {
      this.live = this.live.filter((i) => !ended.includes(i));
      for (const e of ended) this.onEvent?.('cueEnded', { cueId: e.cue.id, uid: e.uid });
    }
    if (before && !this.live.length && this.currentCueId && !this.live.some((i) => i.cue.id === this.currentCueId)) {
      /* keep currentCueId for next/prev navigation */
    }
  }

  private beginOut(inst: Instance, dur: number) {
    if (inst.outStart !== null) return;
    inst.outStart = Math.max(this.liveTime, inst.start);
    inst.outDur = Math.max(0.0001, dur);
  }

  private targets(cue: Cue, projectors: Projector[]): string[] {
    let list = cue.projectors.length ? cue.projectors : projectors.map((p) => p.id);
    if (cue.dacKey) list = list.filter((id) => projectors.find((p) => p.id === id)?.dacKey === cue.dacKey);
    return list;
  }

  go(cueId: string, projectors: Projector[], source = 'ui'): boolean {
    const cue = this.cues.get(cueId);
    if (!cue) { log('warn', 'scene', `GO: unknown cue ${cueId}`); return false; }
    if (this.paused) this.paused = false;
    const active = this.live.filter((i) => i.cue.id === cueId && i.outStart === null);
    if (cue.triggerMode === 'toggle' && active.length) { this.stopCue(cueId); return true; }
    if (cue.triggerMode === 'flash' && active.length) return true; // already held
    const t = this.liveTime;
    const tr = Math.max(0, cue.transitionMs) / 1000;
    let delay = 0;
    let fadeIn = cue.fadeInMs / 1000;
    if (!cue.stack) {
      const mine = new Set(this.targets(cue, projectors));
      for (const inst of this.live) {
        if (inst.outStart !== null || inst.cue.stack) continue;
        const theirs = this.targets(inst.cue, projectors);
        if (!theirs.some((id) => mine.has(id))) continue;
        if (cue.transition === 'cut') this.beginOut(inst, 0.0001);
        else if (cue.transition === 'fadeThroughBlack') this.beginOut(inst, tr / 2);
        else this.beginOut(inst, tr);
      }
      if (cue.transition === 'cut') fadeIn = 0;
      else if (cue.transition === 'fadeThroughBlack') { delay = tr / 2; fadeIn = Math.max(fadeIn, tr / 2); }
      else fadeIn = Math.max(fadeIn, tr);
    }
    // re-trigger of the same cue restarts it
    for (const inst of active) this.beginOut(inst, cue.transition === 'cut' ? 0.0001 : Math.max(0.05, tr));
    const ov = this.overlays.get(cueId);
    if (ov && ov.level <= 0 && source !== 'fader') ov.level = 1;
    const inst: Instance = { uid: `i${++uidN}`, cue, start: t + delay, fadeIn, outStart: null, outDur: 0, source };
    this.live.push(inst);
    this.currentCueId = cueId;
    this.onEvent?.('cueStarted', { cueId, uid: inst.uid, source });
    return true;
  }

  /**
   * Updates a playback overlay. Like a console playback fader, raising the level of a cue
   * that isn't running starts it, and pulling it to zero stops it.
   */
  setOverlay(cueId: string, patch: Partial<PlaybackOverlay>, projectors: Projector[]) {
    if (!this.cues.has(cueId)) return;
    const ov = { ...defaultOverlay(), ...this.overlays.get(cueId) };
    const running = this.live.some((i) => i.cue.id === cueId && i.outStart === null);
    if (patch.level !== undefined) {
      const lv = clamp(patch.level, 0, 1);
      if (lv > 0 && !running) { ov.level = lv; this.overlays.set(cueId, ov); this.go(cueId, projectors, 'fader'); }
      else if (lv <= 0 && running && ov.level > 0) this.stopCue(cueId, 0);
      ov.level = lv;
    }
    if (patch.fxAmount !== undefined) ov.fxAmount = clamp(patch.fxAmount, 0, 1);
    if (patch.colour !== undefined) ov.colour = clamp(patch.colour, 0, 1);
    if (patch.zoom !== undefined) ov.zoom = clamp(patch.zoom, 0, 1);
    if (patch.brightness !== undefined) ov.brightness = clamp(patch.brightness, 0, 1);
    if (patch.fx !== undefined) ov.fx = patch.fx;
    this.overlays.set(cueId, ov);
  }

  clearOverlay(cueId: string) {
    this.overlays.delete(cueId);
  }

  /** the operator's live FX and the master FX amount / colour, on top of everything */
  applyLive(points: LaserPoint[]): LaserPoint[] {
    if (!points.length) return points;
    const m = this.masterOverlay;
    if (!this.liveFx.length && !(m.colour > 0) && Math.abs(m.zoom - 0.5) < 0.001) return points;
    return applyOverlay(points, this.liveFx, m.fxAmount, m.colour, this.liveTime, m.zoom);
  }

  private overlayLevel(cueId: string) {
    const ov = this.overlays.get(cueId);
    return ov ? ov.level * ov.brightness : 1;
  }

  release(cueId: string) {
    const cue = this.cues.get(cueId);
    if (cue?.triggerMode === 'flash') this.stopCue(cueId);
  }

  stopCue(cueId: string, fadeMs?: number) {
    for (const inst of this.live) if (inst.cue.id === cueId) this.beginOut(inst, (fadeMs ?? inst.cue.fadeOutMs) / 1000);
  }

  stopAll(fadeMs: number) {
    this.paused = false;
    for (const inst of this.live) this.beginOut(inst, fadeMs / 1000);
  }

  killAll() {
    this.live = [];
  }

  step(dir: 1 | -1, projectors: Projector[], source = 'ui'): string | null {
    if (!this.sequence.length) return null;
    let idx = this.currentCueId ? this.sequence.indexOf(this.currentCueId) : -1;
    idx = idx < 0 ? (dir > 0 ? 0 : this.sequence.length - 1) : (idx + dir + this.sequence.length) % this.sequence.length;
    const id = this.sequence[idx];
    this.go(id, projectors, source);
    return id;
  }

  /** scan-rate override from the most recently started audible cue on this projector (0 = none) */
  scanRateFor(projId: string, projectors: Projector[]): number {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const inst = this.live[i];
      if (inst.cue.scanRate > 0 && inst.outStart === null && this.targets(inst.cue, projectors).includes(projId)) return inst.cue.scanRate;
    }
    return 0;
  }

  private level(inst: Instance): number {
    const t = this.liveTime;
    if (t < inst.start) return 0;
    let k = inst.fadeIn > 0 ? Math.min(1, (t - inst.start) / inst.fadeIn) : 1;
    if (inst.outStart !== null) k *= Math.max(0, 1 - (t - inst.outStart) / inst.outDur);
    return k;
  }

  /** cues currently audible with their intensity (live instances and timeline cue blocks) */
  activeCueLevels(timeline: { enabled: boolean; T: number }): { cue: Cue; level: number }[] {
    const out = this.live.map((i) => ({ cue: i.cue, level: this.level(i) * this.overlayLevel(i.cue.id) })).filter((x) => x.level > 0.001);
    if (timeline.enabled && this.show) {
      for (const { block, level } of this.activeBlocks(timeline.T)) {
        const c = block.cueId ? this.cues.get(block.cueId) : undefined;
        if (c && level > 0.001) out.push({ cue: c, level });
      }
    }
    return out;
  }

  liveStatus(): LiveInstanceStatus[] {
    return this.live.map((i) => ({
      uid: i.uid,
      cueId: i.cue.id,
      name: i.cue.name,
      intensity: this.level(i) * this.overlayLevel(i.cue.id),
      elapsed: Math.max(0, this.liveTime - i.start),
      state: i.outStart !== null ? 'out' : this.liveTime - i.start < i.fadeIn ? 'in' : 'on',
      source: 'live',
    }));
  }

  // ------------------------------------------------------------- timeline

  private timelineAudible() {
    const tracks = this.show?.timeline.tracks.filter((t) => t.kind === 'laser') ?? [];
    const solo = tracks.some((t) => t.solo);
    return tracks.filter((t) => !t.muted && (!solo || t.solo));
  }

  /** fire markers crossed between the previous and current timeline time */
  timelineTick(T: number, running: boolean) {
    const tl = this.show?.timeline;
    if (!tl) return;
    if (running && this.lastTimelineT >= 0 && T > this.lastTimelineT && T - this.lastTimelineT < 1) {
      for (const m of tl.markers) {
        if (m.time > this.lastTimelineT && m.time <= T) {
          this.onEvent?.('marker', { id: m.id, label: m.label, time: m.time, action: m.action });
          if (m.action !== 'none') this.onMarkerAction?.(m.action, m.cueId);
        }
      }
    }
    if (running && tl.durationSec > 0 && T >= tl.durationSec && this.lastTimelineT < tl.durationSec) this.onEvent?.('timelineEnded', { time: T });
    this.lastTimelineT = T;
  }

  resetTimelineCursor() {
    this.lastTimelineT = -1;
  }

  activeBlocks(T: number): { block: TimelineBlock; trackProjectors: string[]; level: number }[] {
    const out: { block: TimelineBlock; trackProjectors: string[]; level: number }[] = [];
    for (const tr of this.timelineAudible()) {
      for (const b of tr.blocks) {
        if (T < b.start || T >= b.start + b.duration) continue;
        let k = 1;
        if (b.fadeIn > 0) k = Math.min(k, (T - b.start) / b.fadeIn);
        if (b.fadeOut > 0) k = Math.min(k, (b.start + b.duration - T) / b.fadeOut);
        out.push({ block: b, trackProjectors: tr.projectors, level: Math.max(0, Math.min(1, k)) });
      }
    }
    return out;
  }

  timelineStatus(T: number): LiveInstanceStatus[] {
    return this.activeBlocks(T).map(({ block, level }) => ({
      uid: block.id, cueId: block.cueId ?? '', name: block.label, intensity: level, elapsed: T - block.start, state: 'on', source: 'timeline',
    }));
  }

  // ------------------------------------------------------------- composition

  compose(proj: Projector, projectors: Projector[], timeline: { enabled: boolean; T: number }, testPattern: boolean, applyLiveFx = true): ComposeResult {
    if (testPattern) {
      return { points: renderGenerator(this.testPatternName, 0, { size: 0.8 }), beamBlocked: false, hasContent: true };
    }
    const parts: LaserPoint[][] = [];
    let beamBlocked = false;
    const add = (pts: LaserPoint[], beam: boolean) => {
      if (!pts.length) return;
      if (beam && !proj.safety.allowBeams) { beamBlocked = true; return; }
      parts.push(pts);
    };

    for (const inst of this.live) {
      if (!this.targets(inst.cue, projectors).includes(proj.id)) continue;
      const ov = this.overlays.get(inst.cue.id);
      const k = this.level(inst) * (ov ? ov.level * ov.brightness : 1);
      if (k <= 0.001) continue;
      const tau = Math.max(0, this.liveTime - inst.start) * inst.cue.speed;
      const r = renderCue(inst.cue, tau, this.assets);
      if (r.finished && inst.outStart === null) this.beginOut(inst, inst.cue.fadeOutMs / 1000);
      const pts = ov ? applyOverlay(r.points, ov.fx, ov.fxAmount, ov.colour, this.liveTime, ov.zoom) : r.points;
      add(scaleIntensity(pts, k), r.beam);
    }

    if (timeline.enabled && this.show) {
      const T = timeline.T;
      const fx: { effects: EffectInstance[]; level: number }[] = [];
      for (const { block, trackProjectors, level } of this.activeBlocks(T)) {
        if (level <= 0.001) continue;
        const tau = (T - block.start) * (block.speed || 1);
        if (block.kind === 'effect' || block.kind === 'color') {
          if (!trackProjectors.length || trackProjectors.includes(proj.id)) fx.push({ effects: block.effects ?? [], level });
          continue;
        }
        let cue: Cue | undefined;
        if (block.kind === 'cue' && block.cueId) cue = this.cues.get(block.cueId);
        if (!cue && block.content) cue = defaultCue({ id: block.id, name: block.label, content: block.content, effects: [], loop: true, projectors: [] });
        if (!cue) continue;
        const targets = cue.projectors.length ? cue.projectors : trackProjectors.length ? trackProjectors : projectors.map((p) => p.id);
        if (!targets.includes(proj.id)) continue;
        const r = renderCue(cue, tau, this.assets, block.effects);
        add(scaleIntensity(r.points, level), r.beam);
      }
      if (fx.length && parts.length) {
        let merged = join(parts);
        for (const f of fx) merged = applyEffects(merged, f.effects, T);
        parts.length = 0;
        parts.push(merged);
      }
    }

    let points = join(parts);
    if (applyLiveFx) points = this.applyLive(points);
    return { points, beamBlocked, hasContent: points.length > 0 };
  }
}

function join(parts: LaserPoint[][]): LaserPoint[] {
  if (parts.length === 1) return parts[0];
  const out: LaserPoint[] = [];
  for (const p of parts) {
    if (!p.length) continue;
    out.push({ ...p[0], r: 0, g: 0, b: 0, blank: true });
    for (const q of p) out.push(q);
  }
  return out;
}
