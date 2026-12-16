// Playback overlays: per-running-cue level, FX chain, FX amount (dry/wet) and colour,
// plus a master FX amount / colour for the global live FX. All values are 0..1 so
// a MIDI fader can drive any of them directly.

import type { EffectInstance, LaserPoint } from './types';
import { applyEffects } from './effects';
import { clamp, hsvToRgb } from './util';

export interface PlaybackOverlay {
  /** playback fader 0..1, multiplies the cue's intensity */
  level: number;
  /** effects layered on top of this playback (in addition to the cue's own effects) */
  fx: EffectInstance[];
  /** dry/wet amount for the overlay FX: 0 = no effect, 1 = full effect */
  fxAmount: number;
  /** colour fader: 0 = original colours, up to 0.9 = hue round the wheel, above 0.9 = white */
  colour: number;
  /** zoom fader: 0.5 = 100 % (centre), 0 = 0 %, 1 = 200 %; scales about the centre of the output */
  zoom: number;
  /** dimmer 0..1 that never starts or stops the playback (unlike level) */
  brightness: number;
}

export interface MasterOverlay {
  fxAmount: number;
  colour: number;
  zoom: number;
}

export type OverlayParam = 'level' | 'brightness' | 'zoom' | 'fxAmount' | 'colour';

export const OVERLAY_PARAM_LABELS: Record<OverlayParam, string> = { level: 'Level', brightness: 'Brightness', zoom: 'Zoom', fxAmount: 'FX amount', colour: 'Colour' };

export const defaultOverlay = (): PlaybackOverlay => ({ level: 1, fx: [], fxAmount: 1, colour: 0, zoom: 0.5, brightness: 1 });
export const defaultMasterOverlay = (): MasterOverlay => ({ fxAmount: 1, colour: 0, zoom: 0.5 });

/** RGB for a colour-fader value, or null for "original colours". */
export function colourFromFader(v: number): [number, number, number] | null {
  if (!(v > 0.004)) return null;
  if (v > 0.9) return [1, 1, 1];
  return hsvToRgb(v / 0.9, 1, 1);
}

/** CSS colour for a colour-fader value (UI swatches). */
export function colourFaderCss(v: number): string {
  const c = colourFromFader(v);
  return c ? `rgb(${c.map((x) => Math.round(x * 255)).join(',')})` : 'transparent';
}

/** Recolours lit points, keeping each point's brightness. */
export function applyColourFader(points: LaserPoint[], v: number): LaserPoint[] {
  const c = colourFromFader(v);
  if (!c) return points;
  return points.map((q) => {
    if (q.blank) return q;
    const k = Math.max(q.r, q.g, q.b);
    return { ...q, r: c[0] * k, g: c[1] * k, b: c[2] * k };
  });
}

/**
 * Applies an FX chain with a dry/wet amount. When the effects keep the point count
 * (rotation, scale, wave, colour …) positions and colours are blended point by point;
 * effects that add or remove points (mirror, duplicate …) switch over at half way.
 */
export function applyFxAmount(points: LaserPoint[], fx: EffectInstance[], amount: number, t: number): LaserPoint[] {
  const a = clamp(amount, 0, 1);
  if (!fx.length || !points.length || a <= 0.001) return points;
  const wet = applyEffects(points, fx, t);
  if (a >= 0.999 || wet === points) return wet;
  if (wet.length !== points.length) return a >= 0.5 ? wet : points;
  return wet.map((w, i) => {
    const d = points[i];
    if (w.blank && d.blank) return w;
    const blank = w.blank && d.blank;
    const wr = w.blank ? 0 : w.r, wg = w.blank ? 0 : w.g, wb = w.blank ? 0 : w.b;
    const dr = d.blank ? 0 : d.r, dg = d.blank ? 0 : d.g, db = d.blank ? 0 : d.b;
    return { ...d, x: d.x + (w.x - d.x) * a, y: d.y + (w.y - d.y) * a, r: dr + (wr - dr) * a, g: dg + (wg - dg) * a, b: db + (wb - db) * a, blank };
  });
}

/** zoom-fader value → scale factor (0.5 → 1×, 0 → 0×, 1 → 2×) */
export const zoomScale = (v: number) => clamp(v, 0, 1) * 2;

/** Scales about the centre of the output. Safety size limits and zones still apply afterwards. */
export function applyZoom(points: LaserPoint[], v: number): LaserPoint[] {
  const s = zoomScale(v);
  if (Math.abs(s - 1) < 0.002) return points;
  return points.map((q) => ({ ...q, x: q.x * s, y: q.y * s }));
}

/** Overlay FX, then zoom, then colour, for one playback (or the master with the live FX). */
export function applyOverlay(points: LaserPoint[], fx: EffectInstance[], fxAmount: number, colour: number, t: number, zoom = 0.5): LaserPoint[] {
  return applyColourFader(applyZoom(applyFxAmount(points, fx.filter((f) => f.enabled), fxAmount, t), zoom), colour);
}

/** 7-bit MIDI value → 0..1 fader value */
export const midiToFader = (v: number) => clamp(v / 127, 0, 1);
