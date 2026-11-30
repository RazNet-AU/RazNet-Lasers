// IDN (ILDA Digital Network) DAC driver – network laser DACs, including Helios-compatible
// IDN devices and other IDN projectors/converters.
//
// Implements, per the ILDA IDN-Hello and IDN-Stream specifications:
//   * discovery: IDNCMD_SCAN_REQUEST (0x08) broadcast on UDP 7255 → SCAN_RESPONSE (0x09)
//   * service lookup: SERVICEMAP_REQUEST (0x10) → SERVICEMAP_RESPONSE (0x11), laser projector type 0x80
//   * real-time streaming: RT_CNLMSG (0x40) channel messages in continuous "wave" mode
//     (chunk type 0x01) with a channel configuration (X/Y 16-bit, R 638 nm, G 532 nm, B 460 nm)
//     included periodically, and a close message on stop.
//
// The engine treats an IDN device like a frame DAC: isReady() reports when less than the
// target latency is buffered ahead; writeFrame() splits the frame into MTU-sized wave chunks.

import dgram from 'node:dgram';
import os from 'node:os';
import type { LaserPoint } from '../../shared/types';
import type { DacDevice, DacDriver, WriteOptions } from './types';
import { log } from '../log';

export const IDN_PORT = 7255;
export const CMD = {
  PING_REQUEST: 0x01, PING_RESPONSE: 0x02,
  SCAN_REQUEST: 0x08, SCAN_RESPONSE: 0x09,
  SERVICEMAP_REQUEST: 0x10, SERVICEMAP_RESPONSE: 0x11,
  RT_CNLMSG: 0x40, RT_CNLMSG_ACKREQ: 0x41, RT_CNLMSG_CLOSE: 0x44,
} as const;
export const CHUNK_WAVE = 0x01;
export const CHUNK_VOID = 0x00;
export const SERVICE_TYPE_LASER = 0x80;
const SMOD_CONTINUOUS = 0x01;
const CFG_ROUTING = 0x01;
const CFG_CLOSE = 0x02;
/** X, 16-bit precision, Y, 16-bit precision, R 638 nm, G 532 nm, B 460 nm, void (pad to word) */
export const XYRGB_TAGS = [0x4200, 0x4010, 0x4210, 0x4010, 0x527e, 0x5214, 0x51cc, 0x0000];
export const BYTES_PER_SAMPLE = 7;
/** keep datagrams below a typical Ethernet MTU */
export const MAX_SAMPLES_PER_PACKET = 180;

export interface IdnServiceInfo { serviceId: number; type: number; name: string }

export function buildPacketHeader(cmd: number, seq: number): Buffer {
  const b = Buffer.alloc(4);
  b[0] = cmd; b[1] = 0; b.writeUInt16BE(seq & 0xffff, 2);
  return b;
}

export function parseScanResponse(msg: Buffer): { unitId: string; hostName: string; protocolVersion: number; status: number } | null {
  if (msg.length < 4 + 40 || msg[0] !== CMD.SCAN_RESPONSE) return null;
  const p = msg.subarray(4);
  const unitLen = Math.min(15, p[4]);
  const unitId = p.subarray(5, 5 + unitLen).toString('hex');
  const hostName = p.subarray(20, 40).toString('latin1').replace(/\0.*$/, '').trim();
  return { unitId, hostName, protocolVersion: p[1], status: p[2] };
}

export function parseServiceMap(msg: Buffer): IdnServiceInfo[] {
  if (msg.length < 8 || msg[0] !== CMD.SERVICEMAP_RESPONSE) return [];
  const p = msg.subarray(4);
  const structSize = p[0], entrySize = p[1], relayCount = p[2], serviceCount = p[3];
  const out: IdnServiceInfo[] = [];
  let o = structSize + relayCount * entrySize;
  for (let i = 0; i < serviceCount && o + entrySize <= p.length; i++, o += entrySize) {
    out.push({ serviceId: p[o], type: p[o + 1], name: p.subarray(o + 4, o + 24).toString('latin1').replace(/\0.*$/, '').trim() });
  }
  return out;
}

