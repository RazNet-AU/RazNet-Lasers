import { describe, expect, it } from 'vitest';
import { applyColourFader, applyFxAmount, applyZoom, colourFromFader } from '../src/shared/overlay';
import { newEffect } from '../src/shared/effects';
import { EngineCore } from '../src/engine/core';
import { defaultCue, defaultProjector, defaultSettings, defaultShow } from '../src/shared/defaults';
import type { LaserPoint } from '../src/shared/types';
import type { MidiEvent } from '../src/shared/midi';

const P = (x: number, y: number): LaserPoint => ({ x, y, r: 1, g: 0, b: 0, blank: false });

describe('overlay maths', () => {
  it('FX amount blends dry and wet', () => {
    const pts = [P(0.5, 0)];
    const fx = [newEffect('scale', { x: 2, y: 2 })];
    const full = applyFxAmount(pts, fx, 1, 0)[0];
    const half = applyFxAmount(pts, fx, 0.5, 0)[0];
    expect(applyFxAmount(pts, fx, 0, 0)).toBe(pts);
    expect(half.x).toBeCloseTo((0.5 + full.x) / 2);
  });

  it('colour fader: 0 keeps colours, middle is a hue, top is white', () => {
    expect(colourFromFader(0)).toBeNull();
    expect(colourFromFader(1)).toEqual([1, 1, 1]);
    const [q] = applyColourFader([{ ...P(0, 0), r: 0.5 }], 0.3); // a third of the way round: green
    expect(q.g).toBeCloseTo(0.5);
    expect(q.r).toBeCloseTo(0);
  });
});

function setup() {
  const core = new EngineCore();
  const p = { ...defaultProjector('P', 'sim:1'), id: 'p' };
  const cue = defaultCue({ id: 'c1', name: 'Circle', content: { kind: 'generator', generator: 'circle', params: { color: '#ff0000' } } });
  core.settings = {
    ...defaultSettings(), simulatorCount: 0, midiEnabled: true,
    midiControls: [
      { id: 'm1', binding: { type: 'cc', channel: -1, number: 1 }, cueId: 'c1', param: 'level' },
      { id: 'm2', binding: { type: 'cc', channel: -1, number: 2 }, cueId: 'c1', param: 'colour' },
      { id: 'm3', binding: { type: 'cc', channel: -1, number: 3 }, cueId: null, param: 'fxAmount' },
    ],
  };
  core.projectors = [p];
  core.handle({ t: 'loadShow', show: defaultShow(), cues: [cue] });
  const midi = (number: number, value: number) => (core as unknown as { onMidi(e: MidiEvent, port: string): void }).onMidi({ type: 'cc', channel: 0, number, value, on: value >= 64 }, 'test');
  const running = () => core.scene.live.some((i) => i.cue.id === 'c1' && i.outStart === null);
  return { core, midi, running };
}

describe('zoom and brightness', () => {
  it('zoom fader: centre is 100 %, ends are 0 % and 200 %', () => {
    const pts = [P(0.4, -0.2)];
    expect(applyZoom(pts, 0.5)).toBe(pts);
    expect(applyZoom(pts, 1)[0].x).toBeCloseTo(0.8);
    expect(applyZoom(pts, 0.25)[0].y).toBeCloseTo(-0.1);
  });

  it('brightness dims a playback without stopping it; MIDI maps zoom and brightness', () => {
    const { core, running } = setup();
    core.settings.midiControls.push(
      { id: 'm4', binding: { type: 'cc', channel: -1, number: 4 }, cueId: 'c1', param: 'brightness' },
      { id: 'm5', binding: { type: 'cc', channel: -1, number: 5 }, cueId: 'c1', param: 'zoom' },
      { id: 'm6', binding: { type: 'cc', channel: -1, number: 6 }, cueId: null, param: 'zoom' },
    );
    const midi = (number: number, value: number) => (core as unknown as { onMidi(e: MidiEvent, port: string): void }).onMidi({ type: 'cc', channel: 0, number, value, on: value >= 64 }, 'test');
    core.handle({ t: 'cueGo', cueId: 'c1' });
    core.scene.advance(5);
    const proj = core.projectors[0];
    const peak = () => Math.max(0, ...core.scene.compose(proj, core.projectors, { enabled: false, T: 0 }, false).points.map((q) => q.r));
    const ext = () => Math.max(0, ...core.scene.compose(proj, core.projectors, { enabled: false, T: 0 }, false).points.filter((q) => !q.blank).map((q) => Math.abs(q.x)));
    const fullPeak = peak(), fullExt = ext();
    midi(4, 0);
    expect(running()).toBe(true); // brightness 0 does not stop the cue
    expect(peak()).toBeLessThan(0.01);
    midi(4, 127);
    expect(peak()).toBeCloseTo(fullPeak);
    midi(5, 127); // 200 %
    expect(ext()).toBeCloseTo(fullExt * 2, 2);
    midi(5, 0);
    expect(ext()).toBeLessThan(0.01);
    midi(6, 127);
    expect(core.scene.masterOverlay.zoom).toBe(1);
  });
});

describe('playback overlays', () => {
  it('a MIDI level fader starts, scales and stops its playback', () => {
    const { core, midi, running } = setup();
    midi(1, 0);
    expect(running()).toBe(false);
    midi(1, 64);
    expect(running()).toBe(true);
    expect(core.scene.overlays.get('c1')?.level).toBeCloseTo(64 / 127);
    midi(1, 0);
    expect(running()).toBe(false);
    // firing the cue another way brings it back at full level
    core.handle({ t: 'cueGo', cueId: 'c1' });
    expect(core.scene.overlays.get('c1')?.level).toBe(1);
  });

  it('MIDI colour and master FX amount faders set the overlay', () => {
    const { core, midi } = setup();
    midi(2, 127);
    expect(core.scene.overlays.get('c1')?.colour).toBe(1);
    midi(3, 0);
    expect(core.scene.masterOverlay.fxAmount).toBe(0);
  });

  it('overlay FX apply to one playback only', () => {
    const { core } = setup();
    const other = defaultCue({ id: 'c2', name: 'Square', stack: true, content: { kind: 'generator', generator: 'circle', params: { color: '#ff0000' } } });
    core.handle({ t: 'updateCues', cues: [other] });
    core.handle({ t: 'cueGo', cueId: 'c1' });
    core.handle({ t: 'cueGo', cueId: 'c2' });
    core.scene.advance(5);
    const proj = core.projectors[0];
    const before = core.scene.compose(proj, core.projectors, { enabled: false, T: 0 }, false).points;
    core.handle({ t: 'overlay', cueId: 'c1', patch: { colour: 0.3 } }); // green on c1 only
    const after = core.scene.compose(proj, core.projectors, { enabled: false, T: 0 }, false).points;
    const lit = (pts: LaserPoint[]) => pts.filter((q) => !q.blank && q.r + q.g + q.b > 0.01);
    const greenOnly = (pts: LaserPoint[]) => lit(pts).filter((q) => q.g > 0.01 && q.r < 0.01 && q.b < 0.01).length;
    expect(greenOnly(after)).toBeGreaterThan(greenOnly(before));
    expect(greenOnly(after)).toBeLessThan(lit(after).length); // c2 keeps its colours
  });
});
