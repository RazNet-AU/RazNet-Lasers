import { describe, expect, it } from 'vitest';
import { runPipeline } from '../src/shared/pipeline';
import { aimFrame, AIM_MAX_POWER } from '../src/shared/aim';
import { defaultProjector, defaultSettings } from '../src/shared/defaults';
import { renderGenerator } from '../src/shared/generators';
import { EngineCore } from '../src/engine/core';
import { SimulatedDac } from '../src/engine/dac/simulator';

const opts = { containsBeams: false, master: 1, maxPoints: 4095, pps: 30000 };

describe('Output area', () => {
  it('blanks everything outside an off-centre area and keeps the scanners inside', () => {
    const p = defaultProjector();
    p.safety.outputArea = { x1: 0, y1: -0.2, x2: 0.9, y2: 0.8 };
    const out = runPipeline(renderGenerator('circle', 0, { size: 0.7 }), p, opts);
    expect(out.points.every((q) => q.x >= -1e-9 && q.x <= 0.9 + 1e-9 && q.y >= -0.2 - 1e-9 && q.y <= 0.8 + 1e-9)).toBe(true);
    expect(out.points.filter((q) => !q.blank).every((q) => q.x >= 0)).toBe(true);
    expect(out.points.some((q) => !q.blank)).toBe(true);
    expect(out.safetyEvents.join()).toMatch(/output area/);
  });
  it('full area changes nothing', () => {
    const p = defaultProjector();
    const a = runPipeline(renderGenerator('circle', 0, {}), p, opts).points.length;
    p.safety.outputArea = undefined;
    expect(runPipeline(renderGenerator('circle', 0, {}), p, opts).points.length).toBe(a);
  });
});

describe('Aiming mode', () => {
  it('draws area and zone outlines just inside their boxes', () => {
    const f = aimFrame({ x1: -0.5, y1: -0.5, x2: 0.5, y2: 0.5 }, [{ id: 'z', name: 'z', mode: 'mask', x1: -1, y1: -1, x2: 1, y2: -0.6 }]);
    const lit = f.filter((p) => !p.blank);
    expect(lit.some((p) => p.g === 1 && Math.abs(p.x + 0.496) < 1e-6)).toBe(true); // area outline (green)
    expect(lit.some((p) => p.r === 1 && p.g === 0 && Math.abs(p.y + 0.604) < 1e-6)).toBe(true); // zone outline (red)
  });

  function core() {
    const c = new EngineCore();
    const p = { ...defaultProjector('P', 'sim:1'), id: 'p' };
    p.safety.zones = [{ id: 'z', name: 'z', mode: 'mask', x1: -1, y1: -1, x2: 1, y2: -0.5 }];
    c.settings = { ...defaultSettings(), simulatorCount: 0 };
    c.projectors = [p];
    const frame = () => (c as unknown as { buildFrame(r: unknown): { points: { blank: boolean; r: number; g: number; b: number; y: number }[] } }).buildFrame({ dev: new SimulatedDac('sim:1', 's'), outputPermitted: true });
    return { c, frame };
  }

  it('needs armed output, caps power and is cleared by E-STOP', () => {
    const { c, frame } = core();
    c.handle({ t: 'aim', projectorId: 'p', on: true, power: 0.9 }, 'ui');
    expect(c.aim).toBeNull(); // refused while disarmed
    c.armed = true;
    c.handle({ t: 'aim', projectorId: 'p', on: true, power: 0.9 }, 'api');
    expect(c.aim).toBeNull(); // remote API may not aim
    c.handle({ t: 'aim', projectorId: 'p', on: true, power: 0.9 }, 'ui');
    expect(c.aim?.power).toBe(AIM_MAX_POWER);
    const lit = frame().points.filter((q) => !q.blank && q.r + q.g + q.b > 0);
    expect(lit.length).toBeGreaterThan(0);
    expect(Math.max(...lit.map((q) => Math.max(q.r, q.g, q.b)))).toBeLessThanOrEqual(AIM_MAX_POWER + 1e-6);
    expect(lit.some((q) => q.r > 0 && q.y < -0.49)).toBe(true); // zone outline visible even though the zone is a mask
    c.emergencyStop('test');
    expect(c.aim).toBeNull();
  });

  it('uses the live draft geometry sent by the editor', () => {
    const { c, frame } = core();
    c.armed = true;
    c.handle({ t: 'aim', projectorId: 'p', on: true, power: 0.05, zones: [], area: { x1: 0.2, y1: 0.2, x2: 0.6, y2: 0.6 } }, 'ui');
    const lit = frame().points.filter((q) => !q.blank && q.r + q.g + q.b > 0);
    expect(lit.every((q) => q.y >= 0.19)).toBe(true);
    c.handle({ t: 'aim', projectorId: 'p', on: false }, 'ui');
    expect(c.aim).toBeNull();
  });
});

describe('Output area modes', () => {
  const area = { x1: 0, y1: 0, x2: 1, y2: 0.5 };
  const bounds = (pts: { x: number; y: number; blank: boolean }[]) => {
    const lit = pts.filter((p) => !p.blank);
    return { minX: Math.min(...lit.map((p) => p.x)), maxX: Math.max(...lit.map((p) => p.x)), minY: Math.min(...lit.map((p) => p.y)), maxY: Math.max(...lit.map((p) => p.y)) };
  };
  it('fit scales uniformly and centres the whole content in the area', () => {
    const p = defaultProjector();
    p.safety.outputArea = area; p.safety.outputAreaMode = 'fit';
    const b = bounds(runPipeline(renderGenerator('circle', 0, { size: 1 }), p, opts).points);
    expect(b.maxY - b.minY).toBeCloseTo(0.5, 1);
    expect(b.maxX - b.minX).toBeCloseTo(0.5, 1); // stays round
    expect((b.minX + b.maxX) / 2).toBeCloseTo(0.5, 1);
  });
  it('stretch fills the area', () => {
    const p = defaultProjector();
    p.safety.outputArea = area; p.safety.outputAreaMode = 'stretch';
    const b = bounds(runPipeline(renderGenerator('circle', 0, { size: 1 }), p, opts).points);
    expect(b.maxX - b.minX).toBeCloseTo(1, 1);
    expect(b.maxY - b.minY).toBeCloseTo(0.5, 1);
  });
  it('cut keeps size and blanks the rest', () => {
    const p = defaultProjector();
    p.safety.outputArea = area; p.safety.outputAreaMode = 'cut';
    const b = bounds(runPipeline(renderGenerator('circle', 0, { size: 1 }), p, opts).points);
    expect(b.minX).toBeGreaterThanOrEqual(-1e-9);
    expect(b.maxY).toBeLessThanOrEqual(0.5 + 1e-9);
  });
});

describe('Masking accuracy', () => {
  it('cuts a long line at the zone edge instead of dropping it', () => {
    const p = defaultProjector();
    p.safety.zones = [{ id: 'z', name: 'z', mode: 'mask', x1: -1, y1: -1, x2: 1, y2: 0 }];
    const line = [{ x: 0, y: -0.8, r: 0, g: 0, b: 0, blank: true }, { x: 0, y: -0.8, r: 1, g: 1, b: 1, blank: false }, { x: 0, y: 0.8, r: 1, g: 1, b: 1, blank: false }];
    const lit = runPipeline(line, p, opts).points.filter((q) => !q.blank);
    expect(lit.length).toBeGreaterThan(5);
    expect(Math.min(...lit.map((q) => q.y))).toBeLessThan(0.05); // starts right at the zone edge
    expect(lit.every((q) => q.y > 0 - 1e-9)).toBe(true); // nothing lit inside the zone
  });
});
