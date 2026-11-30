// Local remote-control API (HTTP + WebSocket on 127.0.0.1 only, disabled by default).
// Lets Stream Deck (via Companion / "Website"/"API" actions), show controllers and scripts
// trigger cues. For safety, remote clients can NEVER arm output, reset an E-stop or
// change DAC enable state – they can only trigger cues, blackout and E-stop.

import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { UiToEngine } from '../shared/protocol';
import type { EngineCore } from './core';
import { log } from './log';

const ALLOWED: UiToEngine['t'][] = ['cueGo', 'cueStop', 'cueRelease', 'stopAll', 'pause', 'resume', 'blackout', 'estop', 'seqStep', 'master', 'clock'];

export class ControlApi {
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private port = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(private core: EngineCore) {}

  configure(enabled: boolean, port: number) {
    if (!enabled) return this.stop();
    if (this.server && this.port === port) return;
    this.stop();
    this.start(port);
  }

  private dispatch(m: UiToEngine): string | null {
    if (!ALLOWED.includes(m.t)) return `command "${m.t}" not permitted over the remote API`;
    if (m.t === 'master') (m as { intensity: number }).intensity = Math.min(this.core.master, (m as { intensity: number }).intensity); // remote may only lower
    this.core.handle(m, 'api');
    return null;
  }

  private route(method: string, url: URL): { status: number; body: unknown } {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api') return { status: 404, body: { error: 'not found' } };
    const [, a, b, c, d] = parts;
    const ok = { status: 200, body: { ok: true } };
    try {
      if (a === 'status') return { status: 200, body: this.core.status() };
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
      if (a === 'timeline' && b && ['play', 'pause', 'stop'].includes(b)) { this.dispatch({ t: 'clock', cmd: b as 'play' }); return ok; }
    } catch (e) {
      return { status: 500, body: { error: (e as Error).message } };
    }
    return { status: 404, body: { error: 'unknown endpoint' } };
  }

  private start(port: number) {
    this.port = port;
    this.server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const r = this.route(req.method ?? 'GET', url);
      res.writeHead(r.status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(r.body));
    });
    this.wss = new WebSocketServer({ server: this.server, path: '/ws' });
    this.wss.on('connection', (ws: WebSocket) => {
      this.core.apiClients++;
      ws.on('message', (raw) => {
        try {
          const m = JSON.parse(String(raw)) as UiToEngine;
          const err = this.dispatch(m);
          if (err) ws.send(JSON.stringify({ t: 'error', error: err }));
        } catch { ws.send(JSON.stringify({ t: 'error', error: 'invalid JSON' })); }
      });
      ws.on('close', () => { this.core.apiClients--; });
    });
    this.server.on('error', (e) => log('error', 'api', `Remote API failed: ${e.message}`));
    this.server.listen(port, '127.0.0.1', () => log('info', 'api', `Remote control API listening on http://127.0.0.1:${port}/api`));
    this.timer = setInterval(() => {
      if (!this.wss?.clients.size) return;
      const s = JSON.stringify(this.core.status());
      for (const c of this.wss.clients) if (c.readyState === 1) c.send(s);
    }, 250);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.wss?.close();
    this.server?.close();
    if (this.server) log('info', 'api', 'Remote control API stopped');
    this.server = null;
    this.wss = null;
    this.port = 0;
  }
}
