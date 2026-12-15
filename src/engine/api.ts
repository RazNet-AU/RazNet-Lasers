// Remote-control API (HTTP + WebSocket, disabled by default) and the phone/tablet remote page.
//
// * Local only (127.0.0.1) unless "Allow phones & tablets on the network" is enabled; then it
//   listens on all interfaces and every non-local request needs the PIN.
// * For safety, remote clients can NEVER arm output, reset an E-stop or enable DACs. They can
//   trigger cues, transport, master / speed, tempo, blackout and E-STOP.

import http from 'node:http';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import type { UiToEngine } from '../shared/protocol';
import type { AppSettings } from '../shared/types';
import type { EngineCore } from './core';
import { REMOTE_PAGE } from './remotePage';
import { log } from './log';

export const ALLOWED: UiToEngine['t'][] = ['cueGo', 'cueStop', 'cueRelease', 'stopAll', 'pause', 'resume', 'blackout', 'estop', 'seqStep', 'master', 'masterSpeed', 'clock', 'beatTap', 'beatResync', 'beatSet', 'beatNudge'];

const isLoopback = (addr: string | undefined) => !addr || addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

/** constant-time-ish PIN comparison */
function pinOk(given: string | null | undefined, pin: string): boolean {
  if (!pin) return false;
  const g = String(given ?? '');
  let diff = g.length ^ pin.length;
  for (let i = 0; i < Math.max(g.length, pin.length); i++) diff |= (g.charCodeAt(i) || 0) ^ (pin.charCodeAt(i) || 0);
  return diff === 0;
}

