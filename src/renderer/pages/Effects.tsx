import { useState } from 'react';
import type { ContentRef, Cue, EffectInstance, Preset } from '../../shared/types';
import { EFFECTS, applyEffects, newEffect } from '../../shared/effects';
import { GENERATORS, GENERATOR_MAP } from '../../shared/generators';
import { renderContent } from '../../shared/content';
import { defaultCue } from '../../shared/defaults';
import { defaultsFor, deepClone, uid } from '../../shared/util';
import { useApp, uiAssets } from '../lib/store';
import { engine } from '../lib/engine';
import { LaserView, OutputMonitor } from '../components/LaserView';
import { ContentEditor, EffectStack, cueThumbnail } from '../components/CueEditor';
import { ParamEditor, Slider, Tabs, promptDialog } from '../components/ui';

export function EffectsPage() {
  const [tab, setTab] = useState<'fx' | 'beams'>('fx');
  return (
    <div className="page">
      <div className="page-head"><h1>Effects</h1></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'fx', label: 'Effects engine' }, { id: 'beams', label: 'Beam & live effects library' }]} />
      {tab === 'fx' ? <FxLab /> : <BeamLibrary />}
    </div>
  );
}

function FxLab() {
  const { cues, saveCue, presets, deletePreset, toast, saveCues } = useApp();
  const [source, setSource] = useState<ContentRef>({ kind: 'generator', generator: 'star', params: defaultsFor(GENERATOR_MAP.star.params) });
  const [fx, setFx] = useState<EffectInstance[]>([newEffect('rotate', { speed: 0.2 }), newEffect('colorCycle')]);
  const [target, setTarget] = useState('');
  const fxPresets = presets.filter((p) => p.kind === 'effect');
  return (
    <div className="grid" style={{ gridTemplateColumns: '1fr 1.1fr 300px' }}>
      <div className="col">
        <div className="panel">
          <h3>Source content</h3>
          <ContentEditor value={source} onChange={setSource} />
        </div>
        <div className="panel">
          <h3>Effect presets</h3>
          {!fxPresets.length && <div className="dim small">Save an effect stack as a preset to reuse it.</div>}
          {fxPresets.map((p) => (
            <div key={p.id} className="row" style={{ padding: '3px 0' }}>
              <b className="grow">{p.name}</b><span className="muted small">{(p.data as EffectInstance[]).length} fx</span>
              <button className="btn sm" onClick={() => setFx((p.data as EffectInstance[]).map((e) => ({ ...deepClone(e), id: uid('fx') })))}>Load</button>
              <button className="btn sm danger" onClick={() => deletePreset(p.id)}>✕</button>
            </div>
          ))}
        </div>
      </div>
      <div className="panel">
        <h3>Effect stack ({fx.length})</h3>
        <EffectStack value={fx} onChange={setFx} />
      </div>
      <div className="col">
        <LaserView height={280} source={(t) => applyEffects(renderContent(source, t, true, uiAssets).points, fx, t)} />
        <div className="panel">
          <h3>Use</h3>
          <div className="col">
            <button className="btn primary" onClick={async () => {
              const name = await promptDialog('New cue name', 'FX Cue');
              if (!name) return;
              const c = defaultCue({ name, content: deepClone(source), effects: deepClone(fx), category: 'Effects' });
              c.thumbnail = cueThumbnail(c);
              await saveCue(c);
              toast(`Cue "${name}" created`, 'ok');
            }}>Save as new cue</button>
            <div className="row nowrap">
              <select value={target} onChange={(e) => setTarget(e.target.value)} className="grow"><option value="">Add stack to cue…</option>{cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <button className="btn" disabled={!target} onClick={async () => { const c = cues.find((x) => x.id === target)!; await saveCues([{ ...c, effects: [...c.effects, ...deepClone(fx).map((e) => ({ ...e, id: uid('fx') }))] }]); toast(`Effects added to "${c.name}"`, 'ok'); }}>Add</button>
            </div>
            <button className="btn" onClick={() => { engine.send({ t: 'liveFx', effects: fx.filter((f) => f.enabled) }); toast('Effect stack applied as live FX over all output', 'info'); }}>Apply as live FX (all output)</button>
            <button className="btn" onClick={() => engine.send({ t: 'liveFx', effects: [] })}>Clear live FX</button>
            <button className="btn" onClick={async () => { const name = await promptDialog('Preset name', 'My preset'); if (name) { await useApp.getState().savePreset({ id: uid('pre_'), kind: 'effect', name, data: deepClone(fx) } as Preset); toast('Preset saved', 'ok'); } }}>Save stack as preset</button>
          </div>
        </div>
        <div className="panel"><h3>Available effects</h3><div className="small muted">{EFFECTS.map((e) => e.name).join(' · ')}</div></div>
      </div>
    </div>
  );
}

function BeamLibrary() {
  const { projectors, saveCue, toast } = useApp();
  const [cat, setCat] = useState<'beam' | 'pattern' | 'graphic' | 'text'>('beam');
  const [genId, setGenId] = useState('beamFan');
  const g = GENERATOR_MAP[genId];
  const [params, setParams] = useState(() => defaultsFor(g.params));
  const [intensity, setIntensity] = useState(1);
  const [duration, setDuration] = useState(0);
  const [live, setLive] = useState(false);
  const permitted = projectors.filter((p) => p.safety.allowBeams);
  const liveCue = (): Cue => defaultCue({ id: 'quick_beamlab', name: `${g.name} (live)`, content: { kind: 'generator', generator: g.id, params }, intensity, durationSec: duration, category: 'Quick' });
  const pick = (id: string) => { setGenId(id); setParams(defaultsFor(GENERATOR_MAP[id].params)); };
  const update = (p: typeof params) => {
    setParams(p);
    if (live) engine.send({ t: 'updateCues', cues: [{ ...liveCue(), content: { kind: 'generator', generator: g.id, params: p } }] });
  };
  return (
    <div className="grid" style={{ gridTemplateColumns: '240px 1fr 340px' }}>
      <div className="panel">
        <Tabs value={cat} onChange={(c) => { setCat(c); const first = GENERATORS.find((x) => x.category === c); if (first) pick(first.id); }} tabs={[{ id: 'beam', label: 'Beams' }, { id: 'pattern', label: 'Patterns' }, { id: 'graphic', label: 'Geometric' }, { id: 'text', label: 'Text' }]} />
        <div className="list">
          {GENERATORS.filter((x) => x.category === cat).map((x) => (
            <div key={x.id} className={`list-item ${x.id === genId ? 'sel' : ''}`} onClick={() => pick(x.id)}>{x.name}{x.beam && <span className="badge warn right">beam</span>}</div>
          ))}
        </div>
      </div>
      <div className="panel">
        <h3>{g.name} <span className="grow" />{g.beam && <span className="badge warn">beam – restricted</span>}</h3>
        <div className="muted small" style={{ marginBottom: 8 }}>{g.description}</div>
        <ParamEditor defs={g.params} values={params} onChange={update} />
        <Slider label="Intensity" value={intensity} min={0} max={1} onChange={setIntensity} />
        <Slider label="Effect duration (s, 0 = hold)" value={duration} min={0} max={60} step={0.5} onChange={setDuration} />
        {g.beam && (
          <div className="banner warn small" style={{ marginTop: 10 }}>
            Beam effects concentrate laser power into static or slow-moving beams. They are only output on projectors with “Allow beams” enabled
            ({permitted.length ? permitted.map((p) => p.name).join(', ') : 'none currently'}). Keep beams well above head height, never scan the audience, and use haze responsibly.
          </div>
        )}
      </div>
      <div className="col">
        <LaserView height={260} source={(t) => renderContent({ kind: 'generator', generator: g.id, params }, t, true, uiAssets).points.map((q) => ({ ...q, r: q.r * intensity, g: q.g * intensity, b: q.b * intensity }))} />
        <div className="panel">
          <div className="col">
            {!live ? <button className="btn primary big" onClick={() => { const c = liveCue(); engine.send({ t: 'updateCues', cues: [c] }); engine.send({ t: 'cueGo', cueId: c.id, source: 'beamlab' }); setLive(true); }}>▶ Run live (adjust while running)</button>
              : <button className="btn big" onClick={() => { engine.send({ t: 'cueStop', cueId: 'quick_beamlab' }); setLive(false); }}>■ Stop live effect</button>}
            <button className="btn" onClick={async () => { const name = await promptDialog('Cue name', g.name); if (!name) return; const c = defaultCue({ name, content: { kind: 'generator', generator: g.id, params: deepClone(params) }, intensity, durationSec: duration, category: g.beam ? 'Beams' : 'Patterns' }); c.thumbnail = cueThumbnail(c); await saveCue(c); toast(`Cue "${name}" saved`, 'ok'); }}>Save as cue</button>
            <div className="muted small">Live output still requires output to be armed and respects all projector safety limits.</div>
          </div>
        </div>
        <OutputMonitor height={200} compact />
      </div>
    </div>
  );
}
