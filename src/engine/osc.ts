// OSC input (UDP): lets QLab, TouchOSC, Companion, consoles and show controllers drive
// RazNet. Like the HTTP API it can trigger cues, transport, blackout, tempo and E-STOP,
// but it can never arm output.
//
// Address map (the /raznet prefix is optional):
//   /go  /next  /prev                    /stopall [fadeMs]   /fadeout   /pause   /resume
//   /cue/<id or name>[/go|/stop|/release] (arg 1 = press, 0 = release for flash cues)
//   /cue  <id or name>                   /bank/<bank#>/<slot#>
//   /blackout [0|1] (no arg = toggle)    /master <0..1>      /speed <0..4>
//   /tap   /bpm <n>   /beat/resync       /timeline/play|pause|stop   /timeline/seek <sec>
//   /estop

import dgram from 'node:dgram';
import type { OscMessage } from '../shared/osc';
import { parseOsc } from '../shared/osc';
import type { UiToEngine } from '../shared/protocol';
import type { Cue, Show } from '../shared/types';
import { log } from './log';

export interface OscTarget {
  cues: Map<string, Cue>;
  show: Show | null;
  blackout: boolean;
  defaultFadeMs: number;
}

const num = (a: unknown, d = 0) => (typeof a === 'number' ? a : typeof a === 'boolean' ? (a ? 1 : 0) : typeof a === 'string' && a !== '' && !Number.isNaN(+a) ? +a : d);

/** Maps one OSC message to engine commands. Pure – unit tested. */
export function oscToCommands(m: OscMessage, target: OscTarget): UiToEngine[] {
  const parts = m.address.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  if (parts[0]?.toLowerCase() === 'raznet') parts.shift();
  const head = (parts[0] ?? '').toLowerCase();
  const a0 = m.args[0];
  // buttons send 1 on press and 0 on release; plain triggers ignore the release
  const pressed = m.args.length === 0 || num(a0, 1) > 0.5;
  const findCue = (key: string) => {
    if (target.cues.has(key)) return key;
    const k = key.toLowerCase();
    for (const c of target.cues.values()) if (c.name.toLowerCase() === k) return c.id;
    return null;
  };
  switch (head) {
    case 'go': case 'next': return pressed ? [{ t: 'seqStep', dir: 1 }] : [];
    case 'prev': case 'previous': return pressed ? [{ t: 'seqStep', dir: -1 }] : [];
    case 'stopall': return pressed ? [{ t: 'stopAll', fadeMs: m.args.length && typeof a0 === 'number' && a0 > 1 ? a0 : 0 }] : [];
    case 'fadeout': return pressed ? [{ t: 'stopAll', fadeMs: target.defaultFadeMs }] : [];
    case 'pause': return pressed ? [{ t: 'pause' }] : [];
    case 'resume': return pressed ? [{ t: 'resume' }] : [];
    case 'estop': return pressed ? [{ t: 'estop', reason: 'OSC E-STOP' }] : [];
    case 'tap': return pressed ? [{ t: 'beatTap' }] : [];
    case 'bpm': return m.args.length ? [{ t: 'beatSet', bpm: num(a0, 120) }] : [];
    case 'beat': return (parts[1] ?? '').toLowerCase() === 'resync' && pressed ? [{ t: 'beatResync' }] : [];
    case 'master': return m.args.length ? [{ t: 'master', intensity: Math.max(0, Math.min(1, num(a0))) }] : [];
    case 'speed': return m.args.length ? [{ t: 'masterSpeed', speed: Math.max(0, Math.min(4, num(a0, 1))) }] : [];
    case 'blackout': return [{ t: 'blackout', on: m.args.length ? num(a0) > 0.5 : !target.blackout }];
    case 'timeline': {
      const cmd = (parts[1] ?? '').toLowerCase();
      if (cmd === 'seek') return [{ t: 'clock', cmd: 'seek', time: Math.max(0, num(a0)) }];
      if ((cmd === 'play' || cmd === 'pause' || cmd === 'stop') && pressed) return [{ t: 'clock', cmd }];
      return [];
    }
    case 'bank': {
      const bank = target.show?.banks[Math.round(num(parts[1], 1)) - 1];
      const id = bank?.slots[Math.round(num(parts[2], 1)) - 1];
      if (!id) return [];
      return pressed ? [{ t: 'cueGo', cueId: id, source: 'osc' }] : [{ t: 'cueRelease', cueId: id }];
    }
    case 'cue': {
      const key = parts[1] ?? (typeof a0 === 'string' ? a0 : '');
      const id = key ? findCue(key) : null;
      if (!id) return [];
      const action = (parts[2] ?? '').toLowerCase();
      const press = parts[1] ? pressed : true;
      if (action === 'stop') return press ? [{ t: 'cueStop', cueId: id }] : [];
      if (action === 'release') return [{ t: 'cueRelease', cueId: id }];
      return press ? [{ t: 'cueGo', cueId: id, source: 'osc' }] : [{ t: 'cueRelease', cueId: id }];
    }
  }
  return [];
}

export class OscInput {
  private sock: dgram.Socket | null = null;
  private key = '';
  packets = 0;
  lastAddress = '';
  lastAt = 0;
  error: string | null = null;
  onMessage: ((m: OscMessage, from: string) => void) | null = null;

  configure(enabled: boolean, port: number, bind = '0.0.0.0') {
    const key = enabled ? `${bind}:${port}` : '';
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (!enabled) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (e) => { this.error = e.message; log('error', 'osc', `OSC socket error: ${e.message}`); });
    s.on('message', (buf, rinfo) => {
      for (const m of parseOsc(new Uint8Array(buf))) {
        this.packets++; this.lastAddress = m.address; this.lastAt = Date.now();
        this.onMessage?.(m, rinfo.address);
      }
    });
    s.bind(port, bind, () => { this.error = null; log('info', 'osc', `OSC input listening on UDP ${port}`); });
    this.sock = s;
  }

  status() {
    return { listening: !!this.sock && !this.error, error: this.error, packets: this.packets, lastAddress: this.lastAddress, lastAgoMs: this.lastAt ? Date.now() - this.lastAt : -1 };
  }

  stop() {
    try { this.sock?.close(); } catch { /* ignore */ }
    this.sock = null;
    this.key = '';
  }
}
