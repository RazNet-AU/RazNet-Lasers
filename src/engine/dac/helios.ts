// Helios Laser DAC driver (USB).
//
// Implements the same USB protocol used by the official Helios SDK
// (github.com/Grix/helios_dac, HeliosDac.cpp), via libusb (node "usb" package):
//
//   VID 0x1209 / PID 0xE500, interface 0, alternate setting 1
//   EP 0x02 bulk OUT  : frame data
//   EP 0x06 int  OUT  : control commands
//   EP 0x83 int  IN   : control responses
//
// Frame transfer: 7 bytes per point
//   [x>>4] [(x&0x0F)<<4 | y>>8] [y&0xFF] [r] [g] [b] [i]     (x,y 12-bit, colour 8-bit)
// followed by 5 bytes: [pps lo] [pps hi] [points lo] [points hi] [flags]
//
// Control commands (2+ bytes on EP 0x06, response on EP 0x83):
//   0x01 stop · 0x02 shutter(level) · 0x03 status → [0x83, ready] · 0x04 firmware → [0x84, u32 LE]
//   0x05 get name → [0x85, name…] · 0x06 set name · 0x07 SDK version
//
// On Windows the device must be bound to the WinUSB driver (Helios firmware
// normally installs it automatically via WCID; otherwise use Zadig).

import type { LaserPoint } from '../../shared/types';
import type { DacDevice, DacDriver, WriteOptions } from './types';
import { log } from '../log';

export const HELIOS_VID = 0x1209;
export const HELIOS_PID = 0xe500;
const EP_BULK_OUT = 0x02;
const EP_INT_OUT = 0x06;
const EP_INT_IN = 0x83;
export const HELIOS_MAX_POINTS = 4095;
export const HELIOS_MAX_PPS = 65535;
export const HELIOS_MIN_PPS = 7;
const SDK_VERSION = 6;
export const FLAG_START_IMMEDIATELY = 1;
export const FLAG_SINGLE_MODE = 2;

/* eslint-disable @typescript-eslint/no-explicit-any */
type UsbModule = any;
type UsbDevice = any;

let usbLib: UsbModule | null = null;
let usbLoadError: string | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  usbLib = require('usb');
} catch (e) {
  usbLoadError = `USB library could not be loaded: ${(e as Error).message}`;
}

/** Encodes a frame exactly as the Helios SDK does (including the 64-byte transfer workaround). */
export function encodeHeliosFrame(points: LaserPoint[], pps: number, flags: number): Uint8Array {
  let n = Math.min(points.length, HELIOS_MAX_POINTS);
  let ppsActual = Math.max(HELIOS_MIN_PPS, Math.min(HELIOS_MAX_PPS, Math.round(pps)));
  // MCU bug workaround from the SDK: transfers whose size is a multiple of 64 bytes are
  // not received correctly; drop one point and adjust pps to keep the frame duration.
  if ((n - 45) % 64 === 0 && n > 1) {
    const reduced = n - 1;
    ppsActual = Math.max(HELIOS_MIN_PPS, Math.round((ppsActual * reduced) / n));
    n = reduced;
  }
  const buf = new Uint8Array(n * 7 + 5);
  let o = 0;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const x = Math.max(0, Math.min(4095, Math.round((p.x + 1) * 2047.5)));
    const y = Math.max(0, Math.min(4095, Math.round((p.y + 1) * 2047.5)));
    const r = p.blank ? 0 : Math.max(0, Math.min(255, Math.round(p.r * 255)));
    const g = p.blank ? 0 : Math.max(0, Math.min(255, Math.round(p.g * 255)));
    const b = p.blank ? 0 : Math.max(0, Math.min(255, Math.round(p.b * 255)));
    buf[o++] = x >> 4;
    buf[o++] = ((x & 0x0f) << 4) | (y >> 8);
    buf[o++] = y & 0xff;
    buf[o++] = r;
    buf[o++] = g;
    buf[o++] = b;
    buf[o++] = Math.max(r, g, b);
  }
  buf[o++] = ppsActual & 0xff;
  buf[o++] = (ppsActual >> 8) & 0xff;
  buf[o++] = n & 0xff;
  buf[o++] = (n >> 8) & 0xff;
  buf[o++] = flags & 0xff;
  return buf;
}

