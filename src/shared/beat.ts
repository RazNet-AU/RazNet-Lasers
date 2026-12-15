// Music clock: tempo + beat phase shared by the engine (beat actions, beat effects) and
// the UI previews. Tempo comes from manual entry, tap tempo, MIDI clock (24 ppqn) or
// beats detected in audio. All methods take `now` in seconds so the logic is testable.

export type BeatSource = 'manual' | 'tap' | 'midi' | 'audio';

export interface MusicContext {
  bpm: number;
  /** continuous beat count (integer part = beats since anchor) */
  beat: number;
  /** audio loudness 0..1 (0 when no analysis is running) */
  level: number;
  /** low-frequency energy 0..1 */
  bass: number;
}

const clampBpm = (b: number) => Math.max(20, Math.min(300, b));

export class BeatClock {
  bpm = 120;
  source: BeatSource = 'manual';
  level = 0;
  bass = 0;
  /** 0..1, how settled the tempo estimate is (tap / audio) */
  confidence = 1;
  private anchorTime = 0;
  private anchorBeat = 0;
  private taps: number[] = [];
  private midiTicks: number[] = [];
  private midiRunning = false;
  private midiTickCount = 0;
  private onsets: number[] = [];
  lastOnsetAt = -1;

  beatAt(now: number): number {
    return this.anchorBeat + ((now - this.anchorTime) * this.bpm) / 60;
  }

  /** change tempo without a jump in the beat position */
  setBpm(bpm: number, now: number) {
    const b = this.beatAt(now);
    this.bpm = clampBpm(bpm);
    this.anchorTime = now;
    this.anchorBeat = b;
  }

  /** make `now` exactly the start of a beat (downbeat resync) */
  resync(now: number) {
    const b = this.beatAt(now);
    this.anchorTime = now;
    this.anchorBeat = Math.round(b);
  }

  /** shift phase by a fraction of a beat (+ = later) */
  nudge(beats: number, now: number) {
    const b = this.beatAt(now);
    this.anchorTime = now;
    this.anchorBeat = b + beats;
  }

  tap(now: number) {
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length >= 2) {
      const iv = this.taps.slice(1).map((t, i) => t - this.taps[i]).sort((a, b) => a - b);
      const med = iv[Math.floor(iv.length / 2)];
      if (med > 0.15 && med < 3) this.bpm = clampBpm(60 / med);
      this.confidence = Math.min(1, (this.taps.length - 1) / 4);
    }
    // every tap lands on a beat
    this.anchorTime = now;
    this.anchorBeat = Math.round(this.beatAt(now));
  }

  /** MIDI real-time: 0xF8 clock (24 per quarter note), 0xFA start, 0xFB continue, 0xFC stop */
  midi(status: number, now: number) {
    if (status === 0xfa) { this.midiRunning = true; this.midiTickCount = 0; this.midiTicks = []; this.anchorTime = now; this.anchorBeat = Math.ceil(this.beatAt(now)); return; }
    if (status === 0xfb) { this.midiRunning = true; return; }
    if (status === 0xfc) { this.midiRunning = false; return; }
    if (status !== 0xf8) return;
    this.midiTicks.push(now);
    if (this.midiTicks.length > 49) this.midiTicks.shift();
    if (this.midiTicks.length >= 25) {
      const span = this.midiTicks[this.midiTicks.length - 1] - this.midiTicks[0];
      const beats = (this.midiTicks.length - 1) / 24;
      if (span > 0) {
        const bpm = clampBpm((beats * 60) / span);
        // smooth jitter, follow real tempo changes
        this.setBpm(Math.abs(bpm - this.bpm) > 4 ? bpm : this.bpm * 0.8 + bpm * 0.2, now);
      }
    }
    if (this.midiRunning) {
      this.midiTickCount++;
      if (this.midiTickCount % 24 === 0) { this.anchorTime = now; this.anchorBeat = Math.round(this.beatAt(now)); }
    }
  }

  /**
   * Audio onset (a detected beat-like transient). Tempo is estimated from the most common
   * inter-onset interval (folded into 70–180 BPM); phase is pulled toward onsets that land
   * close to a beat, so the clock locks to the music without jumping on off-beat hits.
   */
  onset(now: number) {
    this.lastOnsetAt = now;
    this.onsets.push(now);
    while (this.onsets.length && now - this.onsets[0] > 8) this.onsets.shift();
    if (this.onsets.length >= 4) {
      const hist = new Map<number, number>();
      for (let i = 1; i < this.onsets.length; i++) {
        for (let j = Math.max(0, i - 4); j < i; j++) {
          let iv = this.onsets[i] - this.onsets[j];
          if (iv <= 0) continue;
          let bpm = 60 / iv;
          while (bpm < 70) bpm *= 2;
          while (bpm > 180) bpm /= 2;
          const key = Math.round(bpm);
          for (const k of [key - 1, key, key + 1]) hist.set(k, (hist.get(k) ?? 0) + (k === key ? 2 : 1));
        }
      }
      let best = 0, bestN = 0, total = 0;
      for (const [k, n] of hist) { total += n; if (n > bestN) { bestN = n; best = k; } }
      if (best) {
        const est = this.bpm * 0.7 + best * 0.3;
        this.setBpm(Math.abs(best - this.bpm) > 8 ? best : est, now);
        this.confidence = Math.min(1, (bestN / Math.max(1, total)) * 4);
      }
    }
    // phase lock: if the onset is near a beat, pull the phase onto it
    const b = this.beatAt(now);
    const off = b - Math.round(b);
    if (Math.abs(off) < 0.25) this.nudge(-off * 0.5, now);
  }

  context(now: number): MusicContext {
    return { bpm: this.bpm, beat: this.beatAt(now), level: this.level, bass: this.bass };
  }
}

// ------------------------------------------------------------- global provider for effects

let provider: () => MusicContext = () => {
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  return { bpm: 120, beat: (now * 120) / 60, level: 0.5, bass: 0.5 };
};

/** Set by the engine (real clock) and by the UI (engine status, for previews). */
export function setMusicProvider(fn: () => MusicContext) { provider = fn; }
export function music(): MusicContext { return provider(); }
