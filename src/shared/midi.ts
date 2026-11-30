// Pure MIDI parsing: MIDI Timecode (quarter frame + full frame SysEx) and note/CC events.

import type { MidiBinding, TimecodeFps } from './types';
import { mtcRateToFps, tcToSeconds, type Tc } from './timecode';

export interface MtcResult {
  tc: Tc;
  fps: TimecodeFps;
  /** show-clock seconds corresponding to "now" */
  seconds: number;
  /** quarter-frame stream (running) vs. full-frame locate message (stopped / jump) */
  running: boolean;
}

export class MtcDecoder {
  private qf = new Array(8).fill(0);
  private mask = 0;

  /** Returns a result when a complete timecode was decoded, `true` for an MTC message that is still partial, `false` for non-MTC data. */
  feed(data: ArrayLike<number>): MtcResult | boolean {
    if (data[0] === 0xf1 && data.length >= 2) {
      const piece = (data[1] >> 4) & 7;
      this.qf[piece] = data[1] & 0x0f;
      this.mask |= 1 << piece;
      if (piece === 7 && this.mask === 0xff) {
        this.mask = 0;
        const q = this.qf;
        const hb = q[6] | (q[7] << 4);
        const fps = mtcRateToFps((hb >> 5) & 3);
        const tc = { h: hb & 0x1f, m: q[4] | (q[5] << 4), s: q[2] | (q[3] << 4), f: q[0] | (q[1] << 4) };
        // a quarter-frame sequence spans two frames; the encoded time refers to its start
        return { tc, fps, seconds: tcToSeconds(tc, fps) + 2 / fps, running: true };
      }
      return true;
    }
    // full frame: F0 7F <dev> 01 01 hh mm ss ff F7
    if (data[0] === 0xf0 && data.length >= 10 && data[1] === 0x7f && data[3] === 0x01 && data[4] === 0x01) {
      const fps = mtcRateToFps((data[5] >> 5) & 3);
      const tc = { h: data[5] & 0x1f, m: data[6], s: data[7], f: data[8] };
      return { tc, fps, seconds: tcToSeconds(tc, fps), running: false };
    }
    return false;
  }
}

export interface MidiEvent {
  type: 'note' | 'cc';
  channel: number;
  number: number;
  value: number;
  /** note on (velocity > 0) or CC ≥ 64 */
  on: boolean;
}

export function parseMidi(data: ArrayLike<number>): MidiEvent | null {
  const status = data[0] & 0xf0, channel = data[0] & 0x0f;
  if (status !== 0x90 && status !== 0x80 && status !== 0xb0) return null;
  const value = data[2] ?? 0;
  return {
    type: status === 0xb0 ? 'cc' : 'note',
    channel,
    number: data[1],
    value,
    on: status === 0x90 ? value > 0 : status === 0xb0 ? value >= 64 : false,
  };
}

export function bindingMatches(b: MidiBinding | null | undefined, e: MidiEvent): boolean {
  return !!b && b.type === e.type && b.number === e.number && (b.channel < 0 || b.channel === e.channel);
}

export function describeMidi(e: MidiEvent): string {
  return `${e.type === 'cc' ? 'CC' : 'Note'} ${e.number} ch${e.channel + 1} = ${e.value}`;
}