function busAddressOf(dev: UsbDevice): string {
  const ports = Array.isArray(dev.portNumbers) && dev.portNumbers.length ? dev.portNumbers.join('.') : String(dev.deviceAddress);
  return `${dev.busNumber}-${ports}`;
}

class HeliosDevice implements DacDevice {
  readonly driver = 'helios' as const;
  readonly simulated = false;
  readonly maxPoints = HELIOS_MAX_POINTS;
  readonly maxPps = HELIOS_MAX_PPS;
  readonly minPps = HELIOS_MIN_PPS;
  key = '';
  name = 'Helios';
  firmware = '?';
  alive = true;
  private iface: any = null;
  private epBulk: any = null;
  private epIntOut: any = null;
  private epIntIn: any = null;
  private busy = Promise.resolve();
  private consecutiveErrors = 0;

  constructor(private dev: UsbDevice, readonly busAddress: string) {}

  /** serialises control transfers so status / stop / shutter never interleave */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.busy.then(fn, fn);
    this.busy = next.then(() => undefined, () => undefined);
    return next;
  }

  async open(): Promise<void> {
    try {
      this.dev.open();
    } catch (e) {
      const msg = (e as Error).message || String(e);
      if (/NOT_SUPPORTED|ACCESS/i.test(msg)) {
        throw new Error(`Cannot open Helios (${msg}). Check that the WinUSB driver is installed and no other laser software is using the DAC.`);
      }
      throw e;
    }
    this.iface = this.dev.interface(0);
    try {
      if (this.iface.isKernelDriverActive?.()) this.iface.detachKernelDriver();
    } catch { /* not applicable on Windows */ }
    this.iface.claim();
    await new Promise<void>((res, rej) => this.iface.setAltSetting(1, (err: unknown) => (err ? rej(err) : res())));
    this.epBulk = this.iface.endpoint(EP_BULK_OUT);
    this.epIntOut = this.iface.endpoint(EP_INT_OUT);
    this.epIntIn = this.iface.endpoint(EP_INT_IN);
    if (!this.epBulk || !this.epIntOut || !this.epIntIn) throw new Error('Helios endpoints not found (unexpected firmware/descriptor)');
    this.epIntOut.timeout = 32;
    this.epIntIn.timeout = 32;

    // flush lingering responses (SDK does the same)
    for (let i = 0; i < 8; i++) {
      const d = await this.readInt(8).catch(() => null);
      if (!d) break;
    }
    // Safe startup: immediately stop any output and close the shutter.
    await this.stop().catch(() => undefined);
    await this.setShutter(false).catch(() => undefined);

    const fw = await this.query([0x04, 0], 0x84).catch(() => null);
    if (fw) this.firmware = String(fw[1] | (fw[2] << 8) | (fw[3] << 16) | (fw[4] << 24));
    await this.sendControl([0x07, SDK_VERSION]).catch(() => undefined);
    const nm = await this.query([0x05, 0], 0x85).catch(() => null);
    if (nm) {
      let s = '';
      for (let i = 1; i < Math.min(nm.length, 32); i++) { if (!nm[i]) break; s += String.fromCharCode(nm[i]); }
      this.name = s.trim() || 'Helios';
    }
  }

  async close(): Promise<void> {
    this.alive = false;
    try { await this.stop(); } catch { /* ignore */ }
    try { await this.setShutter(false); } catch { /* ignore */ }
    await new Promise<void>((res) => {
      try { this.iface?.release(true, () => res()); } catch { res(); }
    });
    try { this.dev.close(); } catch { /* ignore */ }
  }

  private transferOut(ep: any, data: Uint8Array): Promise<void> {
    return new Promise((res, rej) => ep.transfer(Buffer.from(data.buffer, data.byteOffset, data.byteLength), (err: unknown) => (err ? rej(err) : res())));
  }

  private readInt(timeout = 32): Promise<Uint8Array> {
    this.epIntIn.timeout = timeout;
    return new Promise((res, rej) => this.epIntIn.transfer(32, (err: unknown, data: Buffer) => (err ? rej(err) : res(new Uint8Array(data)))));
  }

  private sendControl(bytes: number[]): Promise<void> {
    return this.transferOut(this.epIntOut, Uint8Array.from(bytes));
  }

  private query(cmd: number[], expect: number): Promise<Uint8Array> {
    return this.serial(async () => {
      await this.sendControl(cmd);
      for (let i = 0; i < 3; i++) {
        const r = await this.readInt();
        if (r[0] === expect) return r;
      }
      throw new Error(`No response to command 0x${cmd[0].toString(16)}`);
    });
  }

  private noteError(e: unknown) {
    this.consecutiveErrors++;
    const msg = String((e as Error)?.message ?? e);
    if (/NO_DEVICE|LIBUSB_ERROR_IO|not found|disconnected/i.test(msg) || this.consecutiveErrors > 25) this.alive = false;
  }

  async isReady(): Promise<boolean> {
    try {
      const r = await this.query([0x03, 0], 0x83);
      this.consecutiveErrors = 0;
      return r[1] !== 0;
    } catch (e) {
      // timeouts while the DAC is busy are normal; other errors count toward disconnect
      const msg = String((e as Error)?.message ?? e);
      if (!/TIMEOUT/i.test(msg)) this.noteError(e);
      return false;
    }
  }

  async writeFrame(points: LaserPoint[], pps: number, opts: WriteOptions): Promise<void> {
    const buf = encodeHeliosFrame(points, pps, opts.singleFrame ? FLAG_SINGLE_MODE : 0);
    this.epBulk.timeout = 8 + (buf.length >> 5);
    try {
      await this.transferOut(this.epBulk, buf);
      this.consecutiveErrors = 0;
    } catch (e) {
      this.noteError(e);
      throw e;
    }
  }

  stop(): Promise<void> {
    return this.serial(() => this.sendControl([0x01, 0]));
  }

  setShutter(open: boolean): Promise<void> {
    return this.serial(() => this.sendControl([0x02, open ? 1 : 0]));
  }

  async setName(name: string): Promise<void> {
    const bytes = [0x06, ...Array.from(name.slice(0, 30)).map((c) => c.charCodeAt(0) & 0x7f), 0];
    await this.serial(() => this.sendControl(bytes));
    this.name = name.slice(0, 30);
  }
}

