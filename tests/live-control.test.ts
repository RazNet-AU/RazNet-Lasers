import { describe, expect, it } from 'vitest';
import { BeatClock, setMusicProvider } from '../src/shared/beat';
import { OnsetDetector } from '../src/shared/onset';
import { applyEffects, newEffect } from '../src/shared/effects';
import { renderGenerator } from '../src/shared/generators';
import { encodeOsc, parseOsc } from '../src/shared/osc';
import { oscToCommands } from '../src/engine/osc';
import { mergeDmx } from '../src/engine/dmxOut';
import { ControlApi } from '../src/engine/api';
import { EngineCore } from '../src/engine/core';
import { SimulatedDac } from '../src/engine/dac/simulator';
import { defaultBank, defaultCue, defaultProjector, defaultSettings, defaultShow } from '../src/shared/defaults';

describe('Beat clock', () => {
  it('tap tempo sets BPM from the median interval and lands taps on beats', () => {
    const c = new BeatClock();
    [10, 10.5, 11, 11.5, 12].forEach((t) => c.tap(t));
    expect(c.bpm).toBeCloseTo(120, 3);
    expect(c.beatAt(12) % 1).toBeCloseTo(0, 5);
    expect(c.beatAt(12.25) - c.beatAt(12)).toBeCloseTo(0.5, 5);
    c.tap(20); // long gap restarts the tap sequence, keeping the tempo
    expect(c.bpm).toBeCloseTo(120, 3);
  });
  it('setBpm keeps the beat position continuous', () => {
    const c = new BeatClock();
    const before = c.beatAt(5);
    c.setBpm(90, 5);
    expect(c.beatAt(5)).toBeCloseTo(before, 6);
    expect(c.beatAt(7) - c.beatAt(5)).toBeCloseTo(3, 6);
  });
  it('follows MIDI clock (24 ppqn)', () => {
    const c = new BeatClock();
    c.midi(0xfa, 0);
    for (let i = 1; i <= 24 * 8; i++) c.midi(0xf8, (i * 0.5) / 24); // 120 BPM
    expect(c.bpm).toBeCloseTo(120, 0);
  });
  it('estimates tempo from audio onsets', () => {
    const c = new BeatClock();
    c.setBpm(100, 0);
    for (let i = 0; i < 24; i++) c.onset(1 + (i * 60) / 128);
    expect(Math.abs(c.bpm - 128)).toBeLessThan(2);
  });
});

describe('Onset detector', () => {
  it('detects kick drums in a synthesised 128 BPM track', () => {
    const sr = 48000, bpm = 128, seconds = 8;
    const buf = new Float32Array(sr * seconds);
    const beat = 60 / bpm;
    for (let i = 0; i < buf.length; i++) {
      const t = i / sr, tb = t % beat;
      const kick = tb < 0.2 ? Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-tb * 30)) * tb) * Math.exp(-tb * 14) * 0.8 : 0;
      const hat = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.05; // noise bed
      buf[i] = kick + hat;
    }
    const det = new OnsetDetector(sr, 1);
    let onsets = 0, level = 0;
    for (let i = 0; i < buf.length; i += 128) { const r = det.process(buf.subarray(i, i + 128)); onsets += r.onsets; level = r.level; }
    const expected = seconds / beat;
    expect(onsets).toBeGreaterThan(expected * 0.75);
    expect(onsets).toBeLessThan(expected * 1.25);
    expect(level).toBeGreaterThan(0);
  });
  it('works when injected as source text (AudioWorklet path)', () => {
    // eslint-disable-next-line no-new-func
    const Injected = new Function(`return (${OnsetDetector.toString()});`)() as typeof OnsetDetector;
    expect(new Injected(48000).process(new Float32Array(4800)).onsets).toBe(0);
  });
});

describe('Beat effects', () => {
  it('beat pulse is bright on the beat and dims after it', () => {
    let beat = 4;
    setMusicProvider(() => ({ bpm: 120, beat, level: 0.5, bass: 0.5 }));
    const pts = renderGenerator('circle', 0, { color: '#ffffff' });
    const on = applyEffects(pts, [newEffect('beatPulse', { depth: 1, decay: 8 })], 0).find((p) => !p.blank)!;
    beat = 4.6;
    const off = applyEffects(pts, [newEffect('beatPulse', { depth: 1, decay: 8 })], 0).find((p) => !p.blank)!;
    expect(on.r).toBeGreaterThan(0.9);
    expect(off.r).toBeLessThan(0.1);
    beat = 4.1;
    const big = applyEffects(pts, [newEffect('beatZoom', { kick: 0.5 })], 0).filter((p) => !p.blank);
    expect(Math.max(...big.map((p) => p.x))).toBeGreaterThan(0.6);
  });
});

