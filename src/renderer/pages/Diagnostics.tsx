import { useEffect, useState } from 'react';
import type { LogEntry } from '../../shared/protocol';
import { call } from '../lib/api';
import { engine, useEngineLogs, useEngineStatus } from '../lib/engine';
import { getMidiState } from '../lib/control';
import { audio } from '../lib/audio';
import { useApp } from '../lib/store';
import { confirmDialog } from '../components/ui';

export function DiagnosticsPage() {
  const st = useEngineStatus();
  const logs = useEngineLogs();
  const { toast } = useApp();
  const [level, setLevel] = useState<'all' | 'warn' | 'error'>('all');
  const [src, setSrc] = useState('');
  const [mainLogs, setMainLogs] = useState<LogEntry[]>([]);
  useEffect(() => { void call<LogEntry[]>('logs:main').then(setMainLogs); engine.send({ t: 'getLog' }); }, []);
  const all = [...logs, ...mainLogs.filter((m) => !logs.some((l) => l.ts === m.ts && l.msg === m.msg))].sort((a, b) => a.ts - b.ts);
  const filtered = all.filter((l) => (level === 'all' || (level === 'warn' ? l.level !== 'info' && l.level !== 'debug' : l.level === 'error')) && (!src || l.source === src)).slice(-800);
  const sources = [...new Set(all.map((l) => l.source))].sort();
  return (
    <div className="page noscroll">
      <div className="page-head">
        <h1>Diagnostics</h1>
        <button className="btn" onClick={async () => { const f = await call<string | null>('logs:export'); if (f) toast(`Diagnostics written to ${f}`, 'ok'); }}>Export diagnostics…</button>
        <button className="btn" onClick={() => engine.send({ t: 'scanDacs' })}>Rescan DACs</button>
        <button className="btn danger" onClick={async () => { if (await confirmDialog('Restart the laser engine?', 'All output stops and is disarmed. Use this only to recover from a fault.', { danger: true, okLabel: 'Restart engine' })) await call('engine:restart'); }}>Restart engine</button>
      </div>
      <div className="grid g4" style={{ marginBottom: 12 }}>
        <div className="panel"><h3>Engine</h3><div className="kv small">
          <span>Status</span><span>{st ? 'online' : <b className="danger-text">OFFLINE</b>}</span>
          <span>Uptime</span><span>{st?.stats.uptimeSec ?? 0}s</span>
          <span>Memory</span><span>{st?.stats.memMb ?? 0} MB</span>
          <span>Tick</span><span>{st?.stats.tickMs} ms (max {st?.stats.maxTickMs})</span>
          <span>Frame render</span><span>{st?.stats.renderMs} ms</span>
        </div></div>
        <div className="panel"><h3>Safety</h3><div className="kv small">
          <span>Armed</span><span>{st?.safety.armed ? 'yes' : 'no'}</span>
          <span>E-stop</span><span>{st?.safety.estop ? st.safety.estopReason : 'no'}</span>
          <span>Faults</span><span className={st?.safety.faults.length ? 'danger-text' : ''}>{st?.safety.faults.join('; ') || 'none'}</span>
          <span>Recent events</span><span>{st?.safety.events.slice(-3).join('; ') || 'none'}</span>
        </div></div>
        <div className="panel"><h3>Output</h3><div className="kv small">
          {st?.dacs.map((d) => [<span key={d.key + 'a'}>{d.name}</span>, <span key={d.key + 'b'}>{d.state} · {d.fps} fps · {d.usbErrors} err</span>])}
          {!st?.dacs.length && <><span>DACs</span><span>none</span></>}
        </div></div>
        <div className="panel"><h3>Inputs</h3><div className="kv small">
          <span>Clock</span><span>{st?.clock.source} · {st?.clock.sync}</span>
          <span>Media host</span><span>{audio.hostConnected ? 'running' : 'NOT RESPONDING'}</span>
          <span>Audio</span><span>{audio.error ?? (audio.info ? `${audio.duration.toFixed(1)}s loaded` : 'none')}</span>
          <span>MIDI</span><span>{getMidiState().error ?? `${getMidiState().open.length}/${getMidiState().inputs.length} inputs open`}</span>
          <span>API clients</span><span>{st?.stats.apiClients ?? 0}</span>
        </div></div>
      </div>
      <div className="row" style={{ marginBottom: 6 }}>
        <select value={level} onChange={(e) => setLevel(e.target.value as typeof level)}><option value="all">All levels</option><option value="warn">Warnings & errors</option><option value="error">Errors</option></select>
        <select value={src} onChange={(e) => setSrc(e.target.value)}><option value="">All sources</option>{sources.map((s) => <option key={s}>{s}</option>)}</select>
        <span className="muted small">{filtered.length} entries</span>
      </div>
      <div className="log" style={{ flex: 1, minHeight: 0 }}>
        {filtered.map((l, i) => <div key={i} className={l.level}>{new Date(l.ts).toLocaleTimeString()} [{l.level.toUpperCase()}] {l.source}: {l.msg}</div>)}
      </div>
    </div>
  );
}
