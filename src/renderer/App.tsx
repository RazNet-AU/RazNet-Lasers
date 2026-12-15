import { useEffect, useState } from 'react';
import { useApp, useActiveShow, undoLabel, redoLabel, withoutHistory, type Page } from './lib/store';
import { engine, useEngineStatus } from './lib/engine';
import { bridge } from './lib/api';
import { setTransportShow, setMediaSettings } from './lib/audio';
import { SafetyBar } from './components/SafetyBar';
import { DialogHost, ErrorBoundary, Toasts } from './components/ui';
import { cueThumbnail } from './components/CueEditor';
import { loadAnimation } from './lib/store';
import { renderThumbnail } from './lib/render';
import { frameToPoints } from '../shared/frames';
import { FirstRun } from './pages/FirstRun';
import { Dashboard } from './pages/Dashboard';
import { LivePage } from './pages/Live';
import { TimecodePage } from './pages/Timecode';
import { TimelinePage } from './pages/Timeline';
import { FrameEditorPage } from './pages/FrameEditor';
import { EffectsPage } from './pages/Effects';
import { CueLibraryPage } from './pages/CueLibrary';
import { LibraryPage } from './pages/Library';
import { PlaylistsPage } from './pages/Playlists';
import { LaserSetupPage } from './pages/LaserSetup';
import { DacPage } from './pages/Dacs';
import { SettingsPage } from './pages/Settings';
import { DiagnosticsPage } from './pages/Diagnostics';
import { TouchLive } from './pages/TouchLive';
import { UpdateBanner } from './components/Updates';
import { ensureThumbnails } from './lib/patterns';

const NAV: { id: Page; label: string; ico: string; sep?: boolean }[] = [
  { id: 'dashboard', label: 'Dashboard', ico: '◫' },
  { id: 'live', label: 'Live Show', ico: '▶' },
  { id: 'timecode', label: 'Timecode', ico: '⏱' },
  { id: 'timeline', label: 'Timeline Editor', ico: '☰' },
  { id: 'editor', label: 'Frame Editor', ico: '✎', sep: true },
  { id: 'effects', label: 'Effects', ico: '✺' },
  { id: 'cues', label: 'Cue Library', ico: '▦' },
  { id: 'library', label: 'Asset Library', ico: '❏' },
  { id: 'playlists', label: 'Playlists', ico: '≡' },
  { id: 'setup', label: 'Laser Setup', ico: '⌖', sep: true },
  { id: 'dacs', label: 'DAC Management', ico: '⇄' },
  { id: 'settings', label: 'Settings', ico: '⚙' },
  { id: 'diagnostics', label: 'Diagnostics', ico: '⚠' },
];

