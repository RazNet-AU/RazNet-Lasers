import { useState } from 'react';
import { engine, useEngineStatus } from '../lib/engine';
import { useApp } from '../lib/store';
import { formatSecondsTc } from '../../shared/timecode';
import { Modal, Check } from './ui';

export function ArmDialog(props: { onClose: () => void }) {
  const [checks, setChecks] = useState([false, false, false, false]);
  const status = useEngineStatus();
  const real = status?.dacs.filter((d) => !d.simulated) ?? [];
  const items = [
    'The projection area is clear and no one can be exposed to direct beams above MPE (no audience scanning).',
    'Physical safety measures are in place: hardware emergency stop / interlock within reach, key switch, correct projector placement and safe beam heights.',
    'Projector zones, size limits and beam permissions have been configured for this venue.',
    'I am the responsible laser operator and the installation complies with applicable laser safety regulations.',
  ];
  const all = checks.every(Boolean);
  return (
    <Modal title="Arm laser output" onClose={props.onClose} size="md" footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className="btn danger big" disabled={!all} onClick={() => { engine.send({ t: 'arm', confirm: true }); props.onClose(); }}>ARM OUTPUT</button>
    </>}>
      <div className="banner warn">Arming allows the software to emit laser light on {real.length ? `${real.length} Helios DAC(s)` : 'simulated DACs only (no hardware connected)'}.</div>
      <div className="col">
        {items.map((t, i) => <Check key={i} label={t} checked={checks[i]} onChange={(v) => setChecks(checks.map((c, j) => (j === i ? v : c)))} />)}
      </div>
      <p className="muted small">Software controls are not a substitute for hardware safety systems. Output is disarmed automatically on start-up, after an emergency stop and after engine restarts.</p>
    </Modal>
  );
}

export function SafetyBar() {
  const status = useEngineStatus();
  const settings = useApp((s) => s.settings);
  const [arming, setArming] = useState(false);
  const s = status?.safety;
  let pill = { cls: 'offline', text: 'ENGINE OFFLINE' };
  if (s) {
    if (s.estop) pill = { cls: 'estop', text: 'EMERGENCY STOP' };
    else if (s.emitting) pill = { cls: 'emitting', text: 'EMITTING' };
    else if (s.armed) pill = { cls: 'armed', text: s.blackout ? 'ARMED · BLACKOUT' : 'ARMED' };
    else pill = { cls: 'disarmed', text: 'DISARMED' };
  }
  const realDacs = status?.dacs.filter((d) => !d.simulated).length ?? 0;
  const simDacs = status?.dacs.filter((d) => d.simulated).length ?? 0;
  const arm = () => { if (settings.requireArmConfirm) setArming(true); else engine.send({ t: 'arm', confirm: true }); };
  return (
    <div className="safetybar">
      <div className="brand"><b>RazNet <span>Laser Studio</span></b><small>ILDA show control</small></div>
      <div className={`state-pill ${pill.cls}`}>{pill.text}</div>
      <div className="sb-group">
        {s?.estop ? (
          <button className="btn warn" onClick={() => engine.send({ t: 'resetEstop' })} title="Clears the latched E-stop. Output stays disarmed.">Reset E-Stop</button>
        ) : s?.armed ? (
          <button className="btn" onClick={() => engine.send({ t: 'disarm' })}>Disarm</button>
        ) : (
          <button className="btn danger" disabled={!status} onClick={arm}>Arm Output…</button>
        )}
        <button className={`btn ${s?.blackout ? 'warn' : ''}`} disabled={!status} onClick={() => engine.send({ t: 'blackout', on: !s?.blackout })}>{s?.blackout ? 'Blackout ON' : 'Blackout'}</button>
      </div>
      <div className="sb-group sb-master" style={{ width: 170 }}>
        <span className="muted small">Master</span>
        <input type="range" min={0} max={settings.masterIntensityLimit} step={0.01} value={status?.master ?? 1} onChange={(e) => engine.send({ t: 'master', intensity: +e.target.value })} />
        <span className="mono small" style={{ width: 34 }}>{Math.round((status?.master ?? 0) * 100)}%</span>
      </div>
      <div className="sb-stat"><span>DACs</span><b>{realDacs} hardware{simDacs ? ` · ${simDacs} sim` : ''}</b></div>
      <div className="sb-stat"><span>Show clock</span><b className="mono">{status ? formatSecondsTc(status.clock.time, status.clock.fps) : '--:--:--:--'}</b></div>
      <div className="sb-stat"><span>Show</span><b style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{status?.showName ?? '–'}</b></div>
      {(s?.faults.length ?? 0) > 0 && <div className="sb-stat" title={s!.faults.join('\n')}><span>Faults</span><b className="danger-text">{s!.faults.length}</b></div>}
      <button className={`btn ${settings.touchMode ? 'on' : ''}`} title="Touch screen mode" onClick={() => useApp.getState().saveSettings({ touchMode: !settings.touchMode })}>☝ Touch</button>
      <button className="estop-btn" onClick={() => engine.estop('E-STOP button')} title={`Emergency stop (${settings.hotkeys.estop} key, or Pause key system-wide)`}>E-STOP</button>
      {arming && <ArmDialog onClose={() => setArming(false)} />}
    </div>
  );
}
