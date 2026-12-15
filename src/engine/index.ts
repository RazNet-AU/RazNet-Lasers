// Laser engine process entry (Electron utilityProcess).
// Talks to the main process via process.parentPort and to the UI via a MessagePort
// handed over by main, so UI rendering never sits in the output path.

import type { EngineToMain, EngineToUi, MainToEngine, UiToEngine } from '../shared/protocol';
import { EngineCore } from './core';
import { ControlApi } from './api';
import { log, onLog, setLogDir } from './log';

interface PortLike {
  postMessage(m: unknown, transfer?: unknown[]): void;
  on(ev: 'message', fn: (e: { data: unknown; ports?: PortLike[] }) => void): void;
  on(ev: 'close', fn: () => void): void;
  start?(): void;
  close?(): void;
}

const parent = (process as unknown as { parentPort: PortLike }).parentPort;
const core = new EngineCore();
const api = new ControlApi(core);
core.apiStatus = () => api.status();
/** connected front-ends: 'ui' (main window) and 'media' (hidden media host) */
const clients = new Map<string, PortLike>();
const previewWanted = new Map<string, number>(); // client → fps (0 = off)

const toMain = (m: EngineToMain) => parent.postMessage(m);

onLog((entry) => {
  toMain({ t: 'log', entry });
});

function broadcast(m: EngineToUi) {
  for (const [name, port] of clients) {
    if (m.t === 'preview' && !previewWanted.get(name)) continue;
    try { port.postMessage(m); } catch { /* closed */ }
  }
}

function updatePreview() {
  const fps = Math.max(0, ...previewWanted.values());
  core.handle({ t: 'subscribePreview', on: fps > 0, fps: fps || 30 }, 'ui');
}

function attachClient(name: string, port: PortLike) {
  const old = clients.get(name);
  clients.set(name, port); // assign first so the old port's close event is recognised as stale
  try { old?.close?.(); } catch { /* ignore */ }
  previewWanted.set(name, 0);
  core.setUiSender((m) => broadcast(m));
  port.on('message', (e) => {
    const msg = e.data as UiToEngine;
    try {
      if (msg.t === 'subscribePreview') { previewWanted.set(name, msg.on ? msg.fps ?? 30 : 0); updatePreview(); return; }
      if (msg.t === 'heartbeat' && name !== 'ui') return; // only the operator UI counts for the UI watchdog
      core.handle(msg, 'ui');
    } catch (err) {
      log('error', 'engine', `${name} command failed: ${(err as Error).message}`);
    }
  });
  port.on('close', () => {
    if (clients.get(name) !== port) return;
    clients.delete(name); previewWanted.delete(name); updatePreview();
    if (!clients.size) core.setUiSender(null);
    log('warn', 'engine', `${name === 'ui' ? 'UI' : 'Media host'} disconnected – engine continues running`);
  });
  port.start?.();
  updatePreview();
  log('info', 'engine', `${name === 'ui' ? 'UI' : 'Media host'} connected`);
}

parent.on('message', (e) => {
  const m = e.data as MainToEngine | { t: 'uiPort'; client?: string };
  if (m.t === 'uiPort' && e.ports?.[0]) return attachClient((m as { client?: string }).client ?? 'ui', e.ports[0]);
  switch ((m as MainToEngine).t) {
    case 'init': {
      const i = m as Extract<MainToEngine, { t: 'init' }>;
      setLogDir(i.logDir);
      core.assets.dir = i.assetsDir;
      core.start();
      toMain({ t: 'ready' });
      break;
    }
    case 'config': {
      const c = m as Extract<MainToEngine, { t: 'config' }>;
      core.configure(c.projectors, c.dacConfigs, c.settings, c.presets);
      api.configure(c.settings);
      break;
    }
    case 'ping':
      core.mainPing();
      toMain({ t: 'pong', n: (m as { n: number }).n });
      break;
    case 'estop':
      core.emergencyStop((m as { reason: string }).reason);
      break;
    case 'uiGone': {
      const p = clients.get('ui');
      clients.delete('ui'); previewWanted.delete('ui'); updatePreview();
      try { p?.close?.(); } catch { /* ignore */ }
      if (!clients.size) core.setUiSender(null);
      break;
    }
    case 'shutdown':
      api.stop();
      void core.shutdown().finally(() => {
        toMain({ t: 'shutdownComplete' });
        setTimeout(() => process.exit(0), 50);
      });
      break;
  }
});

process.on('uncaughtException', (err) => {
  log('error', 'engine', `Uncaught exception: ${err.stack ?? err.message}`);
  core.emergencyStop(`Engine fault: ${err.message}`);
});
process.on('unhandledRejection', (err) => {
  log('error', 'engine', `Unhandled rejection: ${String((err as Error)?.stack ?? err)}`);
});
