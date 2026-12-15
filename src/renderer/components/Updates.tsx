import { useEffect, useState } from 'react';
import { bridge, call } from '../lib/api';
import { useEngineStatus } from '../lib/engine';
import { useApp } from '../lib/store';
import { confirmDialog } from './ui';

interface UpdateState { status: 'disabled' | 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error'; version: string | null; notes: string | null; progress: number; error: string | null; checkedAt: number }

const onUpdate = (bridge as typeof bridge & { onUpdateStatus?: (fn: (s: UpdateState) => void) => () => void }).onUpdateStatus;

export function useUpdate(): UpdateState | null {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    void call<UpdateState>('update:status').then(setS).catch(() => undefined);
    return onUpdate?.((x) => setS(x));
  }, []);
  return s;
}

function useActions() {
  const { toast } = useApp();
  const st = useEngineStatus();
  const busy = !!st && (st.safety.armed || st.safety.emitting);
  return {
    busy,
    download: () => call('update:download').catch((e) => toast(`Download failed: ${(e as Error).message}`, 'error')),
    install: async () => {
      if (busy) { toast('Disarm output before installing an update', 'warn'); return; }
      if (await confirmDialog('Restart and install the update?', 'RazNet shuts down safely (engine stopped, DACs blanked, backup taken), installs the update and starts again.', { okLabel: 'Restart & install' })) await call('update:install');
    },
  };
}

export function UpdateBanner() {
  const u = useUpdate();
  const a = useActions();
  const [hidden, setHidden] = useState(false);
  if (!u || hidden || (u.status !== 'available' && u.status !== 'ready' && u.status !== 'downloading')) return null;
  return (
    <div className="banner info" style={{ margin: '10px 16px 0' }}>
      <span>{u.status === 'ready' ? `Update ${u.version} is ready to install.` : u.status === 'downloading' ? `Downloading update ${u.version}… ${Math.round(u.progress)}%` : `RazNet Laser Studio ${u.version} is available.`}</span>
      <span className="row right">
        {u.status === 'available' && <button className="btn sm primary" onClick={a.download}>Download</button>}
        {u.status === 'ready' && <button className="btn sm primary" disabled={a.busy} title={a.busy ? 'Disarm output first' : ''} onClick={a.install}>Restart & install</button>}
        <button className="btn sm" onClick={() => setHidden(true)}>Later</button>
      </span>
    </div>
  );
}

export function UpdateSettings() {
  const u = useUpdate();
  const a = useActions();
  const [checking, setChecking] = useState(false);
  if (!u) return null;
  return (
    <div className="col">
      {u.status === 'disabled' ? <div className="muted">Automatic updates are active in the installed application (not in development builds).</div> : (
        <>
          <div className="kv">
            <span>Status</span><span>{{ idle: 'Not checked yet', checking: 'Checking…', available: `Version ${u.version} available`, none: 'You have the latest version', downloading: `Downloading ${Math.round(u.progress)}%`, ready: `Version ${u.version} downloaded – ready to install`, error: `Error: ${u.error}`, disabled: '' }[u.status]}</span>
            <span>Last check</span><span>{u.checkedAt ? new Date(u.checkedAt).toLocaleString() : '–'}</span>
          </div>
          <div className="row">
            <button className="btn" disabled={checking} onClick={async () => { setChecking(true); try { await call('update:check'); } finally { setChecking(false); } }}>Check for updates</button>
            {u.status === 'available' && <button className="btn primary" onClick={a.download}>Download {u.version}</button>}
            {u.status === 'ready' && <button className="btn primary" disabled={a.busy} onClick={a.install}>Restart & install</button>}
          </div>
          {u.notes && <div className="log" style={{ maxHeight: 200 }} dangerouslySetInnerHTML={{ __html: u.notes.replace(/<script[\s\S]*?<\/script>/gi, '') }} />}
        </>
      )}
      <p className="muted small">Updates come from the project's GitHub Releases. Nothing is downloaded or installed without you, and installing is blocked while output is armed. RazNet checks every 6 hours while running.</p>
    </div>
  );
}
