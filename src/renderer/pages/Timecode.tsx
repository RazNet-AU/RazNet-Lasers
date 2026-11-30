import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Marker, MarkerAction, TimecodeConfig, TimecodeFps, TimecodeSource } from '../../shared/types';
import { TC_RATES, formatSecondsTc, parseTc, secondsToTc } from '../../shared/timecode';
import { uid } from '../../shared/util';
import { useApp, useActiveShow } from '../lib/store';
import { clockNow, engine, useEngineStatus } from '../lib/engine';
import { audio, transport } from '../lib/audio';
import { listAudioDevices, ltcView, mtcView, onTcInput, startLtc, stopLtc } from '../lib/timecodeIn';
import { getMidiState } from '../lib/control';
import { Check, Slider } from '../components/ui';
import { Field, NumberInput, Select } from '../components/ui';
import { OutputMonitor } from '../components/LaserView';

let tcTick = 0;
const subTc = (f: () => void) => onTcInput(() => { tcTick++; f(); });

export function useTicker(ms = 50) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

export const MARKER_ACTIONS: { value: MarkerAction; label: string }[] = [
  { value: 'none', label: 'Marker only' },
  { value: 'goCue', label: 'Trigger cue' },
  { value: 'stopAll', label: 'Stop all cues (fade)' },
  { value: 'blackoutOn', label: 'Blackout ON' },
  { value: 'blackoutOff', label: 'Blackout OFF' },
  { value: 'pause', label: 'Pause timeline' },
];

