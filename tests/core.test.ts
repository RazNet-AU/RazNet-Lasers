import { describe, expect, it } from 'vitest';
import { parseIlda, writeIlda, ildaToAnimation } from '../src/shared/ilda';
import { encodeHeliosFrame, FLAG_SINGLE_MODE } from '../src/engine/dac/helios';
import { framesToTc, tcToFrames, secondsToTc, parseTc, formatTc } from '../src/shared/timecode';
import { runPipeline, optimise } from '../src/shared/pipeline';
import { defaultProjector, defaultCue, defaultShow } from '../src/shared/defaults';
import { GENERATORS, renderGenerator } from '../src/shared/generators';
import { EFFECTS, applyEffects, newEffect } from '../src/shared/effects';
import { frameToPoints, pointsToFrame, ellipsePath } from '../src/shared/frames';
import { LtcDecoder } from '../src/shared/ltc';
import { Scene } from '../src/engine/scene';
import { EngineAssets } from '../src/engine/assets';
import { ShowClock } from '../src/engine/clock';
import { SimulatedDac } from '../src/engine/dac/simulator';
import type { LaserPoint } from '../src/shared/types';

const square: LaserPoint[] = [
  { x: -0.5, y: -0.5, r: 0, g: 0, b: 0, blank: true },
  { x: -0.5, y: -0.5, r: 1, g: 0, b: 0, blank: false },
  { x: 0.5, y: -0.5, r: 0, g: 1, b: 0, blank: false },
  { x: 0.5, y: 0.5, r: 0, g: 0, b: 1, blank: false },
  { x: -0.5, y: 0.5, r: 1, g: 1, b: 1, blank: false },
];

