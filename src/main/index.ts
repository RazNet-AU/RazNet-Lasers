// Electron main process: window management, engine supervision, persistence, file I/O.

import { app, BrowserWindow, dialog, globalShortcut, ipcMain, MessageChannelMain, session, shell, utilityProcess, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, Cue, DacConfig, Preset, Projector, Show, Animation, AssetMeta } from '../shared/types';
import type { EngineToMain, LogEntry, MainToEngine } from '../shared/protocol';
import { defaultSettings } from '../shared/defaults';
import { Store, TABLES, type Table } from './db';
import { Assets, createBackup, cuesForShow, exportIldaMany, exportPackage, importAudio, importPackage, listBackups, makeDirs, readAudio, restoreBackup, type Dirs, type ImportConflict } from './storage';
import { writeIlda } from '../shared/ilda';
import type { LaserPoint } from '../shared/types';
import { seedExamples } from './examples';
import { initUpdater, updateState, updaterActions } from './updater';

const isDev = !app.isPackaged;
let win: BrowserWindow | null = null;
let mediaWin: BrowserWindow | null = null;
let lastMediaConfig: unknown = null;
let engine: UtilityProcess | null = null;
let engineReady = false;
let engineRestarts = 0;
let quitting = false;
let skipFlush = false;
let pingN = 0;
let lastPong = Date.now();
const store = new Store();
let dirs: Dirs;
let assets: Assets;
const mainLog: LogEntry[] = [];
let mainLogFile = '';

function logMain(level: LogEntry['level'], source: string, msg: string) {
  const e: LogEntry = { ts: Date.now(), level, source, msg };
  mainLog.push(e);
  if (mainLog.length > 3000) mainLog.splice(0, 1000);
  try { fs.appendFileSync(mainLogFile, `${new Date(e.ts).toISOString()} [${level.toUpperCase()}] ${source}: ${msg}\n`); } catch { /* ignore */ }
  win?.webContents.send('main-log', e);
}

function settings(): AppSettings {
  return store.getSettings<AppSettings>(defaultSettings());
}

function sendEngine(m: MainToEngine | { t: 'uiPort'; client?: string }, ports?: Electron.MessagePortMain[]) {
  if (!engine) return;
  try { engine.postMessage(m, ports); } catch (e) { logMain('error', 'main', `engine post failed: ${(e as Error).message}`); }
}

function pushConfig() {
  sendEngine({
    t: 'config',
    projectors: store.list<Projector>('projectors'),
    dacConfigs: store.list<DacConfig>('dacs'),
    settings: settings(),
    presets: store.list<Preset>('presets'),
  });
}

function connectClient(client: 'ui' | 'media') {
  const target = client === 'ui' ? win : mediaWin;
  if (!engine || !engineReady || !target || target.isDestroyed()) return;
  const { port1, port2 } = new MessageChannelMain();
  sendEngine({ t: 'uiPort', client }, [port1]);
  target.webContents.postMessage('engine-port', null, [port2]);
}

function connectUi() {
  connectClient('ui');
  connectClient('media');
}

