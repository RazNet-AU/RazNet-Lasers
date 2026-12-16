import { useState } from 'react';
import type { LaserPoint, Projector, SafetyZone } from '../../shared/types';
import { defaultProjector } from '../../shared/defaults';
import { runPipeline } from '../../shared/pipeline';
import { renderGenerator } from '../../shared/generators';
import { renderCue } from '../../shared/content';
import { deepClone, uid } from '../../shared/util';
import { useApp, uiAssets } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { LaserView, OutputMonitor } from '../components/LaserView';
import { ZoneEditor } from '../components/ZoneEditor';
import { CommissionWizard } from '../components/CommissionWizard';
import { Check, Field, NumberInput, Slider, Tabs, confirmDialog } from '../components/ui';

export function LaserSetupPage() {
  const { projectors, saveProjector, deleteProjector, cues, toast } = useApp();
  const st = useEngineStatus();
  const [selId, setSelId] = useState<string | null>(projectors[0]?.id ?? null);
  const [tab, setTab] = useState<'general' | 'geometry' | 'colour' | 'optimise' | 'safety' | 'stage'>('general');
  const [src, setSrc] = useState('test');
  const [commission, setCommission] = useState(false);
  const p = projectors.find((x) => x.id === selId) ?? projectors[0];
  if (!p) return (
    <div className="page"><div className="page-head"><h1>Laser Setup</h1><button className="btn primary" onClick={async () => { const n = defaultProjector(); await saveProjector(n); setSelId(n.id); }}>+ Add projector</button></div></div>
  );
  const set = (patch: Partial<Projector>) => void saveProjector({ ...p, ...patch });
  const g = p.geometry, c = p.color, o = p.optimisation, s = p.safety;
  const testOn = st?.safety.testPattern;
  const dacs = st?.dacs ?? [];
  const sourcePts = (t: number) => (src === 'test' ? renderGenerator('testpattern', t, { size: 0.8 }) : src === 'grid' ? renderGenerator('grid', t, { size: 0.9, color: '#ffffff' }) : (() => { const cue = cues.find((x) => x.id === src); return cue ? renderCue(cue, t, uiAssets).points : []; })());

  return (
    <div className="page">
      <div className="page-head">
        <h1>Laser Setup</h1>
        <div className="row">{projectors.map((x) => <button key={x.id} className={`btn ${x.id === p.id ? 'on' : ''}`} onClick={() => setSelId(x.id)}>{x.name}{!x.enabled ? ' (off)' : ''}</button>)}</div>
        <button className="btn" onClick={async () => { const n = defaultProjector(`Projector ${projectors.length + 1}`); await saveProjector(n); setSelId(n.id); }}>+ Add projector</button>
        <button className="btn primary" onClick={() => setCommission(true)} title="Guided first power-up: DAC, safety checks, low-power test, orientation, colour, scanner tuning, zones, report">Commission…</button>
        {p.commissioned && <span className="badge ok" title={p.commissioned.report}>commissioned {new Date(p.commissioned.at).toLocaleDateString()}</span>}
        <button className="btn" onClick={async () => { const n = { ...deepClone(p), id: uid('proj_'), name: p.name + ' copy', dacKey: null }; await saveProjector(n); setSelId(n.id); }}>Duplicate</button>
        <button className="btn danger" disabled={projectors.length < 2} onClick={async () => { if (await confirmDialog(`Delete projector "${p.name}"?`, undefined, { danger: true, okLabel: 'Delete' })) { await deleteProjector(p.id); setSelId(null); } }}>Delete</button>
      </div>
      <div className="grid" style={{ gridTemplateColumns: '1fr 360px' }}>
        <div className="panel">
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'general', label: 'General' }, { id: 'geometry', label: 'Geometry' }, { id: 'colour', label: 'Colour' }, { id: 'optimise', label: 'Scan optimisation' }, { id: 'safety', label: 'Safety' }, { id: 'stage', label: 'Preview placement' }]} />
          {tab === 'general' && (
            <div className="col">
              <div className="fields">
                <Field label="Name"><input type="text" value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                <Field label="DAC assignment">
                  <select value={p.dacKey ?? ''} onChange={(e) => set({ dacKey: e.target.value || null })}>
                    <option value="">– none –</option>
                    {dacs.map((d) => <option key={d.key} value={d.key}>{d.name} {d.simulated ? '(simulated)' : '(Helios)'}</option>)}
                    {p.dacKey && !dacs.find((d) => d.key === p.dacKey) && <option value={p.dacKey}>{p.dacKey} (not connected)</option>}
                  </select>
                </Field>
                <Field label="Output channel"><NumberInput value={p.channel} min={0} max={0} step={1} onChange={(channel) => set({ channel })} /></Field>
                <Field label="Scan rate (pps)"><NumberInput value={p.scanRate} min={1000} max={65535} step={1000} onChange={(scanRate) => set({ scanRate })} /></Field>
                <Field label="Max frame rate (fps)"><NumberInput value={p.maxFps} min={10} max={500} step={5} onChange={(maxFps) => set({ maxFps })} /></Field>
              </div>
              <Check label="Projector enabled" checked={p.enabled} onChange={(enabled) => set({ enabled })} />
              <p className="muted small">Assign projectors to different DACs to run them independently; the same cue can drive multiple projectors, each with its own geometry and colour correction. Several enabled projectors on the <b>same DAC</b> act as <b>output zones</b>: each zone is rendered with its own geometry, colour, safety zones and beam permission, then merged into the DAC's frame (point budget is shared). Disable a projector entry to keep an alternative calibration without outputting it.</p>
            </div>
          )}
          {tab === 'geometry' && (
            <div>
              <Slider label="Scale X" value={g.scaleX} min={-1.5} max={1.5} onChange={(scaleX) => set({ geometry: { ...g, scaleX } })} />
              <Slider label="Scale Y" value={g.scaleY} min={-1.5} max={1.5} onChange={(scaleY) => set({ geometry: { ...g, scaleY } })} />
              <Slider label="Offset X" value={g.offsetX} min={-1} max={1} onChange={(offsetX) => set({ geometry: { ...g, offsetX } })} />
              <Slider label="Offset Y" value={g.offsetY} min={-1} max={1} onChange={(offsetY) => set({ geometry: { ...g, offsetY } })} />
              <Slider label="Rotation (°)" value={g.rotation} min={-180} max={180} step={0.5} onChange={(rotation) => set({ geometry: { ...g, rotation } })} />
              <Slider label="Keystone X (top vs bottom width)" value={g.keystoneX} min={-0.5} max={0.5} onChange={(keystoneX) => set({ geometry: { ...g, keystoneX } })} />
              <Slider label="Keystone Y (left vs right height)" value={g.keystoneY} min={-0.5} max={0.5} onChange={(keystoneY) => set({ geometry: { ...g, keystoneY } })} />
              <Slider label="Pincushion X (bowed left/right edges)" value={g.pincushionX ?? 0} min={-0.3} max={0.3} onChange={(pincushionX) => set({ geometry: { ...g, pincushionX } })} />
              <Slider label="Pincushion Y (bowed top/bottom edges)" value={g.pincushionY ?? 0} min={-0.3} max={0.3} onChange={(pincushionY) => set({ geometry: { ...g, pincushionY } })} />
              <div className="muted small">With the test pattern on: square up the frame with keystone, then straighten bowed edges with pincushion. If the colour bars read blue–green–red (left to right), tick <b>Invert X</b>.</div>
              <div className="row" style={{ marginTop: 6 }}>
                <Check label="Invert X" checked={g.invertX} onChange={(invertX) => set({ geometry: { ...g, invertX } })} />
                <Check label="Invert Y" checked={g.invertY} onChange={(invertY) => set({ geometry: { ...g, invertY } })} />
                <Check label="Swap X/Y" checked={g.swapXY} onChange={(swapXY) => set({ geometry: { ...g, swapXY } })} />
                <button className="btn sm right" onClick={() => set({ geometry: defaultProjector().geometry })}>Reset geometry</button>
              </div>
            </div>
          )}
          {tab === 'colour' && (
            <div>
              <Slider label="Red gain" value={c.red} min={0} max={1} onChange={(red) => set({ color: { ...c, red } })} />
              <Slider label="Green gain" value={c.green} min={0} max={1} onChange={(green) => set({ color: { ...c, green } })} />
              <Slider label="Blue gain" value={c.blue} min={0} max={1} onChange={(blue) => set({ color: { ...c, blue } })} />
              <Slider label="Gamma" value={c.gamma} min={0.3} max={3} onChange={(gamma) => set({ color: { ...c, gamma } })} />
              <Slider label="Min level (diode threshold)" value={c.minLevel} min={0} max={0.5} onChange={(minLevel) => set({ color: { ...c, minLevel } })} />
              <Slider label="Max brightness" value={c.maxBrightness} min={0} max={1} onChange={(maxBrightness) => set({ color: { ...c, maxBrightness } })} />
              <p className="muted small">Gains balance white; the minimum level lifts dim values above the point where analogue diodes turn on; max brightness is a hard ceiling applied after the master fader.</p>
            </div>
          )}
          {tab === 'optimise' && (
            <div>
              <Slider label="Max lit step (interpolation)" value={o.maxLitStep} min={0.005} max={0.2} step={0.005} onChange={(maxLitStep) => set({ optimisation: { ...o, maxLitStep } })} />
              <Slider label="Max blank step" value={o.maxBlankStep} min={0.01} max={0.5} step={0.01} onChange={(maxBlankStep) => set({ optimisation: { ...o, maxBlankStep } })} />
              <Slider label="Blank dwell before jump (pts)" value={o.blankDwellPre} min={0} max={30} step={1} onChange={(blankDwellPre) => set({ optimisation: { ...o, blankDwellPre } })} />
              <Slider label="Blank dwell after jump (pts)" value={o.blankDwellPost} min={0} max={30} step={1} onChange={(blankDwellPost) => set({ optimisation: { ...o, blankDwellPost } })} />
              <Slider label="Corner dwell (pts)" value={o.cornerDwell} min={0} max={20} step={1} onChange={(cornerDwell) => set({ optimisation: { ...o, cornerDwell } })} />
              <Slider label="Corner angle threshold (°)" value={o.cornerAngle} min={5} max={170} step={1} onChange={(cornerAngle) => set({ optimisation: { ...o, cornerAngle } })} />
              <Slider label="Colour shift / blanking delay (pts) – raise until line tails and gaps disappear" value={o.colorShift} min={0} max={20} step={1} onChange={(colorShift) => set({ optimisation: { ...o, colorShift } })} />
              <p className="muted small">Blanking behaviour: dwell points let galvos settle before/after blanked moves; colour shift delays colour relative to position to compensate scanner lag (adjust until lines start and end exactly at corners).</p>
            </div>
          )}
          {tab === 'safety' && <SafetyTab p={p} set={set} source={sourcePts} />}
          {tab === 'stage' && (
            <div>
              <p className="muted small">Position of this projector in the multi-projector stage preview (Dashboard / output monitor).</p>
              <Slider label="Stage X" value={p.preview.x} min={-1} max={1} onChange={(x) => set({ preview: { ...p.preview, x } })} />
              <Slider label="Stage Y" value={p.preview.y} min={-1} max={1} onChange={(y) => set({ preview: { ...p.preview, y } })} />
              <Slider label="Preview scale" value={p.preview.scale} min={0.1} max={2} onChange={(scale) => set({ preview: { ...p.preview, scale } })} />
              <Slider label="Preview rotation" value={p.preview.rotation} min={-180} max={180} step={1} onChange={(rotation) => set({ preview: { ...p.preview, rotation } })} />
              <OutputMonitor height={260} mode="stage" />
            </div>
          )}
        </div>
        <div className="col">
          <div className="panel">
            <h3>Calibration preview <span className="grow" />
              <select value={src} onChange={(e) => setSrc(e.target.value)} style={{ maxWidth: 150 }}><option value="test">Test pattern</option><option value="grid">Grid</option>{cues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select>
            </h3>
            <LaserView height={300} grid label={<span className="badge info">Pipeline preview · not output</span>}
              source={(t) => runPipeline(sourcePts(t), p, { containsBeams: false, master: 1, maxPoints: 4095, pps: p.scanRate }).points}
              footer={<span>with this projector's geometry, safety, optimisation & colour</span>} />
            <div className="row" style={{ marginTop: 8 }}>
              {testOn ? <button className="btn warn" onClick={() => engine.send({ t: 'testPattern', projectorId: p.id, on: false })}>Stop test output</button>
                : <button className="btn danger" disabled={!st?.safety.armed} onClick={() => { engine.send({ t: 'testPattern', projectorId: p.id, on: true }); toast('Test pattern output on ' + p.name, 'warn'); }}>Output test pattern</button>}
              {!st?.safety.armed && <span className="muted small">Arm output to send the test pattern to the DAC.</span>}
            </div>
          </div>
          <div className="panel"><h3>Live output – {p.name}</h3><OutputMonitor projectorId={p.id} height={220} /></div>
        </div>
      </div>
      {commission && <CommissionWizard projectorId={p.id} onClose={() => setCommission(false)} />}
    </div>
  );
}