/** Builds one RT_CNLMSG datagram carrying a wave chunk. */
export function buildWavePacket(opts: { seq: number; channel: number; serviceId: number; timestampUs: number; durationUs: number; points: LaserPoint[]; withConfig: boolean }): Buffer {
  const cfgLen = opts.withConfig ? 4 + XYRGB_TAGS.length * 2 : 0;
  const msgLen = 8 + cfgLen + 4 + opts.points.length * BYTES_PER_SAMPLE;
  const b = Buffer.alloc(4 + msgLen);
  buildPacketHeader(CMD.RT_CNLMSG, opts.seq).copy(b, 0);
  let o = 4;
  b.writeUInt16BE(msgLen, o); o += 2;
  const contentId = 0x8000 | (opts.withConfig ? 0x4000 : 0) | ((opts.channel & 0x3f) << 8) | CHUNK_WAVE;
  b.writeUInt16BE(contentId, o); o += 2;
  b.writeUInt32BE(opts.timestampUs >>> 0, o); o += 4;
  if (opts.withConfig) {
    b[o++] = XYRGB_TAGS.length / 2; // word count of descriptors
    b[o++] = CFG_ROUTING;
    b[o++] = opts.serviceId;
    b[o++] = SMOD_CONTINUOUS;
    for (const t of XYRGB_TAGS) { b.writeUInt16BE(t, o); o += 2; }
  }
  // sample chunk header: flags (SCM = 0) + 24-bit duration in microseconds
  const dur = Math.max(1, Math.min(0xffffff, Math.round(opts.durationUs)));
  b[o++] = 0; b[o++] = (dur >> 16) & 0xff; b[o++] = (dur >> 8) & 0xff; b[o++] = dur & 0xff;
  for (const p of opts.points) {
    b.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(p.x * 32767))), o); o += 2;
    b.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(p.y * 32767))), o); o += 2;
    b[o++] = p.blank ? 0 : Math.round(Math.max(0, Math.min(1, p.r)) * 255);
    b[o++] = p.blank ? 0 : Math.round(Math.max(0, Math.min(1, p.g)) * 255);
    b[o++] = p.blank ? 0 : Math.round(Math.max(0, Math.min(1, p.b)) * 255);
  }
  return b;
}

