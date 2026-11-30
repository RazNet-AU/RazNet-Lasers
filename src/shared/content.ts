// Renders cue / block content to points at a given content time.
// Shared by the engine (real output) and the UI (editor previews).

import type { AnimFrame, Animation, ContentRef, Cue, EffectInstance, LaserPoint } from './types';
import { frameDurationMs, frameToPoints } from './frames';
import { applyEffects } from './effects';
import { isBeamGenerator, renderGenerator } from './generators';

export interface AssetProvider {
  /** returns a loaded animation or null if not (yet) available */
  getAnimation(id: string): Animation | null;
}

export interface AnimTiming {
  /** total length in seconds */
  length: number;
  /** cumulative frame start times */
  starts: number[];
}

const timingCache = new WeakMap<Animation, AnimTiming>();
const pointCache = new WeakMap<AnimFrame, LaserPoint[]>();

export function animTiming(anim: Animation): AnimTiming {
  let t = timingCache.get(anim);
  if (t) return t;
  const starts: number[] = [];
  let acc = 0;
  for (const f of anim.frames) { starts.push(acc); acc += frameDurationMs(f, anim.fps) / 1000; }
  t = { length: acc, starts };
  timingCache.set(anim, t);
  return t;
}

export function frameIndexAt(anim: Animation, time: number, loop: boolean): { index: number; finished: boolean } {
  const n = anim.frames.length;
  const { length, starts } = animTiming(anim);
  // a single-frame graphic is static: it never "finishes" (cue duration controls it)
  if (n <= 1) return { index: 0, finished: false };
  let tt = time;
  let finished = false;
  if (loop) tt = ((time % length) + length) % length;
  else if (time >= length) { tt = length - 1e-6; finished = true; }
  // binary search
  let lo = 0, hi = n - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= tt) lo = mid; else hi = mid - 1; }
  return { index: lo, finished };
}

export function framePoints(frame: AnimFrame): LaserPoint[] {
  let p = pointCache.get(frame);
  if (!p) { p = frameToPoints(frame); pointCache.set(frame, p); }
  return p;
}

export interface RenderedContent {
  points: LaserPoint[];
  finished: boolean;
  beam: boolean;
}

export function renderContent(content: ContentRef, t: number, loop: boolean, assets: AssetProvider): RenderedContent {
  if (content.kind === 'generator') {
    return { points: renderGenerator(content.generator, t, content.params), finished: false, beam: isBeamGenerator(content.generator) };
  }
  if (content.kind === 'animation') {
    const anim = assets.getAnimation(content.assetId);
    if (!anim || !anim.frames.length) return { points: [], finished: false, beam: false };
    const { index, finished } = frameIndexAt(anim, t, loop);
    return { points: framePoints(anim.frames[index]), finished, beam: false };
  }
  return { points: [], finished: false, beam: false };
}

export function renderCue(cue: Cue, t: number, assets: AssetProvider, extraEffects?: EffectInstance[]): RenderedContent {
  const c = renderContent(cue.content, t, cue.loop, assets);
  let pts = applyEffects(c.points, cue.effects, t);
  if (extraEffects?.length) pts = applyEffects(pts, extraEffects, t);
  if (cue.intensity < 0.999) pts = pts.map((q) => ({ ...q, r: q.r * cue.intensity, g: q.g * cue.intensity, b: q.b * cue.intensity }));
  return { points: pts, finished: c.finished, beam: c.beam };
}

export function contentLength(content: ContentRef, assets: AssetProvider): number {
  if (content.kind === 'animation') {
    const a = assets.getAnimation(content.assetId);
    return a ? animTiming(a).length : 0;
  }
  return 0;
}
