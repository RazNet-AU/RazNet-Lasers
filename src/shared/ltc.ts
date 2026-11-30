// SMPTE LTC (linear timecode) decoder – pure logic, fed with audio samples.

import type { Tc } from './timecode';

/**
 * Biphase-mark LTC decoder. Each bit cell has a transition at its start; a '1' has an
 * extra transition mid-cell. We measure intervals between zero crossings, classify them
 * as half or full cells against an adaptive estimate, and look for the 16-bit sync word
 * 0011 1111 1111 1101 at the end of every 80-bit frame.
 */
export class LtcDecoder {
  private sampleRate: number;
  private lastSign = 0;
  private sinceCross = 0;
  private cell = 0; // estimated full bit cell length in samples
  private halfPending = false;
  private bits: number[] = [];
  private framesSeen = 0;
  private lastFrameSample = 0;
  private sampleCount = 0;
  onFrame: ((tc: Tc, dropFrame: boolean, frameSamples: number) => void) | null = null;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.cell = sampleRate / 2400; // 30 fps nominal
  }

  process(samples: Float32Array) {
    for (let i = 0; i < samples.length; i++) {
      this.sampleCount++;
      const v = samples[i];
      const sign = v > 0.02 ? 1 : v < -0.02 ? -1 : this.lastSign;
      this.sinceCross++;
      if (sign !== this.lastSign && this.lastSign !== 0) this.interval(this.sinceCross);
      if (sign !== this.lastSign) this.sinceCross = 0;
      this.lastSign = sign;
    }
  }

  private interval(len: number) {
    // valid LTC cells: 24 fps → sr/1920, 30 fps → sr/2400
    const minCell = this.sampleRate / 2600, maxCell = this.sampleRate / 1800;
    if (len > maxCell * 1.6 || len < (minCell / 2) * 0.6) { this.halfPending = false; this.bits = []; return; }
    const isHalf = len < this.cell * 0.75;
    if (!isHalf) {
      this.cell = this.cell * 0.9 + Math.max(minCell, Math.min(maxCell, len)) * 0.1;
      if (this.halfPending) { this.halfPending = false; this.bits = []; return; }
      this.pushBit(0);
    } else {
      this.cell = this.cell * 0.9 + Math.max(minCell, Math.min(maxCell, len * 2)) * 0.1;
      if (this.halfPending) { this.halfPending = false; this.pushBit(1); } else this.halfPending = true;
    }
  }

  private pushBit(b: number) {
    this.bits.push(b);
    if (this.bits.length > 80) this.bits.shift();
    if (this.bits.length < 80) return;
    // sync word occupies bits 64..79: 0 0 1 1 1 1 1 1 1 1 1 1 1 1 0 1
    const SW = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];
    for (let i = 0; i < 16; i++) if (this.bits[64 + i] !== SW[i]) return;
    const bit = (n: number) => this.bits[n];
    const val = (start: number, count: number) => { let v = 0; for (let i = 0; i < count; i++) v |= bit(start + i) << i; return v; };
    const f = val(0, 4) + 10 * val(8, 2);
    const df = bit(10) === 1;
    const s = val(16, 4) + 10 * val(24, 3);
    const m = val(32, 4) + 10 * val(40, 3);
    const h = val(48, 4) + 10 * val(56, 2);
    const frameSamples = this.sampleCount - this.lastFrameSample;
    this.lastFrameSample = this.sampleCount;
    this.framesSeen++;
    this.bits = [];
    if (f < 30 && s < 60 && m < 60 && h < 24) this.onFrame?.({ h, m, s, f }, df, frameSamples);
  }
}


/**
 * SMPTE LTC generator (biphase-mark). Self-contained – no imports or outer references –
 * because its source text is injected into an AudioWorklet (see media host).
 *
 * Call `render(out, startTime)` with the show time (seconds) of the first sample; the
 * generator keeps its own phase so consecutive blocks join seamlessly. Drop-frame
 * (29.97) numbering is supported.
 */
export class LtcGenerator {
  sampleRate: number;
  fps: number;
  level: number;
  private polarity = 1;
  private lastCell = -1;
  private lastHalf = -1;
  private frameCache = -1;
  private bits: number[] = [];

  constructor(sampleRate: number, fps = 30, level = 0.5) {
    this.sampleRate = sampleRate;
    this.fps = fps;
    this.level = level;
  }

  static frameBits(frameIndex: number, fps: number): number[] {
    const df = fps > 29.9 && fps < 29.99;
    const nom = df ? 30 : Math.round(fps);
    let fr = frameIndex;
    if (df) {
      const perMin = 1798, per10 = 17982;
      const d = Math.floor(fr / per10), m = fr % per10;
      fr = fr + 18 * d + (m > 2 ? 2 * Math.floor((m - 2) / perMin) : 0);
    }
    const f = fr % nom, ts = Math.floor(fr / nom);
    const s = ts % 60, mi = Math.floor(ts / 60) % 60, h = Math.floor(ts / 3600) % 24;
    const bits = new Array(80).fill(0);
    const put = (v: number, start: number, n: number) => { for (let i = 0; i < n; i++) bits[start + i] = (v >> i) & 1; };
    put(f % 10, 0, 4); put(Math.floor(f / 10), 8, 2);
    bits[10] = df ? 1 : 0;
    put(s % 10, 16, 4); put(Math.floor(s / 10), 24, 3);
    put(mi % 10, 32, 4); put(Math.floor(mi / 10), 40, 3);
    put(h % 10, 48, 4); put(Math.floor(h / 10), 56, 2);
    const sync = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];
    for (let i = 0; i < 16; i++) bits[64 + i] = sync[i];
    // biphase-mark phase correction bit: makes the number of zeros in the frame even
    const pcBit = nom === 25 ? 59 : 27;
    let zeros = 0;
    for (let i = 0; i < 80; i++) if (i !== pcBit && bits[i] === 0) zeros++;
    bits[pcBit] = zeros % 2 === 1 ? 0 : 1; // a 0 here adds one zero, making an odd count even
    return bits;
  }

  /** Fill `out` with LTC for the show time `startTime` (seconds) at the first sample. */
  render(out: Float32Array, startTime: number) {
    const fps = this.fps;
    const cellsPerSec = fps * 80;
    for (let i = 0; i < out.length; i++) {
      const t = startTime + i / this.sampleRate;
      if (t < 0) { out[i] = 0; continue; }
      const cellPos = t * cellsPerSec;
      const cell = Math.floor(cellPos);
      const half = cellPos - cell >= 0.5 ? 1 : 0;
      const frame = Math.floor(cell / 80);
      if (frame !== this.frameCache) { this.bits = (this.constructor as typeof LtcGenerator).frameBits(frame, fps); this.frameCache = frame; }
      const bit = this.bits[cell - frame * 80];
      if (cell !== this.lastCell) {
        this.polarity = -this.polarity; // transition at every cell boundary
        this.lastCell = cell;
        this.lastHalf = 0;
      }
      if (half === 1 && this.lastHalf === 0) {
        if (bit === 1) this.polarity = -this.polarity; // extra mid-cell transition for '1'
        this.lastHalf = 1;
      }
      out[i] = this.polarity * this.level;
    }
  }
}
