// DMX personality of the RazNet laser "fixture" (received over Art-Net) and the
// pure transforms it applies to laser output.
//
// Design rule for modifier channels: value 0 = "no change", so a console that sends
// zeros on unused channels does not distort the show. Dimmer is the exception (0 = dark),
// as on any lighting fixture.

import type { ArtnetMode, EffectInstance, LaserPoint } from './types';
import { applyEffects } from './effects';

export interface DmxChannelDef { ch: number; name: string; ranges: string }

export const DMX_COLOUR_CHANNELS: DmxChannelDef[] = [
  { ch: 1, name: 'Dimmer', ranges: '0 = dark … 255 = full' },
  { ch: 2, name: 'Red', ranges: '0–255' },
  { ch: 3, name: 'Green', ranges: '0–255' },
  { ch: 4, name: 'Blue', ranges: '0–255' },
  { ch: 5, name: 'Colour mix', ranges: '0 = cue colours … 255 = console colour (brightness kept per point)' },
];

export const DMX_FULL_CHANNELS: DmxChannelDef[] = [
  ...DMX_COLOUR_CHANNELS,
  { ch: 6, name: 'Bank', ranges: '0–1 = bank 1, n = bank n' },
  { ch: 7, name: 'Cue slot', ranges: '0 = release DMX cue (fade out), n = fire slot n of the bank (on change)' },
  { ch: 8, name: 'Strobe', ranges: '0–9 off, 10–255 = 1–20 Hz' },
  { ch: 9, name: 'Size', ranges: '0 = 100 %, 1–255 = 1–200 %' },
  { ch: 10, name: 'X position', ranges: '0 = centre, 1–255 = left … right (128 = centre)' },
  { ch: 11, name: 'Y position', ranges: '0 = centre, 1–255 = down … up (128 = centre)' },
  { ch: 12, name: 'Rotation angle', ranges: '0–255 = 0–360°' },
  { ch: 13, name: 'Rotation speed', ranges: '0–9 stop, 10–132 CW slow→fast, 133–255 CCW slow→fast (max 2 rev/s)' },
  { ch: 14, name: 'Playback speed', ranges: '0 = 100 %, 1–255 = 1.5–400 % (global fixture only)' },
  { ch: 15, name: 'Effect preset', ranges: '0 = none, n = effect preset n (alphabetical, Effects page)' },
  { ch: 16, name: 'Control', ranges: '0–49 none · 50–69 pause (held) · 70–89 blackout (held) · 90–109 stop all · 110–129 GO next · 130–149 previous · 250–255 E-STOP (if allowed). Never arms output.' },
];

export function footprint(mode: ArtnetMode): number {
  return mode === 'full' ? DMX_FULL_CHANNELS.length : DMX_COLOUR_CHANNELS.length;
}

export interface DmxFixtureValues {
  dimmer: number; r: number; g: number; b: number; mix: number;
  bank: number; slot: number; strobe: number; size: number; x: number; y: number;
  rotation: number; rotSpeed: number; speed: number; fx: number; control: number;
}

/** Reads one fixture from a 512-byte universe. `address` is 1-based. Missing channels read 0. */
export function decodeFixture(data: ArrayLike<number>, address: number, mode: ArtnetMode): DmxFixtureValues {
  const v = (ch: number) => (mode === 'colour' && ch > 5 ? 0 : data[address - 1 + ch - 1] ?? 0);
  return {
    dimmer: v(1), r: v(2), g: v(3), b: v(4), mix: v(5),
    bank: v(6), slot: v(7), strobe: v(8), size: v(9), x: v(10), y: v(11),
    rotation: v(12), rotSpeed: v(13), speed: v(14), fx: v(15), control: v(16),
  };
}

export function rawChannels(data: ArrayLike<number>, address: number, mode: ArtnetMode): number[] {
  return Array.from({ length: footprint(mode) }, (_, i) => data[address - 1 + i] ?? 0);
}

// ------------------------------------------------------------- value mapping

export const dmxSize = (v: number) => (v === 0 ? 1 : (v / 255) * 2);
export const dmxPos = (v: number) => (v === 0 ? 0 : Math.max(-1, Math.min(1, (v - 128) / 127)));
export const dmxAngleDeg = (v: number) => (v / 256) * 360;
/** revolutions per second, positive = clockwise */
export function dmxRotSpeed(v: number): number {
  if (v < 10) return 0;
  if (v <= 132) return ((v - 9) / 123) * 2;
  return -((v - 132) / 123) * 2;
}
export const dmxStrobeHz = (v: number) => (v < 10 ? 0 : 1 + ((v - 10) / 245) * 19);
export const dmxPlaybackSpeed = (v: number) => (v === 0 ? 1 : (v / 255) * 4);

export type DmxControlAction = 'none' | 'pause' | 'blackout' | 'stopAll' | 'next' | 'prev' | 'estop';
export function dmxControl(v: number): DmxControlAction {
  if (v >= 250) return 'estop';
  if (v >= 130 && v < 150) return 'prev';
  if (v >= 110 && v < 130) return 'next';
  if (v >= 90 && v < 110) return 'stopAll';
  if (v >= 70 && v < 90) return 'blackout';
  if (v >= 50 && v < 70) return 'pause';
  return 'none';
}

export interface DmxRuntime {
  /** accumulated rotation from the speed channel, in revolutions */
  rotAccum: number;
}

/**
 * Applies a fixture to composed laser points (before projector geometry / safety).
 * `t` is engine time in seconds, `fxPreset` the effect chain selected by ch15.
 */
export function applyDmx(points: LaserPoint[], f: DmxFixtureValues, mode: ArtnetMode, t: number, rt: DmxRuntime, fxPreset: EffectInstance[] | null): LaserPoint[] {
  if (!points.length) return points;
  let pts = points;
  if (mode === 'full') {
    if (fxPreset?.length) pts = applyEffects(pts, fxPreset, t);
    const s = dmxSize(f.size);
    const ang = ((dmxAngleDeg(f.rotation) / 360 + rt.rotAccum) * Math.PI * 2);
    const c = Math.cos(ang), sn = Math.sin(ang);
    const dx = dmxPos(f.x), dy = dmxPos(f.y);
    if (s !== 1 || ang !== 0 || dx !== 0 || dy !== 0) {
      pts = pts.map((p) => {
        const x = p.x * s, y = p.y * s;
        return { ...p, x: x * c - y * sn + dx, y: x * sn + y * c + dy };
      });
    }
    const hz = dmxStrobeHz(f.strobe);
    if (hz > 0 && (t * hz) % 1 >= 0.5) return pts.map((p) => ({ ...p, r: 0, g: 0, b: 0, blank: true }));
  }
  const dim = f.dimmer / 255;
  const mix = f.mix / 255;
  const cr = f.r / 255, cg = f.g / 255, cb = f.b / 255;
  return pts.map((p) => {
    if (p.blank) return p;
    let { r, g, b } = p;
    if (mix > 0) {
      const v = Math.max(r, g, b);
      r += (cr * v - r) * mix; g += (cg * v - g) * mix; b += (cb * v - b) * mix;
    }
    return { ...p, r: r * dim, g: g * dim, b: b * dim };
  });
}