/** Hidden media host: audio playback + LTC in/out, isolated from the operator UI. */
function createMediaHost() {
  mediaWin = new BrowserWindow({
    show: false,
    width: 300,
    height: 200,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  mediaWin.loadFile(path.join(__dirname, 'renderer', 'media.html'));
  mediaWin.webContents.on('did-finish-load', () => {
    if (lastMediaConfig) mediaWin?.webContents.send('media-cmd', lastMediaConfig);
    mediaWin?.webContents.send('media-cmd', { t: 'hello' });
  });
  mediaWin.webContents.on('render-process-gone', (_e, d) => {
    logMain('error', 'media', `Media host crashed (${d.reason}); restarting`);
    setTimeout(() => mediaWin?.reload(), 500);
  });
}

// ---------------------------------------------------------------- engine supervision

function startEngine() {
  const entry = path.join(__dirname, 'engine.js');
  engineReady = false;
  engine = utilityProcess.fork(entry, [], { serviceName: 'RazNet Laser Engine', stdio: 'pipe' });
  engine.stdout?.on('data', (d) => isDev && process.stdout.write(`[engine] ${d}`));
  engine.stderr?.on('data', (d) => {
    const text = String(d).trim();
    // RtMidi prints this on every port scan when no MIDI device is connected – not an error
    if (!text || /no MIDI (input|output) devices currently available/i.test(text)) return;
    logMain('error', 'engine', text);
  });
  engine.on('message', (m: EngineToMain) => {
    switch (m.t) {
      case 'ready':
        engineReady = true;
        lastPong = Date.now();
        pushConfig();
        connectUi();
        break;
      case 'pong': lastPong = Date.now(); break;
      case 'log': break; // engine writes its own log file; UI receives entries directly
    }
  });
  engine.on('exit', (code) => {
    const wasReady = engineReady;
    engineReady = false;
    engine = null;
    if (quitting) return;
    engineRestarts++;
    logMain('error', 'supervisor', `Laser engine exited unexpectedly (code ${code}). Restarting – output will be DISARMED.`);
    win?.webContents.send('engine-restarted', { code, restarts: engineRestarts });
    setTimeout(startEngine, wasReady ? 300 : 2000);
  });
  sendEngine({ t: 'init', assetsDir: dirs.graphics, logDir: dirs.logs });
}

setInterval(() => {
  if (!engine || !engineReady) return;
  sendEngine({ t: 'ping', n: ++pingN });
  if (Date.now() - lastPong > 3000) {
    logMain('error', 'supervisor', 'Laser engine not responding for 3 s – terminating and restarting (output disarmed)');
    lastPong = Date.now();
    try { engine.kill(); } catch { /* ignore */ }
  }
}, 500);

// ---------------------------------------------------------------- window

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b0d12',
    title: 'RazNet Laser Studio',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.on('render-process-gone', (_e, d) => {
    logMain('error', 'main', `UI renderer crashed (${d.reason}); engine keeps running. Reloading UI.`);
    sendEngine({ t: 'uiGone' });
    setTimeout(() => win?.reload(), 500);
  });
  // touch screens: no accidental pinch-zoom of the operator UI
  win.webContents.on('did-finish-load', () => { void win?.webContents.setVisualZoomLevelLimits(1, 1); });
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    void safeQuit();
  });
}

let installUpdateOnQuit = false;

async function safeQuit() {
  quitting = true;
  logMain('info', 'main', 'Safe shutdown requested');
  if (engine) {
    const eng = engine;
    await new Promise<void>((resolve) => {
      const to = setTimeout(() => { try { eng.kill(); } catch { /* ignore */ } resolve(); }, 2500);
      eng.on('message', (m: EngineToMain) => { if (m.t === 'shutdownComplete') { clearTimeout(to); resolve(); } });
      eng.on('exit', () => { clearTimeout(to); resolve(); });
      sendEngine({ t: 'shutdown' });
    });
  }
  if (!skipFlush) {
    try {
      const s = settings();
      if (s.autoBackupOnExit) createBackup(dirs, store, s.backupsToKeep, 'auto');
    } catch (e) { logMain('error', 'backup', `Auto backup failed: ${(e as Error).message}`); }
    try { store.close(); } catch { /* ignore */ }
  }
  globalShortcut.unregisterAll();
  mediaWin?.destroy();
  win?.destroy();
  if (installUpdateOnQuit) { updaterActions.install(); return; }
  app.quit();
}

// ---------------------------------------------------------------- IPC

function handle<T extends unknown[], R>(ch: string, fn: (...a: T) => R | Promise<R>) {
  ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...(args as T)) }; }
    catch (e) { logMain('error', 'ipc', `${ch}: ${(e as Error).message}`); return { ok: false, error: (e as Error).message }; }
  });
}

function checkTable(t: string): Table {
  if (!TABLES.includes(t as Table)) throw new Error(`unknown table ${t}`);
  return t as Table;
}

