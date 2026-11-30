// Hardware abstraction for laser DACs. New DAC families implement DacDriver + DacDevice.

import type { DacDriverName, LaserPoint } from '../../shared/types';

export interface WriteOptions {
  /** play the frame once (DAC goes idle if no further frame arrives) */
  singleFrame: boolean;
}

export interface DacDevice {
  /** stable identifier used for configuration, e.g. "helios:MyDac" */
  readonly key: string;
  readonly driver: DacDriverName;
  readonly simulated: boolean;
  readonly maxPoints: number;
  readonly maxPps: number;
  readonly minPps: number;
  readonly busAddress: string;
  name: string;
  firmware: string;
  /** true until the device has been removed / failed */
  alive: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  /** resolves true when the DAC can accept the next frame */
  isReady(): Promise<boolean>;
  writeFrame(points: LaserPoint[], pps: number, opts: WriteOptions): Promise<void>;
  /** immediately stop output (DAC goes to idle / blanked) */
  stop(): Promise<void>;
  setShutter(open: boolean): Promise<void>;
  setName?(name: string): Promise<void>;
}

export interface DacDriver {
  readonly name: DacDriverName;
  /** a human-readable note if the driver is unavailable (e.g. USB library missing) */
  readonly unavailableReason: string | null;
  /**
   * Returns the devices currently present. Implementations keep already-open
   * devices stable across calls and create new device objects for new hardware.
   */
  scan(): Promise<DacDevice[]>;
}