describe('OSC', () => {
  const cue = defaultCue({ id: 'c1', name: 'Big Star', triggerMode: 'flash' });
  const show = defaultShow();
  show.banks = [defaultBank('B', 1, 2)];
  show.banks[0].slots[1] = 'c1';
  const target = { cues: new Map([['c1', cue]]), show, blackout: false, defaultFadeMs: 1500 };
  const cmds = (addr: string, ...args: (number | string)[]) => oscToCommands(parseOsc(encodeOsc(addr, args))[0], target);

  it('parses messages and bundles', () => {
    expect(parseOsc(encodeOsc('/raznet/master', [0.5]))[0]).toEqual({ address: '/raznet/master', args: [0.5] });
    const m1 = encodeOsc('/go'), m2 = encodeOsc('/tap');
    const bundle = new Uint8Array(16 + 4 + m1.length + 4 + m2.length);
    bundle.set(new TextEncoder().encode('#bundle'), 0);
    const v = new DataView(bundle.buffer);
    v.setInt32(16, m1.length); bundle.set(m1, 20);
    v.setInt32(20 + m1.length, m2.length); bundle.set(m2, 24 + m1.length);
    expect(parseOsc(bundle).map((m) => m.address)).toEqual(['/go', '/tap']);
    expect(parseOsc(new Uint8Array([1, 2, 3]))).toEqual([]);
  });
  it('maps addresses to safe engine commands', () => {
    expect(cmds('/raznet/go', 1)).toEqual([{ t: 'seqStep', dir: 1 }]);
    expect(cmds('/raznet/go', 0)).toEqual([]); // button release ignored
    expect(cmds('/cue/Big Star', 1)).toEqual([{ t: 'cueGo', cueId: 'c1', source: 'osc' }]);
    expect(cmds('/cue/c1', 0)).toEqual([{ t: 'cueRelease', cueId: 'c1' }]);
    expect(cmds('/bank/1/2')).toEqual([{ t: 'cueGo', cueId: 'c1', source: 'osc' }]);
    expect(cmds('/raznet/blackout')).toEqual([{ t: 'blackout', on: true }]);
    expect(cmds('/master', 0.3)[0]).toEqual({ t: 'master', intensity: expect.closeTo(0.3, 5) });
    expect(cmds('/bpm', 128)).toEqual([{ t: 'beatSet', bpm: 128 }]);
    expect(cmds('/timeline/seek', 12)).toEqual([{ t: 'clock', cmd: 'seek', time: 12 }]);
    expect(cmds('/arm', 1)).toEqual([]); // there is no way to arm over OSC
  });
});

describe('DMX output', () => {
  it('merges faders and cue levels highest-wins, scaled by cue intensity', () => {
    const u = mergeDmx([{ channel: 1, value: 100 }], [{ levels: [{ channel: 1, value: 255 }, { channel: 5, value: 200 }], intensity: 0.5 }, { levels: [{ channel: 5, value: 50 }], intensity: 1 }]);
    expect(u[0]).toBe(128);
    expect(u[4]).toBe(100);
    expect(mergeDmx([{ channel: 600, value: 255 }], [])[0]).toBe(0);
  });
});

describe('Remote API', () => {
  it('serves the remote page and lets this computer in without a PIN', async () => {
    const core = new EngineCore();
    const api = new ControlApi(core);
    api.configure({ apiEnabled: true, apiPort: 27931, apiLan: false, apiPin: '' });
    await new Promise((r) => setTimeout(r, 150));
    const page = await (await fetch('http://127.0.0.1:27931/')).text();
    expect(page).toContain('RazNet Remote');
    expect(page).toContain('E-STOP');
    const st = await (await fetch('http://127.0.0.1:27931/api/status')).json();
    expect(st.t).toBe('status');
    expect(api.status().lan).toBe(false);
    api.stop();
  });
  it('never enables LAN mode without a PIN', () => {
    const api = new ControlApi(new EngineCore());
    api.configure({ apiEnabled: true, apiPort: 27932, apiLan: true, apiPin: '' });
    expect(api.status().lan).toBe(false);
    api.stop();
  });
});

describe('Commissioning test pattern', () => {
  it('caps test-pattern output at the requested low power', () => {
    const core = new EngineCore();
    const p = { ...defaultProjector('P', 'sim:1'), id: 'p' };
    core.settings = { ...defaultSettings(), simulatorCount: 0 };
    core.projectors = [p];
    core.armed = true;
    core.handle({ t: 'testPattern', projectorId: 'p', on: true, pattern: 'scanTest', power: 0.05 }, 'ui');
    const f = (core as unknown as { buildFrame(r: unknown): { points: { blank: boolean; r: number; g: number; b: number }[] } }).buildFrame({ dev: new SimulatedDac('sim:1', 's'), outputPermitted: true });
    const lit = f.points.filter((q) => !q.blank && q.r + q.g + q.b > 0);
    expect(lit.length).toBeGreaterThan(10);
    expect(Math.max(...lit.map((q) => Math.max(q.r, q.g, q.b)))).toBeLessThanOrEqual(0.05 + 1e-6);
    core.handle({ t: 'testPattern', projectorId: 'p', on: true, pattern: 'scanTest', power: 0.05 }, 'api');
    expect(core.testPower).toBe(0.05); // API cannot start or change the test pattern
  });
});

describe('DMX faders', () => {
  it('a changed saved fader value becomes live; live moves survive unrelated config pushes', () => {
    const core = new EngineCore();
    const base = { ...defaultSettings(), simulatorCount: 0 };
    const withFader = (value: number) => ({ ...base, dmxOut: { ...base.dmxOut, enabled: false, faders: [{ id: 'haze', name: 'Haze', channel: 1, value }] } });
    core.configure([], [], withFader(0));
    expect(core.status().dmxOut.faders.haze).toBe(0);
    core.configure([], [], withFader(128));
    expect(core.status().dmxOut.faders.haze).toBe(128);
    core.handle({ t: 'dmxFader', id: 'haze', value: 200 }, 'ui');
    core.configure([], [], withFader(128)); // e.g. an unrelated settings change
    expect(core.status().dmxOut.faders.haze).toBe(200);
  });
});
