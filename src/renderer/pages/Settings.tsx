import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AppSettings, Hotkeys, TimecodeFps } from '../../shared/types';
import { TC_RATES } from '../../shared/timecode';
import { useApp } from '../lib/store';
import { call } from '../lib/api';
import { MidiLearnButton } from '../components/PlaybackControls';
import { OVERLAY_PARAM_LABELS, type OverlayParam } from '../../shared/overlay';
import { ACTION_LABELS, bindingLabel, captureNextKey, getMidiState, keyLabel, midiLearn, onMidi, type GlobalAction } from '../lib/control';
import { Check, Field, NumberInput, Select, Slider, Tabs, confirmDialog } from '../components/ui';
import { ArtnetPanel } from '../components/ArtnetPanel';
import { ControlIOPanel } from '../components/ControlIO';
import { RemoteSettings } from '../components/RemoteSettings';
import { UpdateSettings } from '../components/Updates';

type Sec = 'output' | 'keys' | 'midi' | 'artnet' | 'oscdmx' | 'timecode' | 'audio' | 'ui' | 'safety' | 'remote' | 'updates' | 'data';

let midiV = 0;
export function SettingsPage() {
  const { settings, saveSettings, toast, setPage } = useApp();
  const [sec, setSec] = useState<Sec>('safety');
  const [capturing, setCapturing] = useState<string | null>(null);
  const [info, setInfo] = useState<{ version: string; dirs: Record<string, string>; db: { file: string; size: number; counts: Record<string, number> } } | null>(null);
  const [backups, setBackups] = useState<{ name: string; size: number; created: number }[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  useSyncExternalStore((f) => onMidi(() => { midiV++; f(); }), () => midiV);
  const midiState = getMidiState();
  const set = (p: Partial<AppSettings>) => saveSettings(p);
  const refresh = () => { void call('app:info').then((i) => setInfo(i as typeof info)); void call('backup:list').then((b) => setBackups(b as typeof backups)); };
  useEffect(() => { refresh(); void navigator.mediaDevices?.enumerateDevices().then((d) => setOutputs(d.filter((x) => x.kind === 'audiooutput'))).catch(() => undefined); }, []);

  return (
    <div className="page">
      <div className="page-head"><h1>Settings</h1></div>
      <Tabs value={sec} onChange={setSec} tabs={[
        { id: 'safety', label: 'Safety' }, { id: 'output', label: 'Output & DAC' }, { id: 'keys', label: 'Keyboard shortcuts' }, { id: 'midi', label: 'MIDI' },
        { id: 'timecode', label: 'Timecode' }, { id: 'audio', label: 'Audio' }, { id: 'ui', label: 'Interface & preview' }, { id: 'artnet', label: 'Art-Net input' }, { id: 'oscdmx', label: 'OSC & DMX out' }, { id: 'remote', label: 'Remote control' }, { id: 'updates', label: 'Updates' }, { id: 'data', label: 'Database & backup' },
      ]} />
      <div className="panel" style={{ maxWidth: 900 }}>
        {sec === 'safety' && (
          <div className="col">
            <Check label="Require safety checklist confirmation when arming output" checked={settings.requireArmConfirm} onChange={(requireArmConfirm) => set({ requireArmConfirm })} />
            <Check label="Blackout if the user interface stops responding (UI heartbeat lost for 3 s)" checked={settings.blackoutOnUiDisconnect} onChange={(blackoutOnUiDisconnect) => set({ blackoutOnUiDisconnect })} />
            <Slider label="Master intensity limit" value={settings.masterIntensityLimit} min={0.05} max={1} onChange={(masterIntensityLimit) => set({ masterIntensityLimit })} />
            <Field label="Default fade-out time (ms)"><NumberInput value={settings.defaultFadeOutMs} min={0} max={20000} step={100} onChange={(defaultFadeOutMs) => set({ defaultFadeOutMs })} /></Field>
            <div className="banner info small">
              Built-in safety behaviour (always on): output starts disarmed · E-stop latches and stops every DAC · no automatic re-arm after E-stop, DAC reconnect, engine restart or power loss · reconnected DACs stay locked until re-enabled · frames always end blanked · per-projector size limits, masking zones, beam permission and static-beam protection (Laser Setup → Safety) · watchdogs on the engine, main process and DAC output loops.
            </div>
          </div>
        )}
        {sec === 'output' && (
          <div className="col">
            <Field label="Number of software DAC simulators"><NumberInput value={settings.simulatorCount} min={0} max={8} step={1} onChange={(n) => set({ simulatorCount: Math.round(n) })} /></Field>
            <p className="muted small">Scan rate, scaling, offsets, rotation, inversion, colour calibration and blanking/optimisation settings are stored per projector – see Laser Setup. DAC-specific options (single-frame mode, shutter) are in DAC Management.</p>
            <div className="row"><button className="btn" onClick={() => setPage('setup')}>Open Laser Setup</button><button className="btn" onClick={() => setPage('dacs')}>Open DAC Management</button></div>
          </div>
        )}
        {sec === 'keys' && (
          <div className="col">
            <table className="tbl"><tbody>
              {(Object.keys(ACTION_LABELS) as GlobalAction[]).map((a) => (
                <tr key={a}><td>{ACTION_LABELS[a]}</td><td><span className="badge info">{capturing === a ? 'press a key…' : keyLabel(settings.hotkeys[a]) || 'none'}</span></td>
                  <td><button className="btn sm" onClick={() => { setCapturing(a); captureNextKey((k) => { setCapturing(null); set({ hotkeys: { ...settings.hotkeys, [a]: k } as Hotkeys }); }); }}>Assign</button>
                    <button className="btn sm" disabled={a === 'estop'} onClick={() => set({ hotkeys: { ...settings.hotkeys, [a]: '' } })}>Clear</button></td></tr>
              ))}
            </tbody></table>
            <p className="muted small">Cue keys are assigned per cue (Cue editor → Triggers). The <b>Pause/Break</b> key is a system-wide emergency stop even when another window has focus. Stream Deck: assign Stream Deck buttons to these hotkeys or cue keys, or use the remote control API.</p>
          </div>
        )}
        {sec === 'midi' && (
          <div className="col">
            <Check label="Enable MIDI control (cue triggers & global actions)" checked={settings.midiEnabled} onChange={(midiEnabled) => set({ midiEnabled })} />
            <Field label="MIDI input">
              <select value={settings.midiInput} onChange={(e) => set({ midiInput: e.target.value })}>
                <option value="">All inputs</option>
                {midiState.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </Field>
            <div className="muted small">{midiState.error ? `MIDI: ${midiState.error}` : `${midiState.inputs.length} MIDI input(s) found, ${midiState.open.length} open. Last message: ${midiState.lastMessage || '–'}`}</div>
            <p className="muted small">MIDI is read natively by the laser engine process, so MIDI triggers and MIDI timecode keep working even if the user interface is reloaded.</p>
            <table className="tbl"><tbody>
              {(Object.keys(ACTION_LABELS) as GlobalAction[]).map((a) => (
                <tr key={a}><td>{ACTION_LABELS[a]}</td><td><span className="badge info">{capturing === `midi-${a}` ? 'send note/CC…' : bindingLabel(settings.midiGlobal[a]) || 'none'}</span></td>
                  <td><button className="btn sm" onClick={() => { setCapturing(`midi-${a}`); midiLearn((b) => { setCapturing(null); set({ midiGlobal: { ...settings.midiGlobal, [a]: b } }); }); }}>MIDI learn</button>
                    <button className="btn sm" onClick={() => { const g = { ...settings.midiGlobal }; delete g[a]; set({ midiGlobal: g }); }}>Clear</button></td></tr>
              ))}
            </tbody></table>
            <h3 style={{ marginTop: 10 }}>MIDI faders &amp; knobs</h3>
            <MidiFaderTable />
            <p className="muted small">Per-cue MIDI mapping: Cue editor → Triggers → MIDI learn. MIDI Timecode is always accepted from the selected input when the timecode source is MTC.</p>
          </div>
        )}
        {sec === 'timecode' && (
          <div className="col">
            <p className="muted small">Default timecode settings for new shows. Each show has its own timecode configuration (Timecode page).</p>
            <div className="fields">
              <Field label="Default source"><Select value={settings.timecode.source} onChange={(source) => set({ timecode: { ...settings.timecode, source } })} options={['internal', 'audio', 'mtc', 'ltc']} /></Field>
              <Field label="Default frame rate"><Select value={String(settings.timecode.fps)} onChange={(v) => set({ timecode: { ...settings.timecode, fps: +v as TimecodeFps } })} options={TC_RATES.map(String)} /></Field>
              <Field label="Freewheel (ms)"><NumberInput value={settings.timecode.freewheelMs} min={100} step={100} onChange={(freewheelMs) => set({ timecode: { ...settings.timecode, freewheelMs } })} /></Field>
            </div>
          </div>
        )}
        {sec === 'audio' && (
          <div className="col">
            <Field label="Audio output device">
              <select value={settings.audioOutputDevice} onChange={(e) => set({ audioOutputDevice: e.target.value })}>
                <option value="">System default</option>
                {outputs.map((o) => <option key={o.deviceId} value={o.deviceId}>{o.label || o.deviceId.slice(0, 16)}</option>)}
              </select>
            </Field>
            <p className="muted small">Supported formats: WAV, MP3, FLAC, OGG, M4A/AAC (decoded by the built-in Chromium audio engine). Audio files are copied into the Audio folder of the data directory.</p>
          </div>
        )}
        {sec === 'ui' && (
          <div className="col">
            <Check label="Touch screen mode (large live layout for touch screens)" checked={settings.touchMode} onChange={(touchMode) => set({ touchMode })} />
            <Check label="Laser glow in previews" checked={settings.previewGlow} onChange={(previewGlow) => set({ previewGlow })} />
            <Check label="Show blanked moves in previews (blanking preview)" checked={settings.previewShowBlanking} onChange={(previewShowBlanking) => set({ previewShowBlanking })} />
            <Slider label="Preview line width" value={settings.previewPointSize} min={0.5} max={4} step={0.1} onChange={(previewPointSize) => set({ previewPointSize })} />
            <Slider label="Live cue button size (px)" value={settings.liveButtonSize} min={60} max={220} step={5} onChange={(liveButtonSize) => set({ liveButtonSize })} />
            <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ firstRunComplete: false })}>Run setup wizard again</button>
          </div>
        )}
        {sec === 'artnet' && <ArtnetPanel />}
        {sec === 'oscdmx' && <ControlIOPanel />}
        {sec === 'remote' && <RemoteSettings />}
        {sec === 'updates' && <UpdateSettings />}
        {sec === 'data' && info && (
          <div className="col">
            <div className="kv">
              <span>Version</span><span>{info.version}</span>
              <span>Data folder</span><span className="mono small">{info.dirs.root} <button className="btn sm" onClick={() => call('shell:openPath', info.dirs.root)}>Open</button></span>
              <span>Database</span><span className="mono small">{info.db.file} ({(info.db.size / 1024).toFixed(0)} KB)</span>
              <span>Records</span><span>{Object.entries(info.db.counts).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>
            </div>
            <div className="row">
              <button className="btn" onClick={async () => { await call('db:vacuum'); refresh(); toast('Database compacted', 'ok'); }}>Compact database</button>
            </div>
            <hr />
            <b>Backups</b>
            <Check label="Automatic backup on exit" checked={settings.autoBackupOnExit} onChange={(autoBackupOnExit) => set({ autoBackupOnExit })} />
            <Field label="Backups to keep"><NumberInput value={settings.backupsToKeep} min={1} max={100} step={1} onChange={(backupsToKeep) => set({ backupsToKeep: Math.round(backupsToKeep) })} /></Field>
            <div className="row">
              <button className="btn primary" onClick={async () => { const f = await call<string>('backup:create'); toast(`Backup created: ${f}`, 'ok'); refresh(); }}>Create backup now</button>
              <button className="btn" onClick={async () => { if (await confirmDialog('Restore from a backup file?', 'Current data is backed up first, then the application restarts.', { danger: true, okLabel: 'Choose file…' })) await call('backup:restore'); }}>Restore from file…</button>
              <button className="btn" onClick={() => call('shell:openPath', info.dirs.backups)}>Open backups folder</button>
            </div>
            <table className="tbl"><tbody>
              {backups.map((b) => (
                <tr key={b.name}><td className="mono small">{b.name}</td><td className="small">{(b.size / 1048576).toFixed(1)} MB</td><td className="small">{new Date(b.created).toLocaleString()}</td>
                  <td><button className="btn sm" onClick={async () => { if (await confirmDialog(`Restore ${b.name}?`, 'Current data is backed up first, then the application restarts.', { danger: true, okLabel: 'Restore' })) await call('backup:restore', b.name); }}>Restore</button></td></tr>
              ))}
            </tbody></table>
          </div>
        )}
      </div>
    </div>
  );
}

