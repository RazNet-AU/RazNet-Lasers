// Auto-update from GitHub Releases (electron-updater). Nothing is downloaded or installed
// without the operator: the UI shows "update available", the operator downloads it, and it
// is installed through the normal safe shutdown (engine stopped, DACs blanked) – never mid-show.

import type { BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

export interface UpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error';
  version: string | null;
  notes: string | null;
  progress: number;
  error: string | null;
  checkedAt: number;
}

export const updateState: UpdateState = { status: 'idle', version: null, notes: null, progress: 0, error: null, checkedAt: 0 };

type Log = (level: 'info' | 'warn' | 'error', source: string, msg: string) => void;

export function initUpdater(getWin: () => BrowserWindow | null, log: Log, enabled: boolean) {
  const emit = () => getWin()?.webContents.send('update-status', { ...updateState });
  if (!enabled) { updateState.status = 'disabled'; return; }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = { info: (m: unknown) => log('info', 'update', String(m)), warn: (m: unknown) => log('warn', 'update', String(m)), error: (m: unknown) => log('error', 'update', String(m)), debug: () => undefined };
  autoUpdater.on('checking-for-update', () => { updateState.status = 'checking'; emit(); });
  autoUpdater.on('update-available', (info) => {
    updateState.status = 'available'; updateState.version = info.version;
    updateState.notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : null;
    updateState.checkedAt = Date.now(); emit();
    log('info', 'update', `Update available: ${info.version}`);
  });
  autoUpdater.on('update-not-available', () => { updateState.status = 'none'; updateState.checkedAt = Date.now(); emit(); });
  autoUpdater.on('download-progress', (p) => { updateState.status = 'downloading'; updateState.progress = p.percent; emit(); });
  autoUpdater.on('update-downloaded', (info) => { updateState.status = 'ready'; updateState.version = info.version; updateState.progress = 100; emit(); log('info', 'update', `Update ${info.version} downloaded – installs on restart`); });
  autoUpdater.on('error', (e) => {
    const msg = e?.message ?? String(e);
    // a release published without updater metadata (e.g. made by hand) just means "nothing to update to"
    if (/latest\.yml|404/i.test(msg)) { updateState.status = 'none'; updateState.error = null; updateState.checkedAt = Date.now(); emit(); return; }
    updateState.status = 'error'; updateState.error = msg; emit();
  });
  const check = () => autoUpdater.checkForUpdates().catch((e: Error) => { updateState.status = 'error'; updateState.error = e.message; emit(); });
  setTimeout(check, 15000);
  setInterval(check, 6 * 3600 * 1000);
}

export const updaterActions = {
  check: () => autoUpdater.checkForUpdates(),
  download: () => autoUpdater.downloadUpdate(),
  install: () => autoUpdater.quitAndInstall(false, true),
};
