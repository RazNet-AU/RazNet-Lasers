import { describe, expect, it } from 'vitest';
import { applyGeometry, optimise } from '../src/shared/pipeline';
import { defaultProjector } from '../src/shared/defaults';
import { isLit } from '../src/shared/util';
import type { LaserPoint } from '../src/shared/types';

const P = (x: number, y: number, lit = true): LaserPoint => ({ x, y, r: lit ? 1 : 0, g: lit ? 1 : 0, b: lit ? 1 : 0, blank: !lit });

describe('scanner alignment', () => {
  it('pincushion bends edges but leaves the centre lines straight', () => {
    const p = defaultProjector();
    p.geometry = { ...p.geometry, pincushionX: -0.2 };
    const [mid, corner, centre] = applyGeometry([P(0.5, 0), P(0.5, 0.5), P(0, 0.5)], p);
    expect(mid.x).toBeCloseTo(0.5); // on the horizontal axis: untouched
    expect(corner.x).toBeCloseTo(0.5 * (1 - 0.2 * 0.25)); // pulled in towards the ends of the edge
    expect(corner.y).toBeCloseTo(0.5);
    expect(centre.x).toBeCloseTo(0);
  });

  it('pincushion defaults to no change (older saved projectors)', () => {
    const p = defaultProjector();
    const g = { ...p.geometry } as Record<string, unknown>;
    delete g.pincushionX; delete g.pincushionY;
    p.geometry = g as unknown as typeof p.geometry;
    const [a] = applyGeometry([P(0.3, 0.7)], p);
    expect(a.x).toBeCloseTo(0.3);
    expect(a.y).toBeCloseTo(0.7);
  });

  it('colour shift delays colour without cutting off the end of the last shape', () => {
    const p = defaultProjector();
    // a line that ends the frame: the lit points must all survive the shift
    const line = [P(-0.5, 0, false), P(-0.5, 0), P(0.5, 0)];
    const base = optimise(line, { ...p, optimisation: { ...p.optimisation, colorShift: 0 } });
    for (const shift of [3, 8, 15]) {
      const out = optimise(line, { ...p, optimisation: { ...p.optimisation, colorShift: shift } });
      expect(out.filter(isLit).length).toBe(base.filter(isLit).length);
      // still starts and ends blanked
      expect(isLit(out[0])).toBe(false);
      expect(isLit(out[out.length - 1])).toBe(false);
      // colour arrives `shift` points after the position
      const firstLitBase = base.findIndex(isLit), firstLit = out.findIndex(isLit);
      expect(firstLit - firstLitBase).toBe(shift);
    }
  });
});