export class HeliosDriver implements DacDriver {
  readonly name = 'helios' as const;
  readonly unavailableReason = usbLoadError;
  private devices = new Map<string, HeliosDevice>(); // by bus address
  private failed = new Map<string, number>(); // bus address → retry-after timestamp

  async scan(): Promise<HeliosDevice[]> {
    if (!usbLib) return [];
    let list: UsbDevice[] = [];
    try {
      list = usbLib.getDeviceList();
    } catch (e) {
      log('warn', 'helios', `USB enumeration failed: ${(e as Error).message}`);
      return [...this.devices.values()].filter((d) => d.alive);
    }
    const present = new Set<string>();
    for (const dev of list) {
      const d = dev.deviceDescriptor;
      if (d.idVendor !== HELIOS_VID || d.idProduct !== HELIOS_PID) continue;
      const addr = busAddressOf(dev);
      present.add(addr);
      const existing = this.devices.get(addr);
      if (existing && existing.alive) continue;
      if ((this.failed.get(addr) ?? 0) > Date.now()) continue;
      const h = new HeliosDevice(dev, addr);
      try {
        await h.open();
        // unique key: name, disambiguated by bus address when two DACs share a name
        const dup = [...this.devices.values()].some((o) => o.alive && o.name === h.name && o.busAddress !== addr);
        h.key = `helios:${h.name}${dup ? '@' + addr : ''}`;
        this.devices.set(addr, h);
        this.failed.delete(addr);
        log('info', 'helios', `Opened Helios "${h.name}" (firmware ${h.firmware}) at USB ${addr}`);
      } catch (e) {
        this.failed.set(addr, Date.now() + 5000);
        log('error', 'helios', `Failed to open Helios at USB ${addr}: ${(e as Error).message}`);
        try { dev.close(); } catch { /* ignore */ }
      }
    }
    for (const [addr, dev] of this.devices) {
      if (!present.has(addr) || !dev.alive) {
        dev.alive = false;
        this.devices.delete(addr);
        dev.close().catch(() => undefined);
      }
    }
    return [...this.devices.values()];
  }
}