function MidiFaderTable() {
  const { settings, saveSettings, cues } = useApp();
  const controls = settings.midiControls ?? [];
  const [cueId, setCueId] = useState<string>('');
  const [param, setParam] = useState<OverlayParam>('level');
  const name = (id: string | null) => (id === null ? 'Master' : cues.find((c) => c.id === id)?.name ?? '(deleted cue)');
  return (
    <div className="col">
      <table className="tbl"><tbody>
        {controls.map((c) => (
          <tr key={c.id}><td>{name(c.cueId)}</td><td>{OVERLAY_PARAM_LABELS[c.param]}</td><td><span className="badge info">{bindingLabel(c.binding)}</span></td>
            <td><button className="btn sm" onClick={() => void saveSettings({ midiControls: controls.filter((x) => x.id !== c.id) })}>Remove</button></td></tr>
        ))}
        {!controls.length && <tr><td className="dim small">No faders mapped yet.</td></tr>}
      </tbody></table>
      <div className="row">
        <select value={cueId} onChange={(e) => setCueId(e.target.value)}>
          <option value="">Master</option>
          {cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={param} onChange={(e) => setParam(e.target.value as OverlayParam)}>
          {(Object.keys(OVERLAY_PARAM_LABELS) as OverlayParam[]).map((p) => <option key={p} value={p}>{OVERLAY_PARAM_LABELS[p]}</option>)}
        </select>
        <MidiLearnButton cueId={cueId || null} param={param} />
      </div>
      <p className="muted small">Map a fader or knob to the master or to one cue's level, FX amount or colour. Brightness only dims (Level also starts / stops the cue). Zoom: centre = 100 %, bottom = 0 %, top = 200 %. Colour: bottom of the fader = the cue's own colours, then round the colour wheel, top = white. For the master, Level and Brightness are both the master intensity.</p>
    </div>
  );
}
