// Show clock. Runs from the engine's own high-resolution timer (internal source) or
// follows an external source (audio player, MIDI timecode, SMPTE LTC) with
// drift correction, freewheel and loss handling.

import type { TimecodeConfig, TimecodeSource } from '../shared/types';
import type { ClockStatus } from '../shared/protocol';

export class ShowClock {
  config: TimecodeConfig = { source: 'internal', fps: 30, offsetSec: 0, freewheelMs: 2000, lossAction: 'freewheel' };
  running = false;
  private baseTime = 0;
  private basePerf = performance.now();
  private lastSyncPerf = 0;
  private externalPlaying = false;
  private lostHandled = false;
  timelineEnabled = false;
  onLoss: ((action: TimecodeConfig['lossAction']) => void) | null = null;

  now(): number {
    if (!this.running) return this.baseTime;
    return this.baseTime + (performance.now() - this.basePerf) / 1000;
  }

  private rebase(t: number) {
    this.baseTime = t;
    this.basePerf = performance.now();
  }

  setConfig(c: TimecodeConfig) {
    const sourceChanged = c.source !== this.config.source;
    this.config = { ...c };
    if (sourceChanged) {
      this.lastSyncPerf = 0;
      if (c.source !== 'internal') { this.rebase(this.now()); this.running = false; }
    }
  }

  /** Transport commands (only drive the clock directly for the internal source). */
  command(cmd: 'play' | 'pause' | 'stop' | 'seek', time?: number) {
    switch (cmd) {
      case 'play':
        this.timelineEnabled = true;
        if (this.config.source === 'internal' && !this.running) { this.rebase(this.baseTime); this.running = true; }
        break;
      case 'pause':
        if (this.config.source === 'internal') { this.rebase(this.now()); this.running = false; }
        break;
      case 'stop':
        this.running = false;
        this.rebase(0);
        this.timelineEnabled = false;
        break;
      case 'seek':
        this.rebase(Math.max(0, time ?? 0));
        break;
    }
  }

  /** External sync sample. `time` is raw source time in seconds. */
  sync(source: TimecodeSource, rawTime: number, playing: boolean) {
    if (source !== this.config.source) return;
    const t = Math.max(0, rawTime - (source === 'audio' ? 0 : this.config.offsetSec));
    this.lastSyncPerf = performance.now();
    this.lostHandled = false;
    this.externalPlaying = playing;
    if (!playing) {
      this.rebase(t);
      this.running = false;
      return;
    }
    this.timelineEnabled = true;
    const cur = this.now();
    const err = t - cur;
    if (!this.running || Math.abs(err) > 0.12) {
      // large error (start, seek, jump): hard relock
      this.rebase(t);
    } else {
      // small error: slew 20% of the error per sample to avoid visible jumps
      this.rebase(cur + err * 0.2);
    }
    this.running = true;
  }

  /** Called from the engine tick. Detects timecode loss for external sources. */
  tick() {
    if (this.config.source === 'internal') return;
    if (!this.running || !this.externalPlaying) return;
    const since = performance.now() - this.lastSyncPerf;
    if (since > this.config.freewheelMs && !this.lostHandled) {
      this.lostHandled = true;
      const action = this.config.lossAction;
      if (action !== 'freewheel') { this.rebase(this.now()); this.running = false; }
      this.onLoss?.(action);
    }
  }

  status(): ClockStatus {
    const ext = this.config.source !== 'internal';
    const since = this.lastSyncPerf ? performance.now() - this.lastSyncPerf : Infinity;
    let sync: ClockStatus['sync'] = 'internal';
    if (ext) {
      if (!this.lastSyncPerf) sync = 'waiting';
      else if (since < 250) sync = 'locked';
      else if (this.running) sync = 'freewheel';
      else sync = 'lost';
    }
    return {
      time: this.now(),
      running: this.running,
      source: this.config.source,
      fps: this.config.fps,
      sync,
      lastSyncAgoMs: Number.isFinite(since) ? Math.round(since) : -1,
      offsetSec: this.config.offsetSec,
      timelineEnabled: this.timelineEnabled,
    };
  }
}