export function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}/`);
  return out;
}

export class ControlApi {
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private key = '';
  private timer: NodeJS.Timeout | null = null;
  private pin = '';
  lan = false;
  port = 0;
  failedAuth = 0;

  constructor(private core: EngineCore) {}

  configure(s: Pick<AppSettings, 'apiEnabled' | 'apiPort'> & { apiLan?: boolean; apiPin?: string }) {
    const newPin = s.apiPin ?? '';
    if (newPin !== this.pin) {
      // a new PIN revokes every remote that connected with the old one
      for (const c of this.wss?.clients ?? []) { try { c.terminate(); } catch { /* ignore */ } }
    }
    this.pin = newPin;
    const key = s.apiEnabled ? `${s.apiPort}|${s.apiLan ? 'lan' : 'local'}` : '';
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (s.apiEnabled) this.start(s.apiPort, !!s.apiLan && !!this.pin);
  }

  private dispatch(m: UiToEngine): string | null {
    if (!ALLOWED.includes(m.t)) return `command "${m.t}" not permitted over the remote API`;
    this.core.handle(m, 'api');
    return null;
  }

  private authorised(req: http.IncomingMessage, url: URL): boolean {
    if (isLoopback(req.socket.remoteAddress)) return true;
    const cookie = /(?:^|;\s*)raznet_pin=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const ok = pinOk(url.searchParams.get('pin') ?? (req.headers['x-raznet-pin'] as string | undefined) ?? (cookie ? decodeURIComponent(cookie) : null), this.pin);
    if (!ok) this.failedAuth++;
    return ok;
  }

  private showInfo() {
    const show = this.core.scene.show;
    if (!show) return { name: null, banks: [] };
    const cues = this.core.scene.cues;
    return {
      name: show.name,
      banks: show.banks.map((b) => ({
        name: b.name, rows: b.rows, cols: b.cols,
        slots: b.slots.map((id) => { const c = id ? cues.get(id) : undefined; return c ? { id: c.id, name: c.name, color: c.color, mode: c.triggerMode } : null; }),
      })),
    };
  }

  private route(method: string, url: URL): { status: number; body: unknown } {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api') return { status: 404, body: { error: 'not found' } };
    const [, a, b, c, d] = parts;
    const ok = { status: 200, body: { ok: true } };
    try {
      if (a === 'status') return { status: 200, body: this.core.status() };
      if (a === 'show') return { status: 200, body: this.showInfo() };
      if (a === 'cues') return { status: 200, body: [...this.core.scene.cues.values()].map((q) => ({ id: q.id, name: q.name, category: q.category })) };
      if (method !== 'POST' && method !== 'GET') return { status: 405, body: { error: 'method' } };
      if (a === 'cue' && b && c === 'go') { this.dispatch({ t: 'cueGo', cueId: decodeURIComponent(b), source: 'api' }); return ok; }
      if (a === 'cue' && b && c === 'stop') { this.dispatch({ t: 'cueStop', cueId: decodeURIComponent(b) }); return ok; }
      if (a === 'cue' && b && c === 'release') { this.dispatch({ t: 'cueRelease', cueId: decodeURIComponent(b) }); return ok; }
      if (a === 'bank' && b && c && d === 'go') {
        const bank = this.core.scene.show?.banks[+b - 1];
        const id = bank?.slots[+c - 1];
        if (!id) return { status: 404, body: { error: 'empty slot' } };
        this.dispatch({ t: 'cueGo', cueId: id, source: 'api' });
        return ok;
      }
      if (a === 'next') { this.dispatch({ t: 'seqStep', dir: 1 }); return ok; }
      if (a === 'prev') { this.dispatch({ t: 'seqStep', dir: -1 }); return ok; }
      if (a === 'stopall') { this.dispatch({ t: 'stopAll', fadeMs: Number(url.searchParams.get('fade') ?? 0) }); return ok; }
      if (a === 'pause') { this.dispatch({ t: 'pause' }); return ok; }
      if (a === 'resume') { this.dispatch({ t: 'resume' }); return ok; }
      if (a === 'blackout') { this.dispatch({ t: 'blackout', on: b !== 'off' }); return ok; }
      if (a === 'estop') { this.dispatch({ t: 'estop', reason: 'Remote API emergency stop' }); return ok; }
      if (a === 'tap') { this.dispatch({ t: 'beatTap' }); return ok; }
      if (a === 'timeline' && b && ['play', 'pause', 'stop'].includes(b)) { this.dispatch({ t: 'clock', cmd: b as 'play' }); return ok; }
    } catch (e) {
      return { status: 500, body: { error: (e as Error).message } };
    }
    return { status: 404, body: { error: 'unknown endpoint' } };
  }

  private start(port: number, lan: boolean) {
    this.port = port;
    this.lan = lan;
    this.server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://localhost:${port}`);
      if (url.pathname === '/' || url.pathname === '/remote') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
        res.end(REMOTE_PAGE); // the page itself holds no data; it asks for the PIN, then every call is checked
        return;
      }
      if (!this.authorised(req, url)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'PIN required' }));
        return;
      }
      const r = this.route(req.method ?? 'GET', url);
      res.writeHead(r.status, { 'content-type': 'application/json', 'access-control-allow-origin': lan ? 'null' : '*' });
      res.end(JSON.stringify(r.body));
    });
    this.wss = new WebSocketServer({
      server: this.server,
      path: '/ws',
      verifyClient: (info, cb) => {
        const url = new URL(info.req.url ?? '/', `http://localhost:${port}`);
        cb(this.authorised(info.req, url), 401, 'PIN required');
      },
    });
    this.wss.on('connection', (ws: WebSocket) => {
      this.core.apiClients++;
      ws.send(JSON.stringify({ t: 'show', ...this.showInfo() }));
      ws.on('message', (raw) => {
        try {
          const m = JSON.parse(String(raw)) as UiToEngine | { t: 'getShow' };
          if (m.t === 'getShow') { ws.send(JSON.stringify({ t: 'show', ...this.showInfo() })); return; }
          const err = this.dispatch(m as UiToEngine);
          if (err) ws.send(JSON.stringify({ t: 'error', error: err }));
        } catch { ws.send(JSON.stringify({ t: 'error', error: 'invalid JSON' })); }
      });
      ws.on('close', () => { this.core.apiClients--; });
    });
    this.server.on('error', (e) => log('error', 'api', `Remote API failed: ${e.message}`));
    const host = lan ? '0.0.0.0' : '127.0.0.1';
    this.server.listen(port, host, () => log('info', 'api', lan ? `Remote control + phone remote on ${lanUrls(port).join(', ') || `port ${port}`} (PIN protected)` : `Remote control API on http://127.0.0.1:${port}/`));
    let lastShow = '';
    this.timer = setInterval(() => {
      if (!this.wss?.clients.size) return;
      const s = JSON.stringify(this.core.status());
      const showKey = `${this.core.scene.show?.id}|${this.core.scene.show?.updated ?? ''}|${this.core.scene.cues.size}`;
      const showMsg = showKey !== lastShow ? JSON.stringify({ t: 'show', ...this.showInfo() }) : null;
      lastShow = showKey;
      for (const c of this.wss.clients) if (c.readyState === 1) { c.send(s); if (showMsg) c.send(showMsg); }
    }, 250);
  }

  status() {
    return { enabled: !!this.server, port: this.port, lan: this.lan, urls: this.server ? (this.lan ? lanUrls(this.port) : [`http://127.0.0.1:${this.port}/`]) : [], failedAuth: this.failedAuth };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const c of this.wss?.clients ?? []) { try { c.terminate(); } catch { /* ignore */ } }
    this.wss?.close();
    this.server?.close();
    if (this.server) log('info', 'api', 'Remote control API stopped');
    this.server = null;
    this.wss = null;
    this.port = 0;
  }
}
