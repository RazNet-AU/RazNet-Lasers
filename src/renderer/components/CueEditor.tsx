import { useMemo, useState } from 'react';
import type { ContentRef, Cue, EffectInstance, Preset } from '../../shared/types';
import { EFFECTS, EFFECT_MAP, newEffect } from '../../shared/effects';
import { GENERATORS, GENERATOR_MAP } from '../../shared/generators';
import { renderCue } from '../../shared/content';
import { deepClone, defaultsFor, uid } from '../../shared/util';
import { useApp, uiAssets } from '../lib/store';
import { captureNextKey, keyLabel, midiLearn, bindingLabel } from '../lib/control';
import { MidiLearnButton } from './PlaybackControls';
import { renderThumbnail } from '../lib/render';
import { LaserView } from './LaserView';
import { Check, Field, Modal, NumberInput, ParamEditor, Select, Tabs, promptDialog } from './ui';

export function ContentEditor(props: { value: ContentRef; onChange: (c: ContentRef) => void; beamWarning?: boolean }) {
  const assets = useApp((s) => s.assets);
  const c = props.value;
  const kind = c.kind;
  const gen = c.kind === 'generator' ? GENERATOR_MAP[c.generator] : null;
  return (
    <div className="col">
      <div className="row">
        <Select value={kind} onChange={(k) => props.onChange(k === 'generator' ? { kind: 'generator', generator: 'circle', params: defaultsFor(GENERATOR_MAP.circle.params) } : k === 'animation' ? { kind: 'animation', assetId: assets[0]?.id ?? '' } : { kind: 'none' })}
          options={[{ value: 'generator', label: 'Generator / effect pattern' }, { value: 'animation', label: 'Animation / graphic / ILDA' }, { value: 'none', label: 'Nothing (effects only)' }]} />
        {c.kind === 'generator' && (
          <select value={c.generator} onChange={(e) => { const g = GENERATOR_MAP[e.target.value]; props.onChange({ kind: 'generator', generator: g.id, params: { ...defaultsFor(g.params), ...pickCommon(c.params) } }); }}>
            {(['graphic', 'text', 'pattern', 'beam'] as const).map((cat) => (
              <optgroup key={cat} label={cat === 'beam' ? 'Beam effects (restricted)' : cat[0].toUpperCase() + cat.slice(1)}>
                {GENERATORS.filter((g) => g.category === cat).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        {c.kind === 'animation' && (
          <select value={c.assetId} onChange={(e) => props.onChange({ kind: 'animation', assetId: e.target.value })} style={{ minWidth: 220 }}>
            <option value="">– choose asset –</option>
            {assets.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.frameCount} fr · {a.kind})</option>)}
          </select>
        )}
      </div>
      {gen?.beam && <div className="banner warn small">Beam effect: only output on projectors where beams are explicitly permitted (Laser Setup → Safety). Never direct beams into audience areas.</div>}
      {gen && <div className="muted small">{gen.description}</div>}
      {c.kind === 'generator' && gen && <ParamEditor defs={gen.params} values={c.params} onChange={(p) => props.onChange({ ...c, params: p })} />}
    </div>
  );
}

function pickCommon(p: Record<string, unknown>) {
  const out: Record<string, string | number | boolean> = {};
  for (const k of ['color', 'rainbow']) if (p[k] !== undefined) out[k] = p[k] as string | boolean;
  return out;
}

export function EffectStack(props: { value: EffectInstance[]; onChange: (e: EffectInstance[]) => void; allowPresets?: boolean }) {
  const allPresets = useApp((s) => s.presets);
  const presets = allPresets.filter((p) => p.kind === 'effect');
  const savePreset = useApp((s) => s.savePreset);
  const toast = useApp((s) => s.toast);
  const [open, setOpen] = useState<string | null>(props.value[0]?.id ?? null);
  const list = props.value;
  const upd = (i: number, e: EffectInstance) => props.onChange(list.map((x, j) => (j === i ? e : x)));
  const move = (i: number, d: number) => { const l = list.slice(); const [x] = l.splice(i, 1); l.splice(Math.max(0, Math.min(l.length, i + d)), 0, x); props.onChange(l); };
  return (
    <div className="col">
      <div className="row">
        <select value="" onChange={(e) => { if (!e.target.value) return; const fx = newEffect(e.target.value); props.onChange([...list, fx]); setOpen(fx.id); }}>
          <option value="">+ Add effect…</option>
          {(['transform', 'motion', 'distortion', 'duplicate', 'colour', 'intensity', 'music'] as const).map((cat) => (
            <optgroup key={cat} label={cat[0].toUpperCase() + cat.slice(1)}>{EFFECTS.filter((f) => f.category === cat).map((f) => <option key={f.type} value={f.type}>{f.name}</option>)}</optgroup>
          ))}
        </select>
        {props.allowPresets !== false && (
          <>
            <select value="" onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (p) props.onChange([...list, ...(p.data as EffectInstance[]).map((x) => ({ ...deepClone(x), id: uid('fx') }))]); }}>
              <option value="">Load preset…</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button className="btn sm" disabled={!list.length} onClick={async () => {
              const name = await promptDialog('Save effect preset', 'My effect');
              if (!name) return;
              const p: Preset = { id: uid('pre_'), kind: 'effect', name, data: deepClone(list) };
              await savePreset(p);
              toast(`Preset "${name}" saved`, 'ok');
            }}>Save as preset</button>
          </>
        )}
      </div>
      {!list.length && <div className="dim small">No effects. Effects are applied in order, top to bottom.</div>}
      {list.map((fx, i) => {
        const def = EFFECT_MAP[fx.type];
        return (
          <div key={fx.id} className="panel" style={{ padding: 8, background: 'var(--panel2)' }}>
            <div className="row nowrap">
              <input type="checkbox" checked={fx.enabled} onChange={(e) => upd(i, { ...fx, enabled: e.target.checked })} />
              <b style={{ cursor: 'pointer', flex: 1 }} onClick={() => setOpen(open === fx.id ? null : fx.id)}>{open === fx.id ? '▾' : '▸'} {def?.name ?? fx.type}</b>
              <button className="btn sm icon" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button className="btn sm icon" onClick={() => move(i, 1)} disabled={i === list.length - 1}>↓</button>
              <button className="btn sm icon danger" onClick={() => props.onChange(list.filter((_, j) => j !== i))}>✕</button>
            </div>
            {open === fx.id && def && <div style={{ marginTop: 6 }}><ParamEditor defs={def.params} values={fx.params} onChange={(p) => upd(i, { ...fx, params: p })} /></div>}
          </div>
        );
      })}
    </div>
  );
}

export function cueThumbnail(cue: Cue): string | undefined {
  try {
    const r = renderCue(cue, 0.5, uiAssets);
    return r.points.length ? renderThumbnail(r.points, 96) : undefined;
  } catch { return undefined; }
}

export function CueEditor(props: { cue: Cue; onClose: () => void; onSaved?: (c: Cue) => void }) {
  const [cue, setCue] = useState<Cue>(() => deepClone(props.cue));
  const [tab, setTab] = useState<'general' | 'content' | 'effects' | 'playback' | 'triggers' | 'output' | 'dmx'>('content');
  const { projectors, cues, saveCue, toast } = useApp();
  const [listening, setListening] = useState<'key' | 'midi' | null>(null);
  const set = (p: Partial<Cue>) => setCue({ ...cue, ...p });
  const categories = useMemo(() => [...new Set(cues.map((c) => c.category))], [cues]);
  const keyConflict = cue.key ? cues.find((c) => c.key === cue.key && c.id !== cue.id) : undefined;
  const save = async () => {
    const c = { ...cue, thumbnail: cueThumbnail(cue) };
    await saveCue(c);
    toast(`Cue "${c.name}" saved`, 'ok');
    props.onSaved?.(c);
    props.onClose();
  };
  return (
    <Modal title={<>Edit cue: <span style={{ color: cue.color }}>{cue.name}</span></>} onClose={props.onClose} footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className="btn primary" onClick={save}>Save cue</button>
    </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 260px', gap: 14 }}>
        <div>
          <Tabs value={tab} onChange={setTab} tabs={[
            { id: 'general', label: 'General' }, { id: 'content', label: 'Content' }, { id: 'effects', label: `Effects (${cue.effects.length})` },
            { id: 'playback', label: 'Playback' }, { id: 'triggers', label: 'Triggers' }, { id: 'output', label: 'Output' }, { id: 'dmx', label: `DMX${cue.dmx?.length ? ` (${cue.dmx.length})` : ''}` },
          ]} />
          {tab === 'general' && (
            <div className="col">
              <div className="fields">
                <Field label="Name"><input type="text" value={cue.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                <Field label="Category">
                  <input type="text" list="cue-cats" value={cue.category} onChange={(e) => set({ category: e.target.value })} />
                  <datalist id="cue-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                </Field>
                <Field label="Group"><input type="text" value={cue.group ?? ''} onChange={(e) => set({ group: e.target.value })} /></Field>
                <Field label="Button colour"><input type="color" value={cue.color} onChange={(e) => set({ color: e.target.value })} /></Field>
              </div>
              <Field label="Description"><textarea rows={3} value={cue.description} onChange={(e) => set({ description: e.target.value })} /></Field>
              <Field label="Tags (comma separated)"><input type="text" value={cue.tags.join(', ')} onChange={(e) => set({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} /></Field>
            </div>
          )}
          {tab === 'content' && <ContentEditor value={cue.content} onChange={(content) => set({ content })} />}
          {tab === 'effects' && <EffectStack value={cue.effects} onChange={(effects) => set({ effects })} />}
          {tab === 'playback' && (
            <div className="col">
              <div className="fields">
                <Field label="Playback speed (×)"><NumberInput value={cue.speed} min={0} max={10} step={0.05} onChange={(speed) => set({ speed })} /></Field>
                <Field label="Duration (s, 0 = until stopped)"><NumberInput value={cue.durationSec} min={0} step={0.5} onChange={(durationSec) => set({ durationSec })} /></Field>
                <Field label="Intensity"><NumberInput value={cue.intensity} min={0} max={1} step={0.05} onChange={(intensity) => set({ intensity })} /></Field>
                <Field label="Fade in (ms)"><NumberInput value={cue.fadeInMs} min={0} step={50} onChange={(fadeInMs) => set({ fadeInMs })} /></Field>
                <Field label="Fade out (ms)"><NumberInput value={cue.fadeOutMs} min={0} step={50} onChange={(fadeOutMs) => set({ fadeOutMs })} /></Field>
                <Field label="Transition">
                  <Select value={cue.transition} onChange={(transition) => set({ transition })} options={[{ value: 'cut', label: 'Cut' }, { value: 'crossfade', label: 'Crossfade' }, { value: 'fadeThroughBlack', label: 'Fade through black' }]} />
                </Field>
                <Field label="Transition time (ms)"><NumberInput value={cue.transitionMs} min={0} step={50} onChange={(transitionMs) => set({ transitionMs })} /></Field>
              </div>
              <Check label="Loop animation (otherwise stops at the last frame)" checked={cue.loop} onChange={(loop) => set({ loop })} />
              <Check label="Stack – layer on top of other cues instead of replacing them" checked={cue.stack} onChange={(stack) => set({ stack })} />
            </div>
          )}
          {tab === 'triggers' && (
            <div className="col">
              <Field label="Trigger mode">
                <Select value={cue.triggerMode} onChange={(triggerMode) => set({ triggerMode })} options={[{ value: 'go', label: 'GO – press starts (re-press restarts)' }, { value: 'toggle', label: 'Toggle – press starts / stops' }, { value: 'flash', label: 'Flash – on while held' }]} />
              </Field>
              <div className="row">
                <span className="muted" style={{ width: 120 }}>Keyboard shortcut</span>
                <span className="badge info" style={{ minWidth: 50, textAlign: 'center' }}>{listening === 'key' ? 'press a key…' : keyLabel(cue.key) || 'none'}</span>
                <button className="btn sm" onClick={() => { setListening('key'); captureNextKey((k) => { setListening(null); set({ key: k === 'Escape' || k === 'Backspace' ? null : k }); }); }}>Assign key</button>
                <button className="btn sm" onClick={() => set({ key: null })}>Clear</button>
                {keyConflict && <span className="warn-text small">Also used by "{keyConflict.name}"</span>}
              </div>
              <div className="row">
                <span className="muted" style={{ width: 120 }}>MIDI</span>
                <span className="badge info" style={{ minWidth: 50, textAlign: 'center' }}>{listening === 'midi' ? 'send a note / CC…' : bindingLabel(cue.midi) || 'none'}</span>
                <button className="btn sm" onClick={() => { setListening('midi'); midiLearn((b) => { setListening(null); set({ midi: b }); }); }}>MIDI learn</button>
                <button className="btn sm" onClick={() => { midiLearn(null); setListening(null); set({ midi: null }); }}>Clear</button>
              </div>
              <div className="row">
                <span className="muted" style={{ width: 120 }}>MIDI faders</span>
                <span className="small muted">Level</span><MidiLearnButton cueId={cue.id} param="level" />
                <span className="small muted">Brightness</span><MidiLearnButton cueId={cue.id} param="brightness" />
                <span className="small muted">Zoom</span><MidiLearnButton cueId={cue.id} param="zoom" />
                <span className="small muted">FX amount</span><MidiLearnButton cueId={cue.id} param="fxAmount" />
                <span className="small muted">Colour</span><MidiLearnButton cueId={cue.id} param="colour" />
              </div>
              <p className="muted small">A level fader works like a console playback: raising it starts the cue and pulling it to zero stops it. Brightness dims without starting or stopping. Zoom: centre of the fader = 100 %. FX amount and colour act on the playback's overlay (Live → Playbacks). Right-click a mapping to clear it.</p>
              <p className="muted small">Cues can also be fired by clicking/touching cue buttons, by Stream Deck / Companion through the local control API (Settings → Remote control), or from timecode markers.</p>
            </div>
          )}
          {tab === 'dmx' && (
            <div className="col">
              <p className="muted small" style={{ margin: 0 }}>DMX channel levels sent over Art-Net while this cue plays – they fade in and out with the cue (e.g. a hazer burst, a light cue, a fog shot). Enable DMX output in Settings → OSC & DMX out.</p>
              {(cue.dmx ?? []).map((d, i) => (
                <div key={i} className="row nowrap">
                  <span className="muted small">Channel</span>
                  <NumberInput value={d.channel} min={1} max={512} step={1} width={64} onChange={(channel) => set({ dmx: (cue.dmx ?? []).map((x, j) => (j === i ? { ...x, channel: Math.round(channel) } : x)) })} />
                  <span className="muted small">Value</span>
                  <input type="range" min={0} max={255} value={d.value} onChange={(e) => set({ dmx: (cue.dmx ?? []).map((x, j) => (j === i ? { ...x, value: +e.target.value } : x)) })} />
                  <span className="mono small" style={{ width: 34 }}>{d.value}</span>
                  <button className="btn sm danger" onClick={() => set({ dmx: (cue.dmx ?? []).filter((_, j) => j !== i) })}>✕</button>
                </div>
              ))}
              <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ dmx: [...(cue.dmx ?? []), { channel: (cue.dmx?.length ?? 0) + 1, value: 255 }] })}>+ Add channel</button>
            </div>
          )}
          {tab === 'output' && (
            <div className="col">
              <Field label="Projectors (none selected = all projectors)">
                <div className="col">
                  {projectors.map((p) => <Check key={p.id} label={p.name} checked={cue.projectors.includes(p.id)} onChange={(v) => set({ projectors: v ? [...cue.projectors, p.id] : cue.projectors.filter((x) => x !== p.id) })} />)}
                </div>
              </Field>
              <Field label="Restrict to DAC">
                <select value={cue.dacKey ?? ''} onChange={(e) => set({ dacKey: e.target.value || null })}>
                  <option value="">Any DAC</option>
                  {[...new Set(projectors.map((p) => p.dacKey).filter(Boolean))].map((k) => <option key={k!} value={k!}>{k}</option>)}
                </select>
              </Field>
              <Field label="Scan rate override (pps, 0 = projector default)"><NumberInput value={cue.scanRate} min={0} max={65535} step={1000} onChange={(scanRate) => set({ scanRate })} /></Field>
              <p className="muted small">When set, the most recently started cue with an override sets the DAC scan rate for its projectors (useful for dense ILDA files authored for a specific scan speed).</p>
            </div>
          )}
        </div>
        <div className="col">
          <LaserView height={240} source={(t) => renderCue(cue, t * cue.speed, uiAssets).points} />
          <div className="muted small">Preview of the cue's content and effects. Projector geometry and safety limits are applied on output.</div>
        </div>
      </div>
    </Modal>
  );
}
