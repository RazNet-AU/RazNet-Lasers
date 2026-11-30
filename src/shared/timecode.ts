// SMPTE timecode arithmetic, including 29.97 drop-frame.

import type { TimecodeFps } from './types';

export interface Tc {
  h: number;
  m: number;
  s: number;
  f: number;
}

export const TC_RATES: TimecodeFps[] = [24, 25, 29.97, 30];

export function nominalFps(fps: TimecodeFps): number {
  return fps === 29.97 ? 30 : fps;
}

export function isDropFrame(fps: TimecodeFps): boolean {
  return fps === 29.97;
}

/** Frame count → timecode (drop-frame aware). */
export function framesToTc(frames: number, fps: TimecodeFps): Tc {
  let fr = Math.max(0, Math.floor(frames));
  const nom = nominalFps(fps);
  if (isDropFrame(fps)) {
    const perMin = 30 * 60 - 2; // 1798
    const per10 = perMin * 10 + 2; // 17982
    const d = Math.floor(fr / per10);
    const mrem = fr % per10;
    const extra = mrem > 2 ? 2 * Math.floor((mrem - 2) / perMin) : 0;
    fr = fr + 18 * d + extra;
  }
  const f = fr % nom;
  const totalS = Math.floor(fr / nom);
  return { h: Math.floor(totalS / 3600) % 24, m: Math.floor(totalS / 60) % 60, s: totalS % 60, f };
}

/** Timecode → frame count (drop-frame aware). */
export function tcToFrames(tc: Tc, fps: TimecodeFps): number {
  const nom = nominalFps(fps);
  let frames = ((tc.h * 60 + tc.m) * 60 + tc.s) * nom + tc.f;
  if (isDropFrame(fps)) {
    const totalMin = tc.h * 60 + tc.m;
    frames -= 2 * (totalMin - Math.floor(totalMin / 10));
  }
  return frames;
}

export function secondsToTc(sec: number, fps: TimecodeFps): Tc {
  return framesToTc(Math.floor(Math.max(0, sec) * fps + 1e-6), fps);
}

export function tcToSeconds(tc: Tc, fps: TimecodeFps): number {
  return tcToFrames(tc, fps) / fps;
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function formatTc(tc: Tc, fps: TimecodeFps = 30): string {
  return `${p2(tc.h)}:${p2(tc.m)}:${p2(tc.s)}${isDropFrame(fps) ? ';' : ':'}${p2(tc.f)}`;
}

export function formatSecondsTc(sec: number, fps: TimecodeFps): string {
  return formatTc(secondsToTc(sec, fps), fps);
}

export function parseTc(s: string, fps: TimecodeFps): number | null {
  const m = s.trim().match(/^(\d{1,2})[:;.](\d{1,2})[:;.](\d{1,2})(?:[:;.](\d{1,2}))?$/);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  const tc = { h: +m[1], m: +m[2], s: +m[3], f: m[4] ? +m[4] : 0 };
  if (tc.m > 59 || tc.s > 59 || tc.f >= nominalFps(fps)) return null;
  return tcToSeconds(tc, fps);
}

export function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(2).padStart(5, '0')}`;
}

/** MTC rate code (bits 5-6 of the hours byte) */
export function mtcRateToFps(code: number): TimecodeFps {
  return ([24, 25, 29.97, 30] as TimecodeFps[])[code & 3];
}
