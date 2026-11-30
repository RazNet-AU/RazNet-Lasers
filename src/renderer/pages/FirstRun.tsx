import { useState } from 'react';
import { useApp } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { defaultProjector } from '../../shared/defaults';
import { Check, Field, Modal, NumberInput, Slider } from '../components/ui';

export function FirstRun() {
  const { projectors, saveProjector, saveSettings, settings, setPage } = useApp();
  const status = useEngineStatus();
  const [step, setStep] = useState(0);
  const [ack, setAck] = useState(false);
  const [proj, setProj] = useState(() => projectors[0] ?? defaultProjector());
  const dacs = status?.dacs ?? [];
  const finish = async () => {
    await saveProjector(proj);
    await saveSettings({ firstRunComplete: true, safetyAcknowledged: true });
    setPage('live');
  };
  const steps = ['Welcome & safety', 'Detect DACs', 'Projector', 'Safety limits', 'Ready'];
  return (
    <Modal title={`Setup wizard – ${steps[step]} (${step + 1}/${steps.length})`} onClose={() => undefined} footer={<>
      {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
      {step < steps.length - 1 ? <button className="btn primary" disabled={step === 0 && !ack} onClick={() => setStep(step + 1)}>Next</button>
        : <button className="btn primary" onClick={finish}>Finish</button>}
    </>}>
      {step === 0 && (
        <div className="col">
          <p>Welcome to <b>RazNet Laser Studio</b> – live and timecode laser show control for the Helios Laser DAC.</p>
          <div className="banner warn">Laser projectors can cause permanent eye injury and fires. This software is an operator tool – it does not replace hardware safety systems, risk assessments or regulatory compliance.</div>
          <ul className="muted">
            <li>Output always starts <b>DISARMED</b>. You must arm output deliberately each session.</li>
            <li><b>E-STOP</b>: the red button, the <b>{settings.hotkeys.estop}</b> key in the app, or the <b>Pause</b> key system-wide.</li>
            <li>After an E-stop, a DAC reconnection or an engine restart, emission is never restored automatically.</li>
            <li>Beam effects are blocked unless explicitly permitted per projector.</li>
          </ul>
          <Check label="I understand, and I will use appropriate physical safeguards (hardware E-stop/interlock, safe projector placement and beam heights, no audience scanning, compliance with local laser regulations)." checked={ack} onChange={setAck} />
        </div>
      )}
      {step === 1 && (
        <div className="col">
          <div className="row"><span className="muted">Connected DACs are detected automatically.</span><button className="btn sm right" onClick={() => engine.send({ t: 'scanDacs' })}>Rescan</button></div>
          <table className="tbl"><thead><tr><th>DAC</th><th>Type</th><th>Firmware</th><th>Status</th></tr></thead><tbody>
            {dacs.map((d) => <tr key={d.key}><td>{d.name}</td><td>{d.simulated ? <span className="badge sim">Simulator</span> : <span className="badge ok">Helios USB</span>}</td><td>{d.firmware}</td><td>{d.state}</td></tr>)}
          </tbody></table>
          {!dacs.some((d) => !d.simulated) && <div className="banner info">No Helios DAC detected. Connect it via USB – Windows normally installs the WinUSB driver automatically. If it does not appear, see docs/INSTALL.md (Zadig → WinUSB). You can continue with the built-in simulator and assign hardware later.</div>}
        </div>
      )}
      {step === 2 && (
        <div className="fields">
          <Field label="Projector name"><input type="text" value={proj.name} onChange={(e) => setProj({ ...proj, name: e.target.value })} /></Field>
          <Field label="DAC">
            <select value={proj.dacKey ?? ''} onChange={(e) => setProj({ ...proj, dacKey: e.target.value || null })}>
              <option value="">None</option>
              {dacs.map((d) => <option key={d.key} value={d.key}>{d.name}{d.simulated ? ' (simulated)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Scan rate (pps)"><NumberInput value={proj.scanRate} min={1000} max={65535} step={1000} onChange={(scanRate) => setProj({ ...proj, scanRate })} /></Field>
          <div className="muted small" style={{ gridColumn: '1/-1' }}>Use the scan rate your projector's galvos are rated for (e.g. 20–30 kpps). Geometry, colour and blanking can be tuned later in Laser Setup.</div>
        </div>
      )}
      {step === 3 && (
        <div className="col">
          <Slider label="Max output size" value={proj.safety.maxSize} min={0.1} max={1} onChange={(maxSize) => setProj({ ...proj, safety: { ...proj.safety, maxSize } })} />
          <Slider label="Max brightness" value={proj.color.maxBrightness} min={0} max={1} onChange={(maxBrightness) => setProj({ ...proj, color: { ...proj.color, maxBrightness } })} />
          <Check label="Allow beam effects on this projector (only for venues where beams are safely above the audience)" checked={proj.safety.allowBeams} onChange={(allowBeams) => setProj({ ...proj, safety: { ...proj.safety, allowBeams } })} />
          <div className="muted small">Masking zones can be added later in Laser Setup → Safety.</div>
        </div>
      )}
      {step === 4 && (
        <div className="col">
          <p>Setup complete. An <b>example project</b> has been created:</p>
          <ul className="muted">
            <li><b>Example Live Show</b> – two cue banks (graphics, beams) mapped to keyboard keys.</li>
            <li><b>Example Timecode Show</b> – a 60 s programmed timeline synced to an example audio track.</li>
            <li><b>Example Playlist</b> with both shows.</li>
          </ul>
          <p className="muted">Next: open <b>Live Show</b>, arm output and press cue buttons. Everything is visible in the output monitor first.</p>
        </div>
      )}
    </Modal>
  );
}
