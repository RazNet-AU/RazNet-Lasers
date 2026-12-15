// DMX output over Art-Net: cue-linked channel levels (faded with the cue) plus live faders
// (haze, fog, house lights…), merged highest-takes-precedence and sent at 30 Hz.

import dgram from 'node:dgram';
import { buildArtDmx } from './artnet';
import { log } from './log';

export interface DmxLevel { channel: number; value: number }

/** HTP merge of fader levels and active-cue levels scaled by each cue's intensity. Pure – tested. */
export function mergeDmx(faders: DmxLevel[], cues: { levels: DmxLevel[]; intensity: number }[]): Uint8Array {
  const u = new Uint8Array(512);
  const put = (ch: number, v: number) => {
    if (ch < 1 || ch > 512) return;
    const val = Math.max(0, Math.min(255, Math.round(v)));
    if (val > u[ch - 1]) u[ch - 1] = val;
  };
  for (const f of faders) put(f.channel, f.value);
  for (const c of cues) for (const l of c.levels) put(l.channel, l.value * Math.max(0, Math.min(1, c.intensity)));
  return u;
}

export class DmxOutput {
  private sock: dgram.Socket | null = null;
  private seq = 0;
  host = '255.255.255.255';
  universe = 0;
  enabled = false;
  packets = 0;
  error: string | null = null;
  last: Uint8Array = new Uint8Array(512);

  configure(enabled: boolean, host: string, universe: number) {
    this.host = host || '255.255.255.255';
    this.universe = universe & 0x7fff;
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) { try { this.sock?.close(); } catch { /* ignore */ } this.sock = null; return; }
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (e) => { this.error = e.message; log('error', 'dmx', `Art-Net output error: ${e.message}`); });
    s.bind(0, () => { try { s.setBroadcast(true); } catch { /* ignore */ } });
    this.sock = s;
    log('info', 'dmx', `Art-Net DMX output to ${this.host}, universe ${this.universe}`);
  }

  send(data: Uint8Array) {
    if (!this.enabled || !this.sock) return;
    this.last = data;
    this.seq = (this.seq % 255) + 1;
    this.sock.send(buildArtDmx(this.universe, data, this.seq), 6454, this.host, (err) => { if (err) this.error = err.message; else { this.packets++; this.error = null; } });
  }

  stop() { this.configure(false, this.host, this.universe); }
}
