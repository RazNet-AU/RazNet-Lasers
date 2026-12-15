// Client for the laser engine process (direct MessagePort; survives engine restarts).

import { useSyncExternalStore } from 'react';
import type { EngineStatus, EngineToUi, LogEntry, PreviewFrame, UiToEngine } from '../../shared/protocol';
import { bridge, call } from './api';
import { setMusicProvider } from '../../shared/beat';

type Fn<T> = (v: T) => void;

class EngineClient {
  private port: MessagePort | null = null;
  status: EngineStatus | null = null;
  lastStatusAt = 0;
  private statusL = new Set<() => void>();
  private previewL = new Set<Fn<PreviewFrame[]>>();
  private eventL = new Set<Fn<Extract<EngineToUi, { t: 'event' }>>>();
  logs: LogEntry[] = [];
  private logL = new Set<() => void>();
  latestPreview: PreviewFrame[] = [];
  private queue: UiToEngine[] = [];

  init() {
    window.addEventListener('message', (e) => {
      if (e.data === 'raznet-engine-port' && e.ports[0]) this.attach(e.ports[0]);
    });
    void call('engine:connect').catch(() => undefined);
    setInterval(() => this.send({ t: 'heartbeat' }), 500);
    bridge.onMainLog((entry) => this.addLogs([entry]));
    bridge.onGlobalEstop(() => this.emitLocal('fault', { message: 'Global E-STOP key pressed' }));
    // a stale status means the engine is not reachable
    setInterval(() => { if (this.status && Date.now() - this.lastStatusAt > 1500) { this.status = null; this.statusL.forEach((f) => f()); } }, 500);
  }

  private attach(port: MessagePort) {
    try { this.port?.close(); } catch { /* ignore */ }
    this.port = port;
    port.onmessage = (e) => this.onMessage(e.data as EngineToUi);
    port.start();
    this.send({ t: 'hello' });
    if (this.previewL.size) this.send({ t: 'subscribePreview', on: true, fps: 30 });
    for (const m of this.queue.splice(0)) this.send(m);
    this.reconnectL.forEach((f) => f());
  }

  private reconnectL = new Set<() => void>();
  onConnect(fn: () => void) { this.reconnectL.add(fn); return () => this.reconnectL.delete(fn); }

  private emitLocal(name: string, data: Record<string, unknown>) {
    const ev = { t: 'event', name, data } as Extract<EngineToUi, { t: 'event' }>;
    this.eventL.forEach((f) => f(ev));
  }

  private addLogs(entries: LogEntry[]) {
    this.logs.push(...entries);
    if (this.logs.length > 3000) this.logs.splice(0, this.logs.length - 3000);
    this.logL.forEach((f) => f());
  }

  private onMessage(m: EngineToUi) {
    switch (m.t) {
      case 'status':
        this.status = m;
        this.lastStatusAt = Date.now();
        this.statusL.forEach((f) => f());
        break;
      case 'preview':
        this.latestPreview = m.frames;
        this.previewL.forEach((f) => f(m.frames));
        break;
      case 'log': {
        const known = new Set(this.logs.map((l) => `${l.ts}${l.msg}`));
        this.addLogs(m.entries.filter((l) => !known.has(`${l.ts}${l.msg}`)));
        break;
      }
      case 'event':
        this.eventL.forEach((f) => f(m));
        break;
    }
  }

  get connected() { return !!this.port && !!this.status; }

  send(m: UiToEngine) {
    if (!this.port) { if (m.t !== 'heartbeat' && m.t !== 'hello') this.queue.push(m); return; }
    try { this.port.postMessage(m); } catch { /* port closed */ }
  }

  /** E-stop uses both the engine port and the main process path for redundancy. */
  estop(reason: string) {
    this.send({ t: 'estop', reason });
    try { bridge.estop(reason); } catch { /* ignore */ }
  }

  subscribeStatus = (fn: () => void) => { this.statusL.add(fn); return () => { this.statusL.delete(fn); }; };
  getStatus = () => this.status;

  onPreview(fn: Fn<PreviewFrame[]>) {
    this.previewL.add(fn);
    if (this.previewL.size === 1) this.send({ t: 'subscribePreview', on: true, fps: 30 });
    return () => {
      this.previewL.delete(fn);
      if (!this.previewL.size) this.send({ t: 'subscribePreview', on: false });
    };
  }

  onEvent(fn: Fn<Extract<EngineToUi, { t: 'event' }>>) { this.eventL.add(fn); return () => { this.eventL.delete(fn); }; }
  subscribeLogs = (fn: () => void) => { this.logL.add(fn); return () => { this.logL.delete(fn); }; };
}

export const engine = new EngineClient();

// previews (cue editor, library, effects page) follow the engine's music clock
setMusicProvider(() => {
  const s = engine.status;
  if (!s) return { bpm: 120, beat: (performance.now() / 1000) * 2, level: 0.5, bass: 0.5 };
  return { bpm: s.beat.bpm, beat: s.beat.beat + ((Date.now() - s.ts) / 1000) * (s.beat.bpm / 60), level: s.beat.level, bass: s.beat.bass };
});

export function useEngineStatus(): EngineStatus | null {
  return useSyncExternalStore(engine.subscribeStatus, engine.getStatus);
}

let logVersion = 0;
engine.subscribeLogs(() => { logVersion++; });
export function useEngineLogs(): LogEntry[] {
  useSyncExternalStore(engine.subscribeLogs, () => logVersion);
  return engine.logs;
}

/** Interpolated show-clock time for smooth playheads (status arrives at 20 Hz). */
export function clockNow(): number {
  const s = engine.status;
  if (!s) return 0;
  if (!s.clock.running) return s.clock.time;
  return s.clock.time + (Date.now() - s.ts) / 1000;
}