function registerIpc() {
  handle('app:info', () => ({ version: app.getVersion(), dirs, dev: isDev, platform: process.platform, electron: process.versions.electron, engineRestarts, db: store.stats() }));
  ipcMain.handle('engine:connect', (e) => {
    connectClient(mediaWin && e.sender === mediaWin.webContents ? 'media' : 'ui');
    return { ok: true, value: true };
  });
  ipcMain.on('media-cmd', (_e, cmd: { t: string }) => {
    if (cmd?.t === 'config') lastMediaConfig = cmd;
    if (mediaWin && !mediaWin.isDestroyed()) mediaWin.webContents.send('media-cmd', cmd);
  });
  ipcMain.on('media-state', (_e, state: unknown) => { if (win && !win.isDestroyed()) win.webContents.send('media-state', state); });
  handle('engine:restart', () => { if (engine) engine.kill(); return true; });

  handle('db:list', (t: string) => store.list(checkTable(t)));
  handle('db:get', (t: string, id: string) => store.get(checkTable(t), id));
  handle('db:put', (t: string, obj: { id: string }) => { const tb = checkTable(t); store.put(tb, obj); if (tb === 'projectors' || tb === 'dacs' || tb === 'presets') pushConfig(); return true; });
  handle('db:delete', (t: string, id: string) => { const tb = checkTable(t); store.remove(tb, id); if (tb === 'projectors' || tb === 'dacs' || tb === 'presets') pushConfig(); return true; });
  handle('db:vacuum', () => { store.vacuum(); return store.stats(); });
  handle('settings:get', () => store.getSettings<Record<string, unknown>>(defaultSettings() as unknown as Record<string, unknown>));
  handle('settings:set', (partial: Record<string, unknown>) => { store.setSettings(partial); pushConfig(); return true; });

  handle('asset:list', () => store.list<AssetMeta>('assets'));
  handle('asset:load', (id: string) => assets.load(id));
  handle('asset:save', (anim: Animation, meta?: Partial<AssetMeta>) => assets.save(anim, meta));
  handle('asset:meta', (meta: AssetMeta) => { store.put('assets', meta as unknown as { id: string }); return true; });
  handle('asset:delete', (id: string) => { assets.remove(id); return true; });
  handle('asset:importIlda', async (paths?: string[]) => {
    let files = paths;
    if (!files?.length) {
      const r = await dialog.showOpenDialog(win!, { title: 'Import ILDA files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'ILDA', extensions: ['ild', 'ilda'] }, { name: 'All files', extensions: ['*'] }] });
      if (r.canceled) return [];
      files = r.filePaths;
    }
    return files.map((f) => {
      try { const res = assets.importIlda(f); logMain('info', 'ilda', `Imported ${path.basename(f)}: ${res.meta.frameCount} frames`); return { ok: true, ...res }; }
      catch (e) { return { ok: false, file: f, error: (e as Error).message }; }
    });
  });
  handle('asset:exportIlda', async (id: string, format: 0 | 1 | 4 | 5 = 5) => {
    const a = assets.load(id);
    const r = await dialog.showSaveDialog(win!, { title: 'Export ILDA', defaultPath: path.join(dirs.ilda, `${(a?.name ?? 'export').replace(/[^\w-]+/g, '_')}.ild`), filters: [{ name: 'ILDA', extensions: ['ild'] }] });
    if (r.canceled || !r.filePath) return null;
    assets.exportIlda(id, r.filePath, format);
    return r.filePath;
  });

  handle('audio:import', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Import audio', properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return importAudio(dirs, r.filePaths[0]);
  });
  handle('audio:read', (file: string) => readAudio(dirs, file));
  handle('audio:list', () => fs.readdirSync(dirs.audio).filter((f) => /\.(wav|mp3|flac|ogg|m4a|aac)$/i.test(f)));

  handle('show:export', async (showId: string) => {
    const show = store.get<Show>('shows', showId);
    if (!show) throw new Error('show not found');
    const r = await dialog.showSaveDialog(win!, { title: 'Export show', defaultPath: path.join(dirs.shows, `${show.name.replace(/[^\w-]+/g, '_')}.rzshow`), filters: [{ name: 'RazNet Show', extensions: ['rzshow'] }] });
    if (r.canceled || !r.filePath) return null;
    const manifest = exportPackage(r.filePath, 'show', dirs, store, assets, { show, cues: cuesForShow(show, store.list<Cue>('cues')) }, app.getVersion());
    return { file: r.filePath, manifest };
  });
  handle('cues:export', async (ids: string[]) => {
    const cues = store.list<Cue>('cues').filter((c) => ids.includes(c.id));
    const r = await dialog.showSaveDialog(win!, { title: 'Export cues', defaultPath: path.join(dirs.cues, 'cues.rzcues'), filters: [{ name: 'RazNet Cues', extensions: ['rzcues'] }] });
    if (r.canceled || !r.filePath) return null;
    return { file: r.filePath, manifest: exportPackage(r.filePath, 'cues', dirs, store, assets, { cues }, app.getVersion()) };
  });
  handle('package:import', async (conflict: ImportConflict = 'replace') => {
    const r = await dialog.showOpenDialog(win!, { title: 'Import show, cues or pattern pack', properties: ['openFile'], defaultPath: dirs.shows, filters: [{ name: 'RazNet packages', extensions: ['rzshow', 'rzcues', 'rzpack'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const res = importPackage(r.filePaths[0], dirs, store, assets, conflict);
    logMain('info', 'import', `Imported ${path.basename(r.filePaths[0])}: ${res.cues.length} cues, ${res.assetCount} assets, ${res.presets.length} presets`);
    pushConfig();
    return res;
  });

  // one import button for everything: ILDA files and RazNet packages, multi-select
  handle('library:import', async (conflict: ImportConflict = 'replace', paths?: string[]) => {
    let files = paths;
    if (!files?.length) {
      const r = await dialog.showOpenDialog(win!, {
        title: 'Import patterns, animations, cues or shows', properties: ['openFile', 'multiSelections'], defaultPath: dirs.presets,
        filters: [{ name: 'All supported', extensions: ['ild', 'ilda', 'rzpack', 'rzcues', 'rzshow'] }, { name: 'ILDA', extensions: ['ild', 'ilda'] }, { name: 'RazNet packages', extensions: ['rzpack', 'rzcues', 'rzshow'] }],
      });
      if (r.canceled) return [];
      files = r.filePaths;
    }
    const results = files.map((f) => {
      try {
        if (/\.(ild|ilda)$/i.test(f)) { const x = assets.importIlda(f); return { ok: true, file: path.basename(f), kind: 'ilda', assets: 1, cues: 0, presets: 0, shows: 0, warnings: x.warnings }; }
        const x = importPackage(f, dirs, store, assets, conflict);
        return { ok: true, file: path.basename(f), kind: x.manifest.format, assets: x.assetCount, cues: x.cues.length, presets: x.presets.length, shows: x.show ? 1 : 0, warnings: x.manifest.missing.map((m) => `missing ${m}`) };
      } catch (e) { return { ok: false, file: path.basename(f), error: (e as Error).message }; }
    });
    logMain('info', 'import', `Library import: ${results.filter((r) => r.ok).length}/${results.length} file(s)`);
    pushConfig();
    return results;
  });

  handle('pack:export', async (pack: { name: string; cues: Cue[]; assetIds?: string[]; presetIds?: string[] }) => {
    const r = await dialog.showSaveDialog(win!, { title: 'Export pattern pack', defaultPath: path.join(dirs.presets, `${pack.name.replace(/[^\w-]+/g, '_') || 'pack'}.rzpack`), filters: [{ name: 'RazNet pattern pack', extensions: ['rzpack'] }] });
    if (r.canceled || !r.filePath) return null;
    const presets = store.list<Preset>('presets').filter((p) => pack.presetIds?.includes(p.id));
    const manifest = exportPackage(r.filePath, 'pack', dirs, store, assets, { cues: pack.cues, assetIds: pack.assetIds, presets, name: pack.name }, app.getVersion());
    logMain('info', 'export', `Pattern pack written: ${r.filePath}`);
    return { file: r.filePath, manifest };
  });

  handle('ilda:exportMany', async (ids: string[], format: 0 | 1 | 4 | 5 = 5) => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose a folder for the ILDA files', defaultPath: dirs.ilda, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return exportIldaMany(assets, ids, r.filePaths[0], format);
  });

  /** writes frames rendered in the UI (baked cue / pattern) straight to an ILDA file */
  handle('ilda:exportFrames', async (frames: LaserPoint[][], name: string, format: 0 | 1 | 4 | 5 = 5) => {
    const r = await dialog.showSaveDialog(win!, { title: 'Export pattern as ILDA', defaultPath: path.join(dirs.ilda, `${name.replace(/[^\w-]+/g, '_') || 'pattern'}.ild`), filters: [{ name: 'ILDA', extensions: ['ild'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, writeIlda(frames, { format, name: name.slice(0, 8) }));
    return r.filePath;
  });

  handle('backup:create', () => createBackup(dirs, store, settings().backupsToKeep, 'manual'));
  handle('backup:list', () => listBackups(dirs));
  handle('backup:restore', async (name?: string) => {
    let file = name ? path.join(dirs.backups, path.basename(name)) : '';
    if (!file) {
      const r = await dialog.showOpenDialog(win!, { title: 'Restore backup', defaultPath: dirs.backups, properties: ['openFile'], filters: [{ name: 'RazNet backup', extensions: ['rzbak'] }] });
      if (r.canceled || !r.filePaths[0]) return false;
      file = r.filePaths[0];
    }
    createBackup(dirs, store, settings().backupsToKeep + 1, 'pre-restore');
    restoreBackup(dirs, file);
    skipFlush = true; // never overwrite the restored database with the in-memory one
    logMain('warn', 'backup', `Restored ${path.basename(file)} – restarting`);
    app.relaunch();
    await safeQuit();
    return true;
  });
  handle('shell:openPath', (p: string) => shell.openPath(p));
  handle('update:status', () => ({ ...updateState }));
  handle('update:check', async () => { if (updateState.status !== 'disabled') await updaterActions.check(); return { ...updateState }; });
  handle('update:download', async () => { await updaterActions.download(); return true; });
  // installs through the normal safe shutdown (engine stopped, DACs blanked, backup taken)
  handle('update:install', async () => { if (updateState.status !== 'ready') throw new Error('No downloaded update'); installUpdateOnQuit = true; await safeQuit(); return true; });
  handle('report:save', (name: string, markdown: string) => {
    const dir = path.join(dirs.projects, 'Commissioning');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name.replace(/[^\w .-]+/g, '_').slice(0, 100)}.md`);
    fs.writeFileSync(file, markdown);
    return file;
  });
  handle('window:fullscreen', (on: boolean) => { win?.setFullScreen(!!on); return win?.isFullScreen() ?? false; });
  handle('logs:main', () => mainLog.slice(-1000));
  handle('logs:readEngineFile', () => { try { const t = fs.readFileSync(path.join(dirs.logs, 'engine.log'), 'utf8'); return t.slice(-200000); } catch { return ''; } });
  handle('logs:export', async () => {
    const r = await dialog.showSaveDialog(win!, { title: 'Export diagnostics', defaultPath: `raznet-diagnostics-${Date.now()}.txt` });
    if (r.canceled || !r.filePath) return null;
    let engineLog = '';
    try { engineLog = fs.readFileSync(path.join(dirs.logs, 'engine.log'), 'utf8').slice(-500000); } catch { /* none */ }
    let mainFile = '';
    try { mainFile = fs.readFileSync(mainLogFile, 'utf8').slice(-500000); } catch { /* none */ }
    fs.writeFileSync(r.filePath, `RazNet Laser Studio ${app.getVersion()} diagnostics\n${new Date().toISOString()}\nElectron ${process.versions.electron} / ${process.platform} ${process.arch}\n\n== main.log ==\n${mainFile}\n\n== engine.log ==\n${engineLog}`);
    return r.filePath;
  });
  ipcMain.on('log', (_e, level: LogEntry['level'], source: string, msg: string) => logMain(level, source, msg));
  ipcMain.on('estop', (_e, reason: string) => sendEngine({ t: 'estop', reason }));
}

// ---------------------------------------------------------------- startup

app.whenReady().then(async () => {
  const root = process.env.RAZNET_DATA_DIR || path.join(app.getPath('documents'), 'RazNet Laser Studio');
  dirs = makeDirs(root);
  mainLogFile = path.join(dirs.logs, 'main.log');
  try { if (fs.existsSync(mainLogFile) && fs.statSync(mainLogFile).size > 5 * 1024 * 1024) fs.renameSync(mainLogFile, mainLogFile + '.1'); } catch { /* ignore */ }
  logMain('info', 'main', `RazNet Laser Studio ${app.getVersion()} starting (data: ${root})`);

  const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');
  await store.open(path.join(dirs.config, 'raznet.db'), wasm);
  assets = new Assets(dirs, store);
  if (store.isEmpty()) {
    logMain('info', 'main', 'First run: creating example project');
    seedExamples(store, assets, dirs);
  }

  // audio input (LTC) and output device selection; MIDI is handled natively in the engine
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['media', 'audioCapture', 'speaker-selection'].includes(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ['media', 'audioCapture', 'speaker-selection'].includes(permission));

  registerIpc();
  startEngine();
  createWindow();
  createMediaHost();
  initUpdater(() => win, logMain, app.isPackaged && !process.env.RAZNET_NO_UPDATE);

  // System-wide emergency stop (works even when the window is not focused)
  const ok = globalShortcut.register('Pause', () => { sendEngine({ t: 'estop', reason: 'Global E-STOP key (Pause)' }); win?.webContents.send('global-estop'); });
  if (!ok) logMain('warn', 'main', 'Could not register global E-STOP key (Pause)');
});

app.on('window-all-closed', () => { if (!quitting) void safeQuit(); });
process.on('uncaughtException', (e) => {
  logMain('error', 'main', `Uncaught: ${e.stack ?? e.message}`);
  sendEngine({ t: 'estop', reason: `Main process fault: ${e.message}` });
});
