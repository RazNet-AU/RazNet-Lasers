// Software DAC simulator. Behaves like a double-buffered frame DAC (Helios-like timing)
// so the full output path can be developed and tested without hardware.
// Everything it outputs is labelled SIMULATED in the UI.

import type { LaserPoint } from '../../shared/types';
import type { DacDevice, DacDriver, WriteOptions } from './types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SimulatedDac implements DacDevice {
  readonly driver = 'simulator' as const;
  readonly simulated = true;
  readonly maxPoints = 4095;
  readonly maxPps = 65535;
  readonly minPps = 7;
  readonly busAddress = 'virtual';
  firmware = 'sim-1.0';
  alive = true;
  shutterOpen = false;
  stopped = true;
  /** end time of the frame currently "playing" */
  private playingUntil = 0;
  private queuedDuration = 0;
  lastFrame: LaserPoint[] = [];

  constructor(readonly key: string, public name: string) {}

  async open() { /* nothing */ }
  async close() { this.alive = false; }

  async isReady(): Promise<boolean> {
    // Double buffer: ready as soon as the queued slot is free.
    const now = performance.now();
    if (this.queuedDuration > 0 && now >= this.playingUntil) {
      this.playingUntil = Math.max(now, this.playingUntil) + this.queuedDuration;
      this.queuedDuration = 0;
    }
    if (this.queuedDuration === 0) return true;
    await sleep(Math.max(1, Math.min(10, this.playingUntil - now)));
    return false;
  }

  async writeFrame(points: LaserPoint[], pps: number, _opts: WriteOptions) {
    const dur = (points.length / Math.max(this.minPps, Math.min(this.maxPps, pps))) * 1000;
    const now = performance.now();
    if (now >= this.playingUntil) this.playingUntil = now + dur;
    else this.queuedDuration = dur;
    this.lastFrame = points;
    this.stopped = false;
  }

  async stop() { this.stopped = true; this.queuedDuration = 0; this.playingUntil = 0; this.lastFrame = []; }
  async setShutter(open: boolean) { this.shutterOpen = open; }
  async setName(name: string) { this.name = name; }
}

export class SimulatorDriver implements DacDriver {
  readonly name = 'simulator' as const;
  readonly unavailableReason = null;
  private devices: SimulatedDac[] = [];
  count = 1;

  async scan(): Promise<DacDevice[]> {
    while (this.devices.length < this.count) {
      const n = this.devices.length + 1;
      this.devices.push(new SimulatedDac(`sim:${n}`, `Simulator ${n}`));
    }
    while (this.devices.length > this.count) this.devices.pop()!.alive = false;
    return this.devices.filter((d) => d.alive);
  }
}
