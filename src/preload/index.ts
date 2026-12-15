// Context-isolated bridge. Exposes a narrow, typed API; no Node access in the renderer.

import { contextBridge, ipcRenderer, webUtils } from 'electron';

ipcRenderer.on('engine-port', (e) => {
  // forward the MessagePort to the page so the UI talks to the engine directly
  window.postMessage('raznet-engine-port', '*', e.ports);
});

const on = (ch: string) => (fn: (data: unknown) => void) => {
  const l = (_e: unknown, d: unknown) => fn(d);
  ipcRenderer.on(ch, l);
  return () => ipcRenderer.removeListener(ch, l);
};

contextBridge.exposeInMainWorld('raznet', {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  log: (level: string, source: string, msg: string) => ipcRenderer.send('log', level, source, msg),
  estop: (reason: string) => ipcRenderer.send('estop', reason),
  getPathForFile: (f: File) => webUtils.getPathForFile(f),
  onMainLog: on('main-log'),
  onEngineRestarted: on('engine-restarted'),
  onGlobalEstop: on('global-estop'),
  onUpdateStatus: on('update-status'),
  // media host link (UI ⇄ main ⇄ hidden media host)
  sendMedia: (cmd: unknown) => ipcRenderer.send('media-cmd', cmd),
  onMediaState: on('media-state'),
  onMediaCmd: on('media-cmd'),
  publishMedia: (state: unknown) => ipcRenderer.send('media-state', state),
});
