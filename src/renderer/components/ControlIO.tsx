import { useEffect, useState } from 'react';
import type { DmxFader } from '../../shared/types';
import { uid } from '../../shared/util';
import { useApp } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { Check, Field, NumberInput } from './ui';

const OSC_HELP = `/raznet/go   /raznet/next   /raznet/prev        (1 = press)
/raznet/cue/<id or name>        1 = GO, 0 = release (flash)
/raznet/cue/<id or name>/stop
/raznet/bank/<bank#>/<slot#>
/raznet/stopall [fadeMs]   /raznet/fadeout
/raznet/blackout [0|1]     (no argument = toggle)
/raznet/pause   /raznet/resume
/raznet/master <0..1>      /raznet/speed <0..4>
/raznet/tap   /raznet/bpm <n>   /raznet/beat/resync
/raznet/timeline/play|pause|stop   /raznet/timeline/seek <sec>
/raznet/estop
(the /raznet prefix is optional; OSC can never arm output)`;

export function ControlIOPanel() {
  const { settings, saveSettings } = useApp();
  const st = useEngineStatus();
  const osc = settings.osc, dx = settings.dmxOut;
  const setFaders = (faders: DmxFader[]) => saveSettings({ dmxOut: { ...dx, faders } });
  const net = (dx.universe >> 8) & 0x7f, sub = (dx.universe >> 4) & 0x0f, uni = dx.universe & 0x0f;
  return (
    <div className="col">
      <h3 style={{ margin: 0 }}>OSC input</h3>
      <div className="row">
        <Check label="Enable OSC input (UDP)" checked={osc.enabled} onChange={(enabled) => saveSettings({ osc: { ...osc, enabled } })} />
        <span className="muted small">Port</span>
        <NumberInput value={osc.port} min={1024} max={65535} step={1} width={80} onChange={(port) => saveSettings({ osc: { ...osc, port: Math.round(port) } })} />
        {osc.enabled && <span className={`badge ${st?.osc.error ? 'danger' : st?.osc.listening ? 'ok' : 'warn'}`}>{st?.osc.error ?? (st?.osc.listening ? 'listening' : 'starting')}</span>}
        {st && st.osc.packets > 0 && <span className="muted small">{st.osc.packets} messages · last {st.osc.lastAddress} ({Math.round(st.osc.lastAgoMs / 1000)} s ago)</span>}
      </div>
      <pre className="log" style={{ maxHeight: 210, margin: 0 }}>{OSC_HELP}</pre>
      <p className="muted small" style={{ margin: 0 }}>Works with QLab, TouchOSC, Bitfocus Companion, lighting consoles and show controllers. Allow UDP {osc.port} through the Windows firewall for remote senders.</p>
      <hr />
      <h3 style={{ margin: 0 }}>DMX output (Art-Net)</h3>
      <div className="row">
        <Check label="Enable DMX output" checked={dx.enabled} onChange={(enabled) => saveSettings({ dmxOut: { ...dx, enabled } })} />
        {dx.enabled && <span className={`badge ${st?.dmxOut.error ? 'danger' : 'ok'}`}>{st?.dmxOut.error ?? `${st?.dmxOut.packets ?? 0} packets sent`}</span>}
      </div>
      <div className="fields">
        <Field label="Destination IP"><input type="text" value={dx.host} onChange={(e) => saveSettings({ dmxOut: { ...dx, host: e.target.value.trim() } })} /></Field>
        <Field label="Net"><NumberInput value={net} min={0} max={127} step={1} onChange={(v) => saveSettings({ dmxOut: { ...dx, universe: ((v & 0x7f) << 8) | (sub << 4) | uni } })} /></Field>
        <Field label="Subnet"><NumberInput value={sub} min={0} max={15} step={1} onChange={(v) => saveSettings({ dmxOut: { ...dx, universe: (net << 8) | ((v & 15) << 4) | uni } })} /></Field>
        <Field label="Universe"><NumberInput value={uni} min={0} max={15} step={1} onChange={(v) => saveSettings({ dmxOut: { ...dx, universe: (net << 8) | (sub << 4) | (v & 15) } })} /></Field>
      </div>
      <p className="muted small" style={{ margin: 0 }}>Use the node's IP, or a broadcast address such as 255.255.255.255 / 2.255.255.255. Cues can carry DMX levels (Cue editor → DMX) that fade with the cue; faders below are live controls on the Live page. Levels are merged highest-wins. If Art-Net input uses the same universe, RazNet ignores its own packets.</p>
      <b className="small muted">LIVE FADERS</b>
      {dx.faders.map((f, i) => (
        <div key={f.id} className="row nowrap">
          <input type="text" value={f.name} style={{ width: 140 }} onChange={(e) => setFaders(dx.faders.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <span className="muted small">Ch</span>
          <NumberInput value={f.channel} min={1} max={512} step={1} width={60} onChange={(channel) => setFaders(dx.faders.map((x, j) => (j === i ? { ...x, channel: Math.round(channel) } : x)))} />
          <span className="muted small">Start value</span>
          <NumberInput value={f.value} min={0} max={255} step={1} width={60} onChange={(value) => setFaders(dx.faders.map((x, j) => (j === i ? { ...x, value: Math.round(value) } : x)))} />
          <button className="btn sm danger" onClick={() => setFaders(dx.faders.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setFaders([...dx.faders, { id: uid('fd'), name: `Fader ${dx.faders.length + 1}`, channel: dx.faders.length + 1, value: 0 }])}>+ Add fader</button>
    </div>
  );
}

/** Live DMX faders (haze, fog …) – value changes go straight to the engine, saved on release. */
export function DmxFaders() {
  const { settings, saveSettings } = useApp();
  const st = useEngineStatus();
  const dx = settings.dmxOut;
  const [local, setLocal] = useState<Record<string, number>>({});
  useEffect(() => { if (st) setLocal((l) => ({ ...st.dmxOut.faders, ...l })); }, [!!st]);
  if (!dx.enabled || !dx.faders.length) return null;
  return (
    <div className="panel" style={{ padding: 10 }}>
      <h3>DMX</h3>
      {dx.faders.map((f) => {
        const v = local[f.id] ?? st?.dmxOut.faders[f.id] ?? f.value;
        return (
          <div key={f.id} className="param">
            <span className="lbl">{f.name} <span className="dim">ch{f.channel}</span></span>
            <input type="range" min={0} max={255} value={v}
              onChange={(e) => { const value = +e.target.value; setLocal({ ...local, [f.id]: value }); engine.send({ t: 'dmxFader', id: f.id, value }); }}
              onPointerUp={() => saveSettings({ dmxOut: { ...dx, faders: dx.faders.map((x) => (x.id === f.id ? { ...x, value: local[f.id] ?? x.value } : x)) } })} />
            <span className="mono small">{Math.round((v / 255) * 100)}%</span>
          </div>
        );
      })}
    </div>
  );
}