export function buildClosePacket(seq: number, channel: number, serviceId: number, timestampUs: number): Buffer {
  const msgLen = 8 + 4;
  const b = Buffer.alloc(4 + msgLen);
  buildPacketHeader(CMD.RT_CNLMSG, seq).copy(b, 0);
  b.writeUInt16BE(msgLen, 4);
  b.writeUInt16BE(0x8000 | 0x4000 | ((channel & 0x3f) << 8) | CHUNK_VOID, 6);
  b.writeUInt32BE(timestampUs >>> 0, 8);
  b[12] = 0; b[13] = CFG_CLOSE | CFG_ROUTING; b[14] = serviceId; b[15] = SMOD_CONTINUOUS;
  return b;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class IdnDevice implements DacDevice {
  readonly driver = 'idn' as const;
  readonly simulated = false;
  readonly maxPoints = 4095;
  readonly maxPps = 100000;
  readonly minPps = 1000;
  firmware = 'IDN';
  alive = true;
  lastSeen = Date.now();
  private seq = 0;
  private tsUs = 0;
  /** performance.now() (ms) at which the buffered stream runs out */
  private bufferedUntil = 0;
  private lastConfigAt = 0;
  private stopped = true;
  targetLatencyMs = 40;

  constructor(readonly key: string, public name: string, readonly busAddress: string, private host: string, private port: number, public serviceId: number, private sock: dgram.Socket) {
    this.firmware = `IDN service ${serviceId}`;
  }

  async open() { /* connectionless */ }

  async close() {
    await this.stop();
    this.alive = false;
  }

  private send(b: Buffer): Promise<void> {
    return new Promise((res, rej) => this.sock.send(b, this.port, this.host, (err) => (err ? rej(err) : res())));
  }

  async isReady(): Promise<boolean> {
    const ahead = this.bufferedUntil - performance.now();
    if (ahead <= this.targetLatencyMs) return true;
    await sleep(Math.max(1, Math.min(8, ahead - this.targetLatencyMs)));
    return false;
  }

  async writeFrame(points: LaserPoint[], pps: number, _opts: WriteOptions) {
    const rate = Math.max(this.minPps, Math.min(this.maxPps, pps));
    const now = performance.now();
    if (this.bufferedUntil < now) {
      // underrun or first frame: restart the timeline slightly in the future
      this.bufferedUntil = now + 5;
      this.tsUs = (this.tsUs + 0) >>> 0;
    }
    for (let i = 0; i < points.length; i += MAX_SAMPLES_PER_PACKET) {
      const chunk = points.slice(i, i + MAX_SAMPLES_PER_PACKET);
      const durUs = (chunk.length / rate) * 1e6;
      const withConfig = this.stopped || now - this.lastConfigAt > 200;
      if (withConfig) { this.lastConfigAt = now; this.stopped = false; }
      await this.send(buildWavePacket({ seq: this.seq++, channel: 0, serviceId: this.serviceId, timestampUs: this.tsUs, durationUs: durUs, points: chunk, withConfig }));
      this.tsUs = (this.tsUs + Math.round(durUs)) >>> 0;
      this.bufferedUntil += durUs / 1000;
    }
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.bufferedUntil = 0;
    try { await this.send(buildClosePacket(this.seq++, 0, this.serviceId, this.tsUs)); } catch { /* ignore */ }
  }

  async setShutter(open: boolean) {
    // IDN has no shutter channel; closing = closing the stream (receiver blanks)
    if (!open) await this.stop();
  }
}

export class IdnDriver implements DacDriver {
  readonly name = 'idn' as const;
  unavailableReason: string | null = null;
  enabled = false;
  /** additional unicast hosts to probe (for networks that block broadcast) */
  hosts: string[] = [];
  port = IDN_PORT;
  private sock: dgram.Socket | null = null;
  private devices = new Map<string, IdnDevice>();
  private pending = new Map<number, (msg: Buffer, rinfo: dgram.RemoteInfo) => void>();
  private scanSeq = 1;
  private responses: { msg: Buffer; rinfo: dgram.RemoteInfo }[] = [];

  private ensureSocket(): Promise<dgram.Socket> {
    if (this.sock) return Promise.resolve(this.sock);
    return new Promise((res, rej) => {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('message', (msg, rinfo) => {
        if (msg.length < 4) return;
        const seq = msg.readUInt16BE(2);
        const h = this.pending.get(seq);
        if (h) h(msg, rinfo);
        else if (msg[0] === CMD.SCAN_RESPONSE) this.responses.push({ msg, rinfo });
      });
      s.on('error', (e) => { log('error', 'idn', `IDN socket error: ${e.message}`); this.unavailableReason = e.message; });
      s.bind(0, () => { s.setBroadcast(true); this.sock = s; res(s); });
      s.once('error', rej);
    });
  }

  private broadcastAddresses(): string[] {
    const out = new Set<string>(['255.255.255.255']);
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
        out.add(ip.map((v, i) => (v & mask[i]) | (~mask[i] & 255)).join('.'));
      }
    }
    return [...out];
  }

  private request(cmd: number, host: string, timeoutMs = 300): Promise<Buffer | null> {
    return this.ensureSocket().then((s) => new Promise((res) => {
      const seq = (this.scanSeq = (this.scanSeq + 1) & 0xffff) || 1;
      const to = setTimeout(() => { this.pending.delete(seq); res(null); }, timeoutMs);
      this.pending.set(seq, (msg) => { clearTimeout(to); this.pending.delete(seq); res(msg); });
      s.send(buildPacketHeader(cmd, seq), this.port, host);
    }));
  }

  async scan(): Promise<DacDevice[]> {
    if (!this.enabled) {
      for (const d of this.devices.values()) { d.alive = false; void d.stop(); }
      this.devices.clear();
      return [];
    }
    let s: dgram.Socket;
    try { s = await this.ensureSocket(); } catch (e) { this.unavailableReason = (e as Error).message; return []; }
    this.responses = [];
    const seq = (this.scanSeq = (this.scanSeq + 1) & 0xffff) || 1;
    const req = buildPacketHeader(CMD.SCAN_REQUEST, seq);
    for (const addr of [...this.broadcastAddresses(), ...this.hosts]) s.send(req, this.port, addr, () => undefined);
    await sleep(250);
    const seen = new Set<string>();
    for (const { msg, rinfo } of this.responses) {
      const info = parseScanResponse(msg);
      if (!info) continue;
      const key = `idn:${info.unitId || rinfo.address}`;
      seen.add(key);
      const existing = this.devices.get(key);
      if (existing) { existing.lastSeen = Date.now(); continue; }
      let serviceId = 0;
      let label = info.hostName || rinfo.address;
      const map = await this.request(CMD.SERVICEMAP_REQUEST, rinfo.address);
      if (map) {
        const svc = parseServiceMap(map).find((x) => x.type === SERVICE_TYPE_LASER);
        if (svc) { serviceId = svc.serviceId; if (svc.name) label = `${label} / ${svc.name}`; }
      }
      const dev = new IdnDevice(key, label, `${rinfo.address}:${rinfo.port}`, rinfo.address, rinfo.port, serviceId, s);
      this.devices.set(key, dev);
      log('info', 'idn', `IDN device found: ${label} at ${rinfo.address} (service ${serviceId})`);
    }
    for (const [key, d] of this.devices) {
      if (!seen.has(key) && Date.now() - d.lastSeen > 6000) { d.alive = false; this.devices.delete(key); log('warn', 'idn', `IDN device ${d.name} no longer responding`); }
    }
    return [...this.devices.values()];
  }

  close() {
    for (const d of this.devices.values()) void d.stop();
    this.sock?.close();
    this.sock = null;
  }
}
