// Art-Net 4 input (UDP 6454): receives ArtDmx for the configured universe and answers
// ArtPoll so lighting consoles discover RazNet as a node. Runs in the engine process.

import dgram from 'node:dgram';
import os from 'node:os';
import { log } from './log';

export const ARTNET_PORT = 6454;
const ID = Buffer.from('Art-Net\0', 'latin1');
export const OP_POLL = 0x2000;
export const OP_POLL_REPLY = 0x2100;
export const OP_DMX = 0x5000;

export function opCode(buf: Buffer): number | null {
  if (buf.length < 10 || !buf.subarray(0, 8).equals(ID)) return null;
  return buf.readUInt16LE(8);
}

export interface ArtDmx { portAddress: number; sequence: number; physical: number; data: Uint8Array }

export function parseArtDmx(buf: Buffer): ArtDmx | null {
  if (opCode(buf) !== OP_DMX || buf.length < 18) return null;
  const subUni = buf[14], net = buf[15] & 0x7f;
  const len = Math.min(512, buf.readUInt16BE(16), buf.length - 18);
  return { portAddress: (net << 8) | subUni, sequence: buf[12], physical: buf[13], data: new Uint8Array(buf.subarray(18, 18 + len)) };
}

/** Builds an ArtDmx packet (used by tests and diagnostics). */
export function buildArtDmx(portAddress: number, data: ArrayLike<number>, sequence = 0): Buffer {
  const len = Math.max(2, Math.min(512, data.length + (data.length % 2)));
  const b = Buffer.alloc(18 + len);
  ID.copy(b, 0);
  b.writeUInt16LE(OP_DMX, 8);
  b.writeUInt16BE(14, 10);
  b[12] = sequence; b[13] = 0;
  b[14] = portAddress & 0xff; b[15] = (portAddress >> 8) & 0x7f;
  b.writeUInt16BE(len, 16);
  for (let i = 0; i < data.length && i < 512; i++) b[18 + i] = data[i];
  return b;
}

export function buildArtPollReply(o: { ip: string; mac?: string; portAddress: number; shortName: string; longName: string; report: string }): Buffer {
  const b = Buffer.alloc(239);
  ID.copy(b, 0);
  b.writeUInt16LE(OP_POLL_REPLY, 8);
  o.ip.split('.').forEach((v, i) => { b[10 + i] = +v & 255; });
  b.writeUInt16LE(ARTNET_PORT, 14);
  b.writeUInt16BE(1, 16); // firmware version
  b[18] = (o.portAddress >> 8) & 0x7f; // NetSwitch
  b[19] = (o.portAddress >> 4) & 0x0f; // SubSwitch
  b.writeUInt16BE(0x00ff, 20); // OEM: unknown
  b[22] = 0; // UBEA
  b[23] = 0xd0; // Status1: indicators normal, port-address programmed by network
  b.writeUInt16LE(0x0000, 24); // ESTA manufacturer (unregistered)
  b.write(o.shortName.slice(0, 17), 26, 'latin1');
  b.write(o.longName.slice(0, 63), 44, 'latin1');
  b.write(o.report.slice(0, 63), 108, 'latin1');
  b.writeUInt16BE(1, 172); // NumPorts
  b[174] = 0x80; // PortTypes[0]: can output DMX512 from the Art-Net network (we consume it)
  b[182] = 0x80; // GoodOutput[0]: data being received
  b[190] = o.portAddress & 0x0f; // SwOut[0]
  b[200] = 0x00; // Style: StNode
  if (o.mac) o.mac.split(':').forEach((v, i) => { if (i < 6) b[201 + i] = parseInt(v, 16) || 0; });
  o.ip.split('.').forEach((v, i) => { b[207 + i] = +v & 255; }); // BindIp
  b[211] = 1; // BindIndex
  b[212] = 0x08; // Status2: supports 15-bit port addresses
  return b;
}

export interface ArtnetStatus {
  listening: boolean;
  error: string | null;
  packets: number;
  lastPacketAgoMs: number;
  sources: string[];
  polls: number;
}

export class ArtnetReceiver {
  private sock: dgram.Socket | null = null;
  private key = '';
  universe = 0;
  data = new Uint8Array(512);
  lastPacketAt = 0;
  packets = 0;
  polls = 0;
  error: string | null = null;
  private sources = new Map<string, number>();
  onData: (() => void) | null = null;
  /** universe we transmit ourselves: packets for it from this machine are our own echo */
  ignoreOwnUniverse = -1;
  private localIps = new Set<string>(['127.0.0.1']);

  configure(enabled: boolean, universe: number, bindAddress: string, port = ARTNET_PORT) {
    this.universe = universe & 0x7fff;
    const key = enabled ? `${bindAddress}:${port}` : '';
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (!enabled) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (e) => { this.error = e.message; log('error', 'artnet', `Art-Net socket error: ${e.message}`); });
    s.on('message', (msg, rinfo) => this.handle(msg, rinfo));
    s.bind(port, bindAddress || '0.0.0.0', () => {
      try { s.setBroadcast(true); } catch { /* ignore */ }
      this.error = null;
      log('info', 'artnet', `Art-Net input listening on ${bindAddress || '0.0.0.0'}:${port}, universe ${this.universe}`);
    });
    this.sock = s;
    for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4') this.localIps.add(a.address);
  }

  private localAddressFor(remote: string): { ip: string; mac?: string } {
    const r = remote.split('.').map(Number);
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const ip = a.address.split('.').map(Number), m = a.netmask.split('.').map(Number);
        if (ip.every((v, i) => (v & m[i]) === (r[i] & m[i]))) return { ip: a.address, mac: a.mac };
      }
    }
    return { ip: '127.0.0.1' };
  }

  private handle(msg: Buffer, rinfo: dgram.RemoteInfo) {
    const op = opCode(msg);
    if (op === OP_DMX) {
      const d = parseArtDmx(msg);
      if (!d || d.portAddress !== this.universe) return;
      if (d.portAddress === this.ignoreOwnUniverse && this.localIps.has(rinfo.address)) return; // feedback guard
      this.data = new Uint8Array(512);
      this.data.set(d.data);
      this.lastPacketAt = Date.now();
      this.packets++;
      this.sources.set(rinfo.address, Date.now());
      this.onData?.();
    } else if (op === OP_POLL) {
      this.polls++;
      const local = this.localAddressFor(rinfo.address);
      const reply = buildArtPollReply({
        ...local, portAddress: this.universe, shortName: 'RazNet Laser',
        longName: 'RazNet Laser Studio - laser show controller', report: `#0001 [${String(this.packets % 10000).padStart(4, '0')}] RazNet OK`,
      });
      this.sock?.send(reply, ARTNET_PORT, rinfo.address);
    }
  }

  status(): ArtnetStatus {
    const now = Date.now();
    for (const [ip, t] of this.sources) if (now - t > 10000) this.sources.delete(ip);
    return { listening: !!this.sock && !this.error, error: this.error, packets: this.packets, lastPacketAgoMs: this.lastPacketAt ? now - this.lastPacketAt : -1, sources: [...this.sources.keys()], polls: this.polls };
  }

  stop() {
    try { this.sock?.close(); } catch { /* ignore */ }
    this.sock = null;
    this.key = '';
  }
}
