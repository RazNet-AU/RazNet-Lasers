import type { DacConfig } from '../../shared/types';
import { defaultDacConfig } from '../../shared/defaults';
import { useApp } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { Check, NumberInput, promptDialog, confirmDialog } from '../components/ui';
import { OutputMonitor } from '../components/LaserView';

export function DacPage() {
  const st = useEngineStatus();
  const { projectors, saveProjector, dacConfigs, saveDacConfig, settings, saveSettings, toast } = useApp();
  const dacs = st?.dacs ?? [];
  const cfg = (key: string, name: string): DacConfig => dacConfigs.find((d) => d.key === key) ?? defaultDacConfig(key, name);
  return (
    <div className="page">
      <div className="page-head">
        <h1>DAC Management</h1>
        <button className="btn" onClick={() => engine.send({ t: 'scanDacs' })}>Rescan</button>
        <span className="muted small">Helios DACs are detected automatically (hot-plug polling every 1.5 s).</span>
        <div className="row right">
          <span className="muted small">Software simulators</span>
          <NumberInput value={settings.simulatorCount} min={0} max={8} step={1} width={50} onChange={(n) => saveSettings({ simulatorCount: Math.round(n) })} />
        </div>
      </div>
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>Network DACs (IDN)</h3>
        <div className="row">
          <Check label="Discover IDN network DACs (ILDA Digital Network, UDP 7255)" checked={settings.idnEnabled} onChange={(idnEnabled) => saveSettings({ idnEnabled })} />
          <span className="muted small">Extra hosts (unicast, comma separated)</span>
          <input type="text" style={{ width: 260 }} placeholder="e.g. 192.168.1.50" value={settings.idnHosts} onChange={(e) => saveSettings({ idnHosts: e.target.value })} />
        </div>
        <p className="muted small">Supports IDN-Stream laser projector services (network Helios-compatible DACs and other IDN devices). Windows may ask to allow network access the first time. Network DACs follow the same safety rules: they appear locked after reconnecting, and output stops when disarmed.</p>
      </div>
      {!dacs.some((d) => !d.simulated) && (
        <div className="banner info"><span>No Helios DAC connected. Requirements: Helios Laser DAC (USB) with the <b>WinUSB</b> driver. Current firmware installs it automatically on Windows 10/11; for older units use Zadig (select “Helios Laser DAC”, install WinUSB). Close other laser software that may hold the device. Network DACs: enable IDN discovery above.</span></div>
      )}
      <div className="col">
        {dacs.map((d) => {
          const c = cfg(d.key, d.name);
          const assigned = projectors.filter((p) => p.dacKey === d.key);
          return (
            <div key={d.key} className="panel">
              <h3>
                <span className={`dot ${d.state === 'streaming' ? 'danger' : d.state === 'error' || d.state === 'locked' ? 'warn' : d.simulated ? 'sim' : 'ok'}`} />
                <span style={{ color: 'var(--text)', fontSize: 14, textTransform: 'none', letterSpacing: 0 }}>{d.name}</span>
                {d.simulated ? <span className="badge sim">Simulated DAC – no laser output</span> : d.driver === 'idn' ? <span className="badge info">IDN network</span> : <span className="badge ok">Helios USB</span>}
                <span className={`badge ${d.state === 'streaming' ? 'danger' : d.state === 'error' ? 'warn' : d.state === 'locked' ? 'warn' : ''}`}>{d.state}</span>
                <span className="grow" />
                {d.outputPermitted ? <button className="btn sm" onClick={() => engine.send({ t: 'enableDac', key: d.key, enabled: false })}>Lock output</button>
                  : <button className="btn sm warn" onClick={async () => { if (await confirmDialog(`Re-enable output on ${d.name}?`, 'The DAC was reconnected or locked. Check the projector before allowing output again. Output still requires the system to be armed.', { okLabel: 'Enable' })) engine.send({ t: 'enableDac', key: d.key, enabled: true }); }}>Enable output</button>}
                {d.driver === 'helios' && <button className="btn sm" onClick={async () => { const n = await promptDialog('Rename DAC (stored in the Helios)', d.name); if (n) { engine.send({ t: 'renameDac', key: d.key, name: n }); toast('Name sent to DAC – reconnect it to apply', 'info'); } }}>Rename</button>}
              </h3>
              <div className="grid" style={{ gridTemplateColumns: '1.2fr 1fr 300px' }}>
                <div className="kv">
                  <span>Key</span><span className="mono">{d.key}</span>
                  <span>Driver</span><span>{d.driver}</span>
                  <span>Firmware</span><span>{d.firmware}</span>
                  <span>USB address</span><span>{d.busAddress}</span>
                  <span>Limits</span><span>{d.maxPoints} pts/frame · {d.maxPps} pps</span>
                  <span>Frame rate</span><span>{d.fps} fps</span>
                  <span>Point rate</span><span>{d.pps.toLocaleString()} pps</span>
                  <span>Frames sent</span><span>{d.framesSent.toLocaleString()}</span>
                  <span>Points sent</span><span>{d.pointsSent.toLocaleString()}</span>
                  <span>USB errors</span><span className={d.usbErrors ? 'warn-text' : ''}>{d.usbErrors}</span>
                  <span>Last error</span><span className="small">{d.lastError ?? '–'}</span>
                </div>
                <div className="col">
                  <b className="small muted">CONFIGURATION</b>
                  <Check label="Single-frame mode (DAC goes idle/blank if the engine stops)" checked={c.singleFrameMode} onChange={(singleFrameMode) => saveDacConfig({ ...c, singleFrameMode })} />
                  <Check label="Use shutter output on arm / disarm" checked={c.useShutter} onChange={(useShutter) => saveDacConfig({ ...c, useShutter })} />
                  {assigned.length > 1 && <span className="badge info">{assigned.length} projectors – output as merged zones</span>}
                  <b className="small muted" style={{ marginTop: 6 }}>ASSIGNED PROJECTOR</b>
                  <select value={assigned[0]?.id ?? ''} onChange={async (e) => {
                    for (const p of assigned) await saveProjector({ ...p, dacKey: null });
                    const p = projectors.find((x) => x.id === e.target.value);
                    if (p) await saveProjector({ ...p, dacKey: d.key });
                  }}>
                    <option value="">– none –</option>
                    {projectors.map((p) => <option key={p.id} value={p.id}>{p.name}{p.dacKey && p.dacKey !== d.key ? ` (currently ${p.dacKey})` : ''}</option>)}
                  </select>
                  <span className="muted small">Scan rate, scaling, offsets, rotation, colour calibration, inversion and blanking are configured per projector in Laser Setup.</span>
                  <b className="small muted" style={{ marginTop: 6 }}>TEST OUTPUT</b>
                  <div className="row">
                    <button className="btn sm danger" disabled={!st?.safety.armed || !assigned[0]} onClick={() => engine.send({ t: 'testPattern', projectorId: assigned[0].id, on: true })}>Test pattern</button>
                    <button className="btn sm" onClick={() => engine.send({ t: 'testPattern', projectorId: null, on: false })}>Stop test</button>
                    {!st?.safety.armed && <span className="muted small">requires armed output</span>}
                  </div>
                </div>
                {assigned[0] ? <OutputMonitor projectorId={assigned[0].id} height={200} /> : <div className="empty-state">No projector assigned</div>}
              </div>
            </div>
          );
        })}
        {!dacs.length && <div className="empty-state">No DACs. Increase the simulator count or connect a Helios DAC.</div>}
      </div>
    </div>
  );
}