describe('ILDA', () => {
  for (const format of [0, 1, 4, 5] as const) {
    it(`round-trips format ${format}`, () => {
      const bytes = writeIlda([square, square.slice(0, 3)], { format, name: 'TEST' });
      const { frames, warnings } = parseIlda(bytes);
      expect(warnings).toEqual([]);
      expect(frames.length).toBe(2);
      expect(frames[0].points.length).toBe(5);
      expect(frames[0].name).toBe('TEST');
      expect(frames[0].points[0].blank).toBe(true);
      expect(frames[0].points[2].x).toBeCloseTo(0.5, 3);
      expect(frames[0].points[3].y).toBeCloseTo(0.5, 3);
      if (format === 4 || format === 5) {
        expect(frames[0].points[2].g).toBeCloseTo(1, 2);
        expect(frames[0].points[3].b).toBeCloseTo(1, 2);
      }
    });
  }
  it('writes the standard header layout', () => {
    const b = writeIlda([square], { format: 5 });
    expect(String.fromCharCode(...b.slice(0, 4))).toBe('ILDA');
    expect(b[7]).toBe(5);
    expect((b[24] << 8) | b[25]).toBe(5); // record count, big endian
    // status byte of last point has the last-point bit
    const lastStatus = b[32 + 4 * 8 + 4];
    expect(lastStatus & 0x80).toBe(0x80);
    // end-of-file header with 0 records
    expect((b[b.length - 8] << 8) | b[b.length - 7]).toBe(0);
  });
  it('converts to an editable animation and back', () => {
    const { animation } = ildaToAnimation(writeIlda([square]), 'sq');
    expect(animation.frames[0].paths.length).toBe(1);
    const pts = frameToPoints(animation.frames[0]);
    expect(pts.filter((p) => !p.blank).length).toBe(4);
  });
  it('reports truncated files instead of throwing', () => {
    const b = writeIlda([square]);
    const r = parseIlda(b.slice(0, 40));
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe('Helios protocol encoding', () => {
  it('packs points as 12-bit x/y + rgbi + 5 byte trailer', () => {
    const buf = encodeHeliosFrame([{ x: 1, y: -1, r: 1, g: 0.5, b: 0, blank: false }, { x: -1, y: 1, r: 1, g: 1, b: 1, blank: true }], 30000, FLAG_SINGLE_MODE);
    expect(buf.length).toBe(2 * 7 + 5);
    // point 0: x = 4095, y = 0
    expect(buf[0]).toBe(4095 >> 4);
    expect(buf[1]).toBe(((4095 & 0x0f) << 4) | 0);
    expect(buf[2]).toBe(0);
    expect(buf[3]).toBe(255);
    expect(buf[4]).toBe(128);
    expect(buf[6]).toBe(255); // intensity = max channel
    // point 1 blank: colours forced to 0
    expect(buf[10]).toBe(0); expect(buf[13]).toBe(0);
    // trailer
    expect(buf[14] | (buf[15] << 8)).toBe(30000);
    expect(buf[16] | (buf[17] << 8)).toBe(2);
    expect(buf[18]).toBe(FLAG_SINGLE_MODE);
  });
  it('applies the SDK 64-byte transfer workaround', () => {
    const n = 45 + 64; // (n-45) % 64 == 0 → transfer size multiple of 64
    const pts = Array.from({ length: n }, () => ({ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }));
    const buf = encodeHeliosFrame(pts, 30000, 0);
    expect(buf.length % 64).not.toBe(0);
    expect(buf[buf.length - 3] | (buf[buf.length - 2] << 8)).toBe(n - 1);
    expect(buf[buf.length - 5] | (buf[buf.length - 4] << 8)).toBe(Math.round((30000 * (n - 1)) / n));
  });
  it('clamps to the DAC point limit', () => {
    const pts = Array.from({ length: 5000 }, () => ({ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }));
    expect(encodeHeliosFrame(pts, 30000, 0).length).toBeLessThanOrEqual(4095 * 7 + 5);
  });
});

describe('Timecode', () => {
  it('handles 29.97 drop frame boundaries', () => {
    // 00:01:00;02 is the first valid frame of minute 1 (frames 0,1 dropped)
    expect(formatTc(framesToTc(1800, 29.97), 29.97)).toBe('00:01:00;02');
    expect(tcToFrames({ h: 0, m: 1, s: 0, f: 2 }, 29.97)).toBe(1800);
    // every 10th minute is not dropped
    expect(formatTc(framesToTc(17982, 29.97), 29.97)).toBe('00:10:00;00');
    for (const f of [0, 1799, 1800, 17981, 17982, 107892, 500000]) expect(tcToFrames(framesToTc(f, 29.97), 29.97)).toBe(f);
  });
  it('converts seconds for integer rates', () => {
    expect(secondsToTc(3661.5, 25)).toEqual({ h: 1, m: 1, s: 1, f: 12 });
    expect(parseTc('01:00:00:00', 30)).toBe(3600);
    expect(parseTc('00:00:01:15', 30)).toBeCloseTo(1.5);
    expect(parseTc('00:00:00:30', 30)).toBeNull();
  });
});

describe('Output pipeline & safety', () => {
  it('always ends frames blanked and blanks jumps', () => {
    const p = defaultProjector();
    const out = runPipeline(renderGenerator('star', 0, {}), p, { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 }).points;
    expect(out[out.length - 1].blank).toBe(true);
    expect(out[0].blank).toBe(true);
  });
  it('respects the point budget', () => {
    const p = defaultProjector();
    const many = Array.from({ length: 9000 }, (_, i) => ({ x: Math.sin(i), y: Math.cos(i), r: 1, g: 1, b: 1, blank: false }));
    const out = runPipeline(many, p, { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 }).points;
    expect(out.length).toBeLessThanOrEqual(4095);
  });
  it('masks zones and clamps size', () => {
    const p = defaultProjector();
    p.safety.zones = [{ id: 'z', name: 'audience', x1: -1, y1: -1, x2: 1, y2: 0, mode: 'mask' }];
    const out = runPipeline(renderGenerator('circle', 0, { size: 0.5 }), p, { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 }).points;
    expect(out.filter((q) => !q.blank && q.y < -0.01).length).toBe(0);
    p.safety.zones = [];
    p.safety.maxSize = 0.3;
    const o2 = runPipeline(renderGenerator('circle', 0, { size: 0.9 }), p, { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 }).points;
    expect(o2.filter((q) => !q.blank && (Math.abs(q.x) > 0.3001 || Math.abs(q.y) > 0.3001)).length).toBe(0);
  });
  it('blanks concentrated static beams unless beams are permitted', () => {
    const p = defaultProjector();
    const beam = renderGenerator('beamFan', 0, { count: 1, sweep: 0 });
    const blocked = runPipeline(beam, p, { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 });
    expect(blocked.points.some((q) => !q.blank && q.r + q.g + q.b > 0)).toBe(false);
    expect(blocked.safetyEvents.join()).toMatch(/Static beam/);
    p.safety.allowBeams = true;
    const ok = runPipeline(beam, p, { containsBeams: true, master: 1, maxPoints: 4095, pps: 30000 });
    expect(ok.points.some((q) => !q.blank && q.g > 0)).toBe(true);
  });
  it('applies master intensity and brightness ceiling', () => {
    const p = defaultProjector();
    p.color.maxBrightness = 0.5;
    const out = runPipeline(renderGenerator('circle', 0, { color: '#ffffff' }), p, { containsBeams: false, master: 0.5, maxPoints: 4095, pps: 30000 }).points;
    expect(Math.max(...out.map((q) => q.r))).toBeLessThanOrEqual(0.2501);
  });
  it('interpolates long lit lines', () => {
    const p = defaultProjector();
    const out = optimise([{ x: -1, y: 0, r: 0, g: 0, b: 0, blank: true }, { x: -1, y: 0, r: 1, g: 0, b: 0, blank: false }, { x: 1, y: 0, r: 1, g: 0, b: 0, blank: false }], p);
    expect(out.filter((q) => !q.blank).length).toBeGreaterThan(2 / p.optimisation.maxLitStep - 2);
  });
});

describe('Content', () => {
  it('every generator renders finite points', () => {
    for (const g of GENERATORS) {
      const pts = renderGenerator(g.id, 1.234, {});
      expect(pts.length, g.id).toBeGreaterThan(0);
      for (const q of pts) { expect(Number.isFinite(q.x) && Number.isFinite(q.y), g.id).toBe(true); }
    }
  });
  it('every effect transforms without throwing and keeps values finite', () => {
    const base = renderGenerator('star', 0, {});
    for (const e of EFFECTS) {
      const out = applyEffects(base, [newEffect(e.type)], 0.77);
      for (const q of out) expect(Number.isFinite(q.x) && Number.isFinite(q.r), e.type).toBe(true);
    }
  });
  it('vector frames round-trip through points', () => {
    const f = { id: 'f', paths: [ellipsePath(0, 0, 0.5, 0.5, '#ff0000', 12)] };
    const back = pointsToFrame(frameToPoints(f));
    expect(back.paths.length).toBe(1);
    expect(back.paths[0].vertices.length).toBe(13);
  });
});

describe('LTC decoder', () => {
  function encodeLtc(tc: { h: number; m: number; s: number; f: number }, sr: number, fps: number) {
    const bits = new Array(80).fill(0);
    const put = (v: number, start: number, n: number) => { for (let i = 0; i < n; i++) bits[start + i] = (v >> i) & 1; };
    put(tc.f % 10, 0, 4); put(Math.floor(tc.f / 10), 8, 2);
    put(tc.s % 10, 16, 4); put(Math.floor(tc.s / 10), 24, 3);
    put(tc.m % 10, 32, 4); put(Math.floor(tc.m / 10), 40, 3);
    put(tc.h % 10, 48, 4); put(Math.floor(tc.h / 10), 56, 2);
    [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1].forEach((b, i) => { bits[64 + i] = b; });
    return bits;
  }
  it('decodes a synthesised 25 fps biphase-mark signal', () => {
    const sr = 48000, fps = 25;
    const cell = sr / (fps * 80);
    const samples: number[] = [];
    let level = 1;
    let acc = 0;
    const frames = [{ h: 1, m: 2, s: 3, f: 4 }, { h: 1, m: 2, s: 3, f: 5 }, { h: 1, m: 2, s: 3, f: 6 }];
    for (const tc of frames) {
      for (const bit of encodeLtc(tc, sr, fps)) {
        level = -level; // transition at every cell start
        const half = cell / 2;
        for (let k = 0; k < 2; k++) {
          if (k === 1 && bit) level = -level;
          acc += half;
          while (samples.length < Math.round(acc)) samples.push(level * 0.5);
        }
      }
    }
    // a continuous stream always has a following transition; close the last bit cell
    level = -level; for (let i = 0; i < cell * 2; i++) samples.push(level * 0.5);
    const dec = new LtcDecoder(sr);
    const got: string[] = [];
    dec.onFrame = (tc) => got.push(`${tc.h}:${tc.m}:${tc.s}:${tc.f}`);
    dec.process(Float32Array.from(samples));
    expect(got).toContain('1:2:3:5');
    expect(got).toContain('1:2:3:6');
  });
});

describe('Scene runtime', () => {
  const proj = defaultProjector();
  it('crossfades exclusive cues and stacks stacked cues', () => {
    const scene = new Scene(new EngineAssets());
    const a = defaultCue({ id: 'a', transitionMs: 1000 });
    const b = defaultCue({ id: 'b', transitionMs: 1000 });
    const c = defaultCue({ id: 'c', stack: true });
    scene.loadShow(defaultShow(), [a, b, c]);
    scene.go('a', [proj]);
    scene.advance(2);
    scene.go('b', [proj]);
    scene.go('c', [proj]);
    scene.advance(0.5);
    const st = scene.liveStatus();
    expect(st.find((s) => s.cueId === 'a')?.state).toBe('out');
    expect(st.find((s) => s.cueId === 'b')?.state).toBe('in');
    expect(st.find((s) => s.cueId === 'c')).toBeTruthy();
    scene.advance(1);
    expect(scene.liveStatus().find((s) => s.cueId === 'a')).toBeUndefined();
    expect(scene.compose(proj, [proj], { enabled: false, T: 0 }, false).points.length).toBeGreaterThan(0);
  });
  it('toggle, duration and next/prev', () => {
    const scene = new Scene(new EngineAssets());
    const t = defaultCue({ id: 't', triggerMode: 'toggle', fadeOutMs: 0 });
    const d = defaultCue({ id: 'd', durationSec: 1, fadeOutMs: 0, stack: true });
    scene.loadShow({ ...defaultShow(), cueSequence: ['t', 'd'] }, [t, d]);
    scene.go('t', [proj]); scene.advance(0.1);
    scene.go('t', [proj]); scene.advance(0.1);
    expect(scene.liveStatus().length).toBe(0);
    scene.go('d', [proj]); scene.advance(1.2); scene.advance(0.01);
    expect(scene.liveStatus().length).toBe(0);
    expect(scene.step(1, [proj])).toBe('t');
    expect(scene.step(1, [proj])).toBe('d');
    expect(scene.step(-1, [proj])).toBe('t');
  });
  it('blocks beam content on projectors without beam permission', () => {
    const scene = new Scene(new EngineAssets());
    scene.loadShow(defaultShow(), [defaultCue({ id: 'beam', content: { kind: 'generator', generator: 'beamFan', params: {} }, fadeInMs: 0, transitionMs: 0 })]);
    scene.go('beam', [proj]);
    scene.advance(0.1);
    const r = scene.compose(proj, [proj], { enabled: false, T: 0 }, false);
    expect(r.beamBlocked).toBe(true);
    expect(r.points.length).toBe(0);
  });
  it('fires timeline markers once when crossed', () => {
    const scene = new Scene(new EngineAssets());
    const show = defaultShow();
    show.timeline.markers = [{ id: 'm', time: 1, label: 'x', color: '#fff', action: 'blackoutOn' }];
    scene.loadShow(show, []);
    const fired: string[] = [];
    scene.onMarkerAction = (a) => fired.push(a);
    scene.timelineTick(0.9, true); scene.timelineTick(1.05, true); scene.timelineTick(1.2, true);
    expect(fired).toEqual(['blackoutOn']);
  });
});

describe('Show clock', () => {
  it('follows external timecode and applies loss action', async () => {
    const c = new ShowClock();
    c.setConfig({ source: 'mtc', fps: 25, offsetSec: 3600, freewheelMs: 50, lossAction: 'pause' });
    let lost = '';
    c.onLoss = (a) => { lost = a; };
    c.sync('mtc', 3610, true);
    expect(c.now()).toBeCloseTo(10, 1);
    expect(c.running).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    c.tick();
    expect(lost).toBe('pause');
    expect(c.running).toBe(false);
    c.sync('internal', 0, true); // ignored – wrong source
    expect(c.running).toBe(false);
  });
});

describe('Simulator DAC', () => {
  it('double-buffers like a frame DAC', async () => {
    const d = new SimulatedDac('sim:t', 'Sim');
    expect(await d.isReady()).toBe(true);
    await d.writeFrame(Array(300).fill(square[0]), 30000, { singleFrame: true }); // 10 ms
    expect(await d.isReady()).toBe(true); // second buffer free
    await d.writeFrame(Array(300).fill(square[0]), 30000, { singleFrame: true });
    expect(await d.isReady()).toBe(false);
  });
});
