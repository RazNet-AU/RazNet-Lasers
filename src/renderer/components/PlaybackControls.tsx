// Playback overlay controls: per-playback level / FX amount / colour faders with MIDI learn,
// and an overlay FX chain layered on top of a running cue.

import { useState } from 'react';
import type { EffectInstance, MidiControl } from '../../shared/types';
import { EFFECTS, EFFECT_MAP, newEffect } from '../../shared/effects';
import { colourFaderCss, defaultMasterOverlay, defaultOverlay, OVERLAY_PARAM_LABELS, type OverlayParam, type PlaybackOverlay } from '../../shared/overlay';
import { uid } from '../../shared/util';
import { engine, useEngineStatus } from '../lib/engine';
import { bindingLabel, midiLearn } from '../lib/control';
import { useApp } from '../lib/store';
import { ParamEditor } from './ui';

const HUE_TRACK = 'linear-gradient(90deg, #444 0%, #444 0.5%, #f00 1%, #ff0 15.5%, #0f0 30.5%, #0ff 45.5%, #00f 60.5%, #f0f 75.5%, #f00 90%, #fff 90.5%, #fff 100%)';

/** Learn / show / clear the MIDI fader mapped to one playback parameter (cueId null = master). */
export function MidiLearnButton(props: { cueId: string | null; param: OverlayParam }) {
  const { settings, saveSettings } = useApp();
  const [learning, setLearning] = useState(false);
  const controls = settings.midiControls ?? [];
  const mine = controls.find((c) => c.cueId === props.cueId && c.param === props.param);
  const learn = () => {
    if (learning) { midiLearn(null); setLearning(false); return; }
    setLearning(true);
    midiLearn((b) => {
      setLearning(false);
      // one control per target, and a physical fader drives only one target
      const rest = (useApp.getState().settings.midiControls ?? []).filter((c) => !(c.cueId === props.cueId && c.param === props.param)
        && !(c.binding.type === b.type && c.binding.number === b.number && c.binding.channel === b.channel));
      const mc: MidiControl = { id: uid('mc'), binding: b, cueId: props.cueId, param: props.param };
      void saveSettings({ midiControls: [...rest, mc] });
    });
  };
  const clear = (e: React.MouseEvent) => {
    e.preventDefault();
    if (mine) void saveSettings({ midiControls: controls.filter((c) => c !== mine) });
  };
  return (
    <button className={`btn sm ${learning ? 'warn' : mine ? 'on' : ''}`} style={{ minWidth: 62, fontSize: 11 }} onClick={learn} onContextMenu={clear}
      title={mine ? `Mapped to ${bindingLabel(mine.binding)} – click to re-learn, right-click to clear` : 'MIDI learn: click, then move a fader or knob'}>
      {learning ? 'move…' : mine ? bindingLabel(mine.binding) : 'MIDI'}
    </button>
  );
}

export function OverlayFader(props: { label: string; value: number; onChange: (v: number) => void; cueId: string | null; param: OverlayParam }) {
  const shown = props.param === 'zoom' ? props.value * 200 : props.value * 100;
  const colour = props.param === 'colour';
  return (
    <div className="row nowrap" style={{ gap: 6 }}>
      <span className="small muted" style={{ width: 68 }}>{props.label}</span>
      <input type="range" min={0} max={1} step={0.005} value={props.value} onChange={(e) => props.onChange(+e.target.value)}
        onDoubleClick={() => { if (props.param === 'zoom') props.onChange(0.5); }} title={props.param === 'zoom' ? 'Double-click to reset to 100 %' : undefined}
        style={{ flex: 1, minWidth: 60, ...(colour ? { background: HUE_TRACK, borderRadius: 4, height: 8 } : {}) }} />
      {colour
        ? <span className="swatch" title={props.value > 0.004 ? 'colour override' : 'original colours'} style={{ background: props.value > 0.004 ? colourFaderCss(props.value) : 'repeating-linear-gradient(45deg,#f00 0 3px,#0f0 3px 6px,#00f 6px 9px)', width: 16, height: 16 }} />
        : <span className="mono small" style={{ width: 34, textAlign: 'right' }}>{Math.round(shown)}%</span>}
      <MidiLearnButton cueId={props.cueId} param={props.param} />
    </div>
  );
}