export function TimecodePage() {
  const show = useActiveShow();
  const { saveShow, cues, settings, saveSettings } = useApp();
  const st = useEngineStatus();
  useTicker(40);
  useSyncExternalStore(subTc, () => tcTick);
  const midiState = getMidiState();
  const mtc = mtcView();
  const ltc = ltcView();
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [seek, setSeek] = useState('00:00:00:00');
  useEffect(() => { void listAudioDevices('audioinput').then(setInputs); void listAudioDevices('audiooutput').then(setOutputs); }, []);

  if (!show) return <div className="page">No show</div>;
  const tc = show.timecode;
  const setTc = (p: Partial<TimecodeConfig>) => {
    const timecode = { ...tc, ...p };
    void saveShow({ ...show, timecode });
    engine.send({ t: 'clockConfig', config: timecode });
  };
  const T = clockNow();
  const t = secondsToTc(T, tc.fps);
  const external = tc.source === 'mtc' || tc.source === 'ltc';
  const sync = st?.clock.sync ?? 'internal';
  const syncCls = sync === 'locked' || sync === 'internal' ? 'ok' : sync === 'freewheel' ? 'warn' : 'danger';

  const markers = show.timeline.markers.slice().sort((a, b) => a.time - b.time);
  const setMarkers = (m: Marker[]) => saveShow({ ...show, timeline: { ...show.timeline, markers: m } });

  return (
    <div className="page">
      <div className="page-head"><h1>Timecode</h1><span className="muted">{show.name}</span></div>
      <div className="grid" style={{ gridTemplateColumns: '1.3fr 1fr' }}>
        <div className="col">
          <div className="panel">
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div>
                <div className="tc-big">{String(t.h).padStart(2, '0')}:{String(t.m).padStart(2, '0')}:{String(t.s).padStart(2, '0')}<span style={{ color: 'var(--accent2)' }}>{tc.fps === 29.97 ? ';' : ':'}{String(t.f).padStart(2, '0')}</span></div>
                <div className="row muted small" style={{ gap: 26, marginTop: 4 }}><span>HOURS</span><span>MINUTES</span><span>SECONDS</span><span>FRAMES</span><span>@ {tc.fps} fps{tc.fps === 29.97 ? ' DF' : ''}</span></div>
              </div>
              <div className="col right" style={{ alignItems: 'flex-end' }}>
                <span className={`badge ${syncCls}`} style={{ fontSize: 13, padding: '4px 10px' }}>{sync.toUpperCase()}</span>
                <span className="muted small">{st?.clock.running ? '▶ running' : '❚❚ stopped'} · source {tc.source}</span>
                {st && st.clock.lastSyncAgoMs >= 0 && external && <span className="muted small">last frame {st.clock.lastSyncAgoMs} ms ago</span>}
              </div>
            </div>
            <hr />
            <div className="transport">
              <button className="btn big primary" disabled={external} onClick={() => transport.play()}>▶ Start / Resume</button>
              <button className="btn big" disabled={external} onClick={() => transport.pause()}>❚❚ Pause</button>
              <button className="btn big" onClick={() => transport.stop()}>■ Stop</button>
              <input type="text" className="mono" style={{ width: 120 }} value={seek} onChange={(e) => setSeek(e.target.value)} />
              <button className="btn big" disabled={external} onClick={() => { const s = parseTc(seek, tc.fps); if (s !== null) transport.seek(s); }}>Seek</button>
              <button className={`btn big ${st?.clock.timelineEnabled ? 'on' : ''}`} onClick={() => engine.send({ t: 'timelineEnable', on: !st?.clock.timelineEnabled })} title="When enabled, the show timeline is rendered at the current timecode">Timeline {st?.clock.timelineEnabled ? 'ON' : 'OFF'}</button>
            </div>
            {external && <p className="muted small">Transport is controlled by the external {tc.source.toUpperCase()} source. The show follows incoming timecode and starts automatically when timecode runs.</p>}
          </div>

          <div className="panel">
            <h3>Source & synchronisation</h3>
            <div className="fields">
              <Field label="Timecode source">
                <Select<TimecodeSource> value={tc.source} onChange={(source) => setTc({ source })} options={[
                  { value: 'internal', label: 'Internal software clock' },
                  { value: 'audio', label: 'Audio track (show audio is master)' },
                  { value: 'mtc', label: 'MIDI Timecode (MTC)' },
                  { value: 'ltc', label: 'SMPTE LTC (audio input)' },
                ]} />
              </Field>
              <Field label="Frame rate">
                <Select value={String(tc.fps)} onChange={(v) => setTc({ fps: +v as TimecodeFps })} options={TC_RATES.map((r) => ({ value: String(r), label: `${r} fps${r === 29.97 ? ' drop-frame' : ''}` }))} />
              </Field>
              <Field label="Timecode offset (s)"><NumberInput value={tc.offsetSec} step={0.04} onChange={(offsetSec) => setTc({ offsetSec })} /></Field>
              <Field label="Freewheel time (ms)"><NumberInput value={tc.freewheelMs} min={100} max={30000} step={100} onChange={(freewheelMs) => setTc({ freewheelMs })} /></Field>
              <Field label="On timecode loss">
                <Select value={tc.lossAction} onChange={(lossAction) => setTc({ lossAction })} options={[{ value: 'pause', label: 'Stop after freewheel' }, { value: 'blackout', label: 'Stop + blackout' }, { value: 'freewheel', label: 'Keep running (internal clock)' }]} />
              </Field>
            </div>
            <p className="muted small">Offset: show time = incoming timecode − offset (e.g. 3600 for timecode starting at 01:00:00:00). For external sources the engine freewheels on its own clock if timecode drops out, then applies the loss action.</p>
          </div>

          <div className="panel">
            <h3>Inputs</h3>
            <div className="grid g3">
              <div className="col">
                <b>Audio track</b>
                <span className="muted small">{show.audio ? show.audio.name : 'No audio assigned (Timeline → Audio)'}</span>
                <span className="mono small">{audio.info ? `${audio.position().toFixed(2)} / ${audio.duration.toFixed(1)} s ${audio.playing ? '▶' : ''}` : audio.error ?? (audio.loading ? 'loading…' : '–')}</span>
                <span className="small">{audio.hostConnected ? <span className="ok-text">● media host running</span> : <span className="danger-text">○ media host not responding</span>}</span>
              </div>
              <div className="col">
                <b>MIDI timecode</b>
                <select value={settings.midiInput} onChange={(e) => saveSettings({ midiInput: e.target.value })}>
                  <option value="">All MIDI inputs</option>
                  {midiState.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
                <span className="mono small">{mtc.tc && mtc.fps ? `${pad(mtc.tc)} @ ${mtc.fps}` : mtc.error ?? 'no MTC received'}</span>
                <span className="small">{mtc.receiving ? <span className="ok-text">● receiving</span> : <span className="dim">○ idle</span>} <span className="dim">{mtc.detail}</span></span>
              </div>
              <div className="col">
                <b>SMPTE LTC</b>
                <span className="muted small">Audio interface</span>
                <div className="row nowrap">
                  <select className="grow" value={settings.ltcInputDevice} onChange={(e) => saveSettings({ ltcInputDevice: e.target.value, ltcInputChannel: 0 })}>
                    <option value="">System default input</option>
                    {inputs.map((i, n) => <option key={i.deviceId} value={i.deviceId}>{i.label || `Audio input ${n + 1}`}</option>)}
                    {settings.ltcInputDevice && !inputs.some((i) => i.deviceId === settings.ltcInputDevice) && <option value={settings.ltcInputDevice}>(saved device – not connected)</option>}
                  </select>
                  <button className="btn sm icon" title="Refresh device list" onClick={() => void listAudioDevices('audioinput').then(setInputs)}>↻</button>
                </div>
                <span className="muted small">Input channel</span>
                <select value={settings.ltcInputChannel} onChange={(e) => saveSettings({ ltcInputChannel: +e.target.value })}>
                  {Array.from({ length: Math.max(ltc.channels || 8, settings.ltcInputChannel + 1) }, (_, i) => <option key={i} value={i}>Input {i + 1}{i === 0 ? ' (left)' : i === 1 ? ' (right)' : ''}{ltc.channels && i >= ltc.channels ? ' – not available' : ''}</option>)}
                </select>
                {ltc.running && ltc.levels.length > 0 && (
                  <div className="row" style={{ gap: 3 }} title="Signal per input – click the one carrying LTC">
                    {ltc.levels.map((lv, i) => (
                      <div key={i} onClick={() => saveSettings({ ltcInputChannel: i })} style={{ cursor: 'pointer', textAlign: 'center', width: 22 }}>
                        <div style={{ height: 34, background: '#0e1118', borderRadius: 3, position: 'relative', overflow: 'hidden', outline: i === settings.ltcInputChannel ? '2px solid var(--accent)' : undefined }}>
                          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${Math.min(100, lv * 100)}%`, background: lv > 0.05 ? 'var(--ok)' : 'var(--dim)' }} />
                        </div>
                        <div className="dim" style={{ fontSize: 9 }}>{i + 1}</div>
                      </div>
                    ))}
                  </div>
                )}
                {ltc.running && ltc.device && <span className="dim small">Using: {ltc.device}{ltc.channels ? ` · ${ltc.channels} ch` : ''}</span>}
                <div className="row">
                  {ltc.running ? <button className="btn sm" onClick={() => stopLtc()}>Stop LTC input</button>
                    : <button className="btn sm primary" onClick={() => startLtc()}>Start LTC input</button>}
                </div>
                <div className="meter"><div style={{ width: `${Math.min(100, ltc.level * 100)}%` }} /></div>
                <span className="mono small">{ltc.tc ? `${pad(ltc.tc)} @ ${ltc.fps}` : ltc.error ?? 'no LTC decoded'}</span>
                <span className="small">{ltc.receiving ? <span className="ok-text">● receiving</span> : <span className="dim">○ idle</span>}</span>
              </div>
            </div>
          </div>

          <div className="panel">
            <h3>SMPTE LTC output <span className="grow" />{ltc.out.running ? <span className="badge ok">generating</span> : <span className="badge">off</span>}</h3>
            <div className="row">
              <Check label="Generate LTC from the show clock" checked={settings.ltcOutEnabled} onChange={(ltcOutEnabled) => saveSettings({ ltcOutEnabled })} />
              <select value={settings.ltcOutDevice} onChange={(e) => saveSettings({ ltcOutDevice: e.target.value })}>
                <option value="">Default output</option>
                {outputs.map((o) => <option key={o.deviceId} value={o.deviceId}>{o.label || o.deviceId.slice(0, 12)}</option>)}
              </select>
            </div>
            <Slider label="Level" value={settings.ltcOutLevel} min={0.05} max={1} onChange={(ltcOutLevel) => saveSettings({ ltcOutLevel })} />
            <p className="muted small">Outputs {tc.fps} fps{tc.fps === 29.97 ? ' drop-frame' : ''} LTC that follows the show clock (internal, audio or MTC) – use it to chase lighting consoles, video servers or other laser systems. Disabled automatically while the source is LTC input. Use a dedicated output (not the show audio device).{ltc.out.error ? ` Error: ${ltc.out.error}` : ''}</p>
          </div>
        </div>

        <div className="col">
          <OutputMonitor height={260} />
          <div className="panel">
            <h3>Timecode triggers <span className="grow" />
              <button className="btn sm primary" onClick={() => setMarkers([...show.timeline.markers, { id: uid('m'), time: +T.toFixed(3), label: `Trigger ${show.timeline.markers.length + 1}`, color: '#ffc107', action: 'goCue', cueId: cues[0]?.id }])}>+ At current time</button>
            </h3>
            <p className="muted small">Triggers fire when the show clock crosses their time while running (also visible as markers on the timeline).</p>
            <table className="tbl">
              <thead><tr><th>Time</th><th>Label</th><th>Action</th><th>Cue</th><th /></tr></thead>
              <tbody>
                {markers.map((m) => (
                  <tr key={m.id}>
                    <td><TcCell sec={m.time} fps={tc.fps} onChange={(time) => setMarkers(show.timeline.markers.map((x) => (x.id === m.id ? { ...x, time } : x)))} /></td>
                    <td><input type="text" value={m.label} style={{ width: 110 }} onChange={(e) => setMarkers(show.timeline.markers.map((x) => (x.id === m.id ? { ...x, label: e.target.value } : x)))} /></td>
                    <td><Select value={m.action} options={MARKER_ACTIONS} onChange={(action) => setMarkers(show.timeline.markers.map((x) => (x.id === m.id ? { ...x, action } : x)))} /></td>
                    <td>{m.action === 'goCue' && (
                      <select value={m.cueId ?? ''} style={{ width: 130 }} onChange={(e) => setMarkers(show.timeline.markers.map((x) => (x.id === m.id ? { ...x, cueId: e.target.value } : x)))}>
                        {cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    )}</td>
                    <td><button className="btn sm icon" onClick={() => transport.seek(Math.max(0, m.time - 2))} title="Seek to 2 s before">⇤</button><button className="btn sm icon danger" onClick={() => setMarkers(show.timeline.markers.filter((x) => x.id !== m.id))}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function pad(tc: { h: number; m: number; s: number; f: number }) {
  return [tc.h, tc.m, tc.s, tc.f].map((v) => String(v).padStart(2, '0')).join(':');
}

export function TcCell(props: { sec: number; fps: TimecodeFps; onChange: (s: number) => void }) {
  const [v, setV] = useState(formatSecondsTc(props.sec, props.fps));
  useEffect(() => setV(formatSecondsTc(props.sec, props.fps)), [props.sec, props.fps]);
  return <input type="text" className="mono" style={{ width: 100 }} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const s = parseTc(v, props.fps); if (s !== null) props.onChange(s); else setV(formatSecondsTc(props.sec, props.fps)); }} />;
}