export function App() {
  const { ready, page, setPage, settings, toast } = useApp();
  const show = useActiveShow();
  const status = useEngineStatus();
  const [restartNote, setRestartNote] = useState<string | null>(null);

  useEffect(() => { setTransportShow(show); }, [show?.id, show?.audio?.file, show?.audio?.offsetSec, JSON.stringify(show?.timecode)]);
  useEffect(() => { setMediaSettings(settings); }, [settings]);

  // global undo / redo (the timeline and frame editor have their own finer-grained history)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useApp.getState();
      if (st.page === 'timeline' || st.page === 'editor') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); void st.undo().then((l) => l && toast(`Undone: ${l}`)); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); void st.redo().then((l) => l && toast(`Redone: ${l}`)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toast]);
  useApp((s) => s.historyVersion);

  // generate missing cue / asset thumbnails once the project is loaded
  useEffect(() => { if (ready) void ensureThumbnails(); }, [ready]);

  useEffect(() => {
    const off1 = bridge.onEngineRestarted((d) => setRestartNote(`The laser engine restarted (exit code ${d.code}). Output has been DISARMED for safety. Check Diagnostics, then re-arm when ready.`));
    const off2 = engine.onEvent((ev) => {
      if (ev.name === 'fault') toast(String(ev.data.message), 'warn');
      if (ev.name === 'estop') toast(`EMERGENCY STOP: ${String(ev.data.reason)}`, 'error');
    });
    return () => { off1(); off2(); };
  }, [toast]);

  if (!ready) return <div className="empty-state" style={{ paddingTop: 120 }}>Loading RazNet Laser Studio…</div>;

  if (settings.touchMode) {
    return (
      <div className="app touch">
        <SafetyBar />
        {status?.safety.estop && <div className="banner danger" style={{ margin: '8px 10px 0' }}><b>EMERGENCY STOP ACTIVE</b> – {status.safety.estopReason}. Press “Reset E-Stop”, then re-arm.</div>}
        <ErrorBoundary name="touch"><TouchLive /></ErrorBoundary>
        {!settings.firstRunComplete && <FirstRun />}
        <DialogHost />
        <Toasts />
      </div>
    );
  }

  return (
    <div className="app">
      <SafetyBar />
      <div className="body">
        <nav className="nav">
          {NAV.map((n) => (
            <div key={n.id}>
              {n.sep && <div className="sep" />}
              <button className={page === n.id ? 'active' : ''} onClick={() => setPage(n.id)}><span className="ico">{n.ico}</span>{n.label}</button>
            </div>
          ))}
          <div style={{ flex: 1 }} />
          {page !== 'timeline' && page !== 'editor' && (
            <div className="row nowrap" style={{ padding: '4px 6px', gap: 4 }}>
              <button className="btn sm grow" disabled={!undoLabel()} title={undoLabel() ? `Undo ${undoLabel()} (Ctrl+Z)` : 'Nothing to undo'} onClick={() => void useApp.getState().undo().then((l) => l && toast(`Undone: ${l}`))}>↶ Undo</button>
              <button className="btn sm grow" disabled={!redoLabel()} title={redoLabel() ? `Redo ${redoLabel()} (Ctrl+Y)` : 'Nothing to redo'} onClick={() => void useApp.getState().redo().then((l) => l && toast(`Redone: ${l}`))}>↷ Redo</button>
            </div>
          )}
          <div className="small dim" style={{ padding: '6px 10px' }}>
            {status ? <><span className={`dot ${status.safety.estop ? 'danger' : status.safety.armed ? 'warn' : 'ok'}`} /> Engine {status.stats.tickMs.toFixed(1)} ms</> : <><span className="dot danger" /> Engine offline</>}
          </div>
        </nav>
        <main className="main">
          <UpdateBanner />
          {restartNote && <div className="banner danger" style={{ margin: '10px 16px 0' }}>{restartNote}<button className="btn sm right" onClick={() => setRestartNote(null)}>Dismiss</button></div>}
          {status?.safety.estop && <div className="banner danger" style={{ margin: '10px 16px 0' }}><b>EMERGENCY STOP ACTIVE</b> – {status.safety.estopReason}. All output stopped. Resolve the cause, then press “Reset E-Stop” and re-arm.</div>}
          <ErrorBoundary key={page} name={page}>
          {page === 'dashboard' && <Dashboard />}
          {page === 'live' && <LivePage />}
          {page === 'timecode' && <TimecodePage />}
          {page === 'timeline' && <TimelinePage />}
          {page === 'editor' && <FrameEditorPage />}
          {page === 'effects' && <EffectsPage />}
          {page === 'cues' && <CueLibraryPage />}
          {page === 'library' && <LibraryPage />}
          {page === 'playlists' && <PlaylistsPage />}
          {page === 'setup' && <LaserSetupPage />}
          {page === 'dacs' && <DacPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'diagnostics' && <DiagnosticsPage />}
          </ErrorBoundary>
        </main>
      </div>
      {!settings.firstRunComplete && <FirstRun />}
      <DialogHost />
      <Toasts />
    </div>
  );
}