/** Overlay FX chain editor (add / toggle / edit / remove). */
export function FxChain(props: { fx: EffectInstance[]; onChange: (fx: EffectInstance[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const { fx } = props;
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row">
        <select value="" onChange={(e) => { if (e.target.value) { const n = newEffect(e.target.value); props.onChange([...fx, n]); setOpen(n.id); } }}>
          <option value="">+ Add effect…</option>
          {EFFECTS.map((f) => <option key={f.type} value={f.type}>{f.name}</option>)}
        </select>
        {fx.length > 0 && <button className="btn sm" onClick={() => props.onChange([])}>Clear FX</button>}
      </div>
      {fx.map((f, i) => (
        <div key={f.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 4 }}>
          <div className="row nowrap">
            <button className={`btn sm ${f.enabled ? 'on' : ''}`} onClick={() => props.onChange(fx.map((x, j) => (j === i ? { ...x, enabled: !x.enabled } : x)))}>{f.enabled ? 'ON' : 'off'}</button>
            <b className="grow" style={{ cursor: 'pointer' }} onClick={() => setOpen(open === f.id ? null : f.id)}>{EFFECT_MAP[f.type]?.name ?? f.type}</b>
            <button className="btn sm icon danger" onClick={() => props.onChange(fx.filter((_, j) => j !== i))}>✕</button>
          </div>
          {open === f.id && EFFECT_MAP[f.type] && <ParamEditor defs={EFFECT_MAP[f.type].params} values={f.params} onChange={(p) => props.onChange(fx.map((x, j) => (j === i ? { ...x, params: p } : x)))} />}
        </div>
      ))}
    </div>
  );
}

export function useOverlay(cueId: string): PlaybackOverlay {
  const st = useEngineStatus();
  return { ...defaultOverlay(), ...st?.overlays?.[cueId] };
}

export function setOverlay(cueId: string | null, patch: Partial<PlaybackOverlay>) {
  engine.send({ t: 'overlay', cueId, patch });
}

/** Faders and overlay FX for one playback (cue). */
export function PlaybackOverlayPanel(props: { cueId: string }) {
  const ov = useOverlay(props.cueId);
  const set = (patch: Partial<PlaybackOverlay>) => setOverlay(props.cueId, patch);
  return (
    <div className="col" style={{ gap: 4, padding: '4px 0 6px 8px', borderLeft: '2px solid var(--line)', marginLeft: 4 }}>
      <OverlayFader label="Level" value={ov.level} onChange={(level) => set({ level })} cueId={props.cueId} param="level" />
      <OverlayFader label="Brightness" value={ov.brightness} onChange={(brightness) => set({ brightness })} cueId={props.cueId} param="brightness" />
      <OverlayFader label="Zoom" value={ov.zoom} onChange={(zoom) => set({ zoom })} cueId={props.cueId} param="zoom" />
      <OverlayFader label="FX amount" value={ov.fxAmount} onChange={(fxAmount) => set({ fxAmount })} cueId={props.cueId} param="fxAmount" />
      <OverlayFader label="Colour" value={ov.colour} onChange={(colour) => set({ colour })} cueId={props.cueId} param="colour" />
      <FxChain fx={ov.fx} onChange={(fx) => set({ fx })} />
      {(ov.fx.length > 0 || ov.colour > 0 || ov.fxAmount < 1 || ov.level < 1 || ov.brightness < 1 || Math.abs(ov.zoom - 0.5) > 0.001) && (
        <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => engine.send({ t: 'overlayClear', cueId: props.cueId })}>Reset playback</button>
      )}
    </div>
  );
}

/** Master FX amount and colour (over the live FX and everything playing). */
export function MasterOverlayFaders() {
  const st = useEngineStatus();
  const m = { ...defaultMasterOverlay(), ...st?.masterOverlay };
  return (
    <div className="col" style={{ gap: 4 }}>
      <OverlayFader label="Master" value={st?.master ?? 1} onChange={(level) => setOverlay(null, { level })} cueId={null} param="level" />
      <OverlayFader label="Zoom" value={m.zoom} onChange={(zoom) => setOverlay(null, { zoom })} cueId={null} param="zoom" />
      <OverlayFader label="FX amount" value={m.fxAmount} onChange={(fxAmount) => setOverlay(null, { fxAmount })} cueId={null} param="fxAmount" />
      <OverlayFader label="Colour" value={m.colour} onChange={(colour) => setOverlay(null, { colour })} cueId={null} param="colour" />
    </div>
  );
}

/** True when a playback has overlay FX / colour / a lowered fader (for badges). */
export function overlayActive(ov: PlaybackOverlay | undefined): boolean {
  return !!ov && (ov.fx.some((f) => f.enabled) || ov.colour > 0.004 || ov.level < 0.999 || (ov.brightness ?? 1) < 0.999 || Math.abs((ov.zoom ?? 0.5) - 0.5) > 0.001);
}

export const PARAM_LABEL = OVERLAY_PARAM_LABELS;
