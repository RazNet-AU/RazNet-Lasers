// Real-time audio analysis for beat sync: loudness, bass energy and onset (beat) detection.
// Self-contained (no imports, no outer references) because its source is injected into an
// AudioWorklet in the media host; the same class is unit-tested.
//
// Onsets are rises in low-frequency energy (a one-pole low-pass at ~150 Hz isolates kick
// drums and bass) above an adaptive threshold: mean + spread of the recent flux history.

export class OnsetDetector {
  sampleRate: number;
  sensitivity: number;
  private lp = 0;
  private hop: number;
  private acc = 0;
  private accBass = 0;
  private n = 0;
  private prevBass = 0;
  private flux: number[] = [];
  private sinceOnset = 1e9;
  private levelS = 0;
  private bassS = 0;
  private bassPeak = 1e-6;
  private levelPeak = 1e-6;

  constructor(sampleRate: number, sensitivity = 1) {
    this.sampleRate = sampleRate;
    this.sensitivity = sensitivity;
    this.hop = Math.max(64, Math.round(sampleRate / 86)); // ~11.6 ms hops
  }

  /** Feed samples. Returns how many onsets were detected in this block, plus smoothed 0..1 levels. */
  process(samples: Float32Array): { onsets: number; level: number; bass: number } {
    const a = 1 - Math.exp((-2 * Math.PI * 150) / this.sampleRate);
    let onsets = 0;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      this.lp += a * (x - this.lp);
      this.acc += x * x;
      this.accBass += this.lp * this.lp;
      if (++this.n < this.hop) continue;
      const rms = Math.sqrt(this.acc / this.n), bass = Math.sqrt(this.accBass / this.n);
      this.acc = 0; this.accBass = 0; this.n = 0;
      this.sinceOnset += this.hop / this.sampleRate;
      // auto-gain so levels read 0..1 regardless of input gain (slow decay of the peak)
      this.levelPeak = Math.max(rms, this.levelPeak * 0.9995, 1e-4);
      this.bassPeak = Math.max(bass, this.bassPeak * 0.9995, 1e-4);
      this.levelS += ((rms / this.levelPeak) - this.levelS) * 0.3;
      this.bassS += ((bass / this.bassPeak) - this.bassS) * 0.3;
      const f = Math.max(0, bass - this.prevBass);
      this.prevBass = bass;
      this.flux.push(f);
      if (this.flux.length > 86) this.flux.shift(); // ~1 s history
      if (this.flux.length < 20) continue;
      let mean = 0;
      for (const v of this.flux) mean += v;
      mean /= this.flux.length;
      let dev = 0;
      for (const v of this.flux) dev += Math.abs(v - mean);
      dev /= this.flux.length;
      const thresh = mean + (dev * 2.2) / this.sensitivity + this.bassPeak * 0.02;
      if (f > thresh && this.sinceOnset > 0.22) { onsets++; this.sinceOnset = 0; }
    }
    return { onsets, level: Math.min(1, this.levelS), bass: Math.min(1, this.bassS) };
  }
}