function SafetyTab(props: { p: Projector; set: (p: Partial<Projector>) => void; source: (t: number) => LaserPoint[] }) {
  const { p, set } = props;
  const s = p.safety;
  const setZones = (zones: SafetyZone[]) => set({ safety: { ...s, zones } });
  return (
    <div className="col">
      <Slider label="Max output size" value={s.maxSize} min={0.05} max={1} onChange={(maxSize) => set({ safety: { ...s, maxSize } })} />
      <Slider label="Static beam protection (min lit extent)" value={s.minLitExtent} min={0} max={0.3} step={0.005} onChange={(minLitExtent) => set({ safety: { ...s, minLitExtent } })} />
      <div className="muted small">Frames whose lit area is smaller than this are blanked (prevents concentrated static beams). Ignored when beams are permitted.</div>
      <Check label={<b>Allow beam effects on this projector</b>} checked={s.allowBeams} onChange={async (allowBeams) => {
        if (allowBeams && !(await confirmDialog('Permit beam effects?', <div>Beam effects create static or slow-moving beams. Only enable this when the projector is mounted so that beams stay well above head height (per local regulations) and cannot reach the audience, with masking zones configured.</div>, { danger: true, okLabel: 'Permit beams' }))) return;
        set({ safety: { ...s, allowBeams } });
      }} />
      <hr />
      <ZoneEditor p={p} source={props.source} onChange={(patch) => set({ safety: { ...p.safety, ...patch } })} />
      <div className="row"><b>Masking zones</b><span className="muted small">Points inside a zone are blanked (e.g. audience area, balconies, cameras). Fine-tune values here.</span>
        <button className="btn sm right" onClick={() => setZones([...s.zones, { id: uid('z'), name: `Zone ${s.zones.length + 1}`, x1: -1, y1: -1, x2: 1, y2: -0.6, mode: 'mask' }])}>+ Add zone</button>
      </div>
      {s.zones.map((z, i) => (
        <div key={z.id} className="row" style={{ background: 'var(--panel2)', padding: 6, borderRadius: 6 }}>
          <input type="text" value={z.name} style={{ width: 110 }} onChange={(e) => setZones(s.zones.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          {(['x1', 'y1', 'x2', 'y2'] as const).map((k) => <Field key={k} label={k}><NumberInput value={z[k]} min={-1} max={1} step={0.05} width={60} onChange={(v) => setZones(s.zones.map((x, j) => (j === i ? { ...x, [k]: v } : x)))} /></Field>)}
          <button className="btn sm danger" onClick={() => setZones(s.zones.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
    </div>
  );
}
