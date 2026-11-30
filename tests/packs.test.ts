import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { BUILTIN_PACKS } from '../src/shared/packs';
import { GENERATOR_MAP } from '../src/shared/generators';
import { renderCue } from '../src/shared/content';
import { defaultCue } from '../src/shared/defaults';
import { Store } from '../src/main/db';
import { Assets, exportIldaMany, exportPackage, importPackage, makeDirs } from '../src/main/storage';
import { parseIlda } from '../src/shared/ilda';
import type { Animation, Cue, Preset } from '../src/shared/types';

const noAssets = { getAnimation: () => null };

describe('Built-in pattern packs', () => {
  it('contain 50 beams and 50 animated patterns with unique ids and names', () => {
    const [beams, anim] = BUILTIN_PACKS;
    expect(beams.cues.length).toBe(50);
    expect(anim.cues.length).toBe(50);
    const all = [...beams.cues, ...anim.cues];
    expect(new Set(all.map((c) => c.id)).size).toBe(100);
    expect(new Set(beams.cues.map((c) => c.name)).size).toBe(50);
    expect(new Set(anim.cues.map((c) => c.name)).size).toBe(50);
  });
  it('beam pack uses only beam generators (safety-restricted); animated pack uses none', () => {
    for (const c of BUILTIN_PACKS[0].cues) expect(c.content.kind === 'generator' && GENERATOR_MAP[c.content.generator]?.beam, c.name).toBe(true);
    for (const c of BUILTIN_PACKS[1].cues) expect(c.content.kind === 'generator' && GENERATOR_MAP[c.content.generator]?.beam, c.name).toBe(false);
  });
  it('every pattern renders visible, finite output across time', () => {
    for (const c of [...BUILTIN_PACKS[0].cues, ...BUILTIN_PACKS[1].cues]) {
      let lit = 0;
      for (const t of [0, 0.37, 1.1, 2.9, 7.3]) {
        const r = renderCue(c, t, noAssets);
        for (const p of r.points) expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.r), c.name).toBe(true);
        lit += r.points.filter((p) => !p.blank && p.r + p.g + p.b > 0.01).length;
      }
      expect(lit, c.name).toBeGreaterThan(0);
    }
  });
});

describe('Pattern pack files', () => {
  async function workspace() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raznet-pack-'));
    const dirs = makeDirs(root);
    const store = new Store();
    await store.open(path.join(dirs.config, 'test.db'), createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm'));
    return { root, dirs, store, assets: new Assets(dirs, store) };
  }
  const anim: Animation = { id: 'anim_pack_test', name: 'Box', fps: 30, frames: [{ id: 'f1', paths: [{ id: 'p', closed: true, vertices: [{ x: -0.5, y: -0.5, c: '#ff0000' }, { x: 0.5, y: -0.5, c: '#ff0000' }, { x: 0.5, y: 0.5, c: '#ff0000' }] }] }] };

  it('round-trips cues, animations and presets; replace vs keep-both', async () => {
    const a = await workspace();
    a.assets.save(anim);
    const cues: Cue[] = [defaultCue({ id: 'cue_box', name: 'Box cue', content: { kind: 'animation', assetId: anim.id } }), BUILTIN_PACKS[1].cues[0]];
    const preset: Preset = { id: 'pre_x', kind: 'effect', name: 'Spin', data: [] };
    a.store.put('presets', preset as unknown as { id: string });
    const file = path.join(a.root, 'test.rzpack');
    const mf = exportPackage(file, 'pack', a.dirs, a.store, a.assets, { cues, presets: [preset], name: 'Test' }, '1.0.0');
    expect(mf.counts).toEqual({ cues: 2, assets: 1, presets: 1 });

    const b = await workspace();
    const r1 = importPackage(file, b.dirs, b.store, b.assets, 'replace');
    expect(r1.cues.length).toBe(2);
    expect(b.assets.load(anim.id)?.frames.length).toBe(1);
    expect(b.store.list('presets').length).toBe(1);
    // replace again: no duplicates
    importPackage(file, b.dirs, b.store, b.assets, 'replace');
    expect(b.store.list('cues').length).toBe(2);
    // keep both: new ids, cue → asset reference remapped
    const r3 = importPackage(file, b.dirs, b.store, b.assets, 'copy');
    expect(b.store.list('cues').length).toBe(4);
    const copied = r3.cues.find((c) => c.name.startsWith('Box cue'))!;
    expect(copied.id).not.toBe('cue_box');
    expect(copied.content.kind === 'animation' && copied.content.assetId).not.toBe(anim.id);
    expect(b.assets.load((copied.content as { assetId: string }).assetId)).not.toBeNull();
  });

  it('exports several animations as ILDA files into a folder', async () => {
    const a = await workspace();
    a.assets.save(anim);
    a.assets.save({ ...anim, id: 'anim_two', name: 'Two' });
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'raznet-ilda-'));
    const files = exportIldaMany(a.assets, ['anim_pack_test', 'anim_two'], out, 5);
    expect(files.length).toBe(2);
    expect(parseIlda(fs.readFileSync(files[0])).frames.length).toBe(1);
  });
});

describe('Light sheet pack', () => {
  const sheets = BUILTIN_PACKS.find((p) => p.id === 'sheets50')!;
  it('has 50 unique, beam-restricted sheet patterns and ids unique across all packs', () => {
    expect(sheets.cues.length).toBe(50);
    expect(new Set(sheets.cues.map((c) => c.name)).size).toBe(50);
    const all = BUILTIN_PACKS.flatMap((p) => p.cues.map((c) => c.id));
    expect(new Set(all).size).toBe(all.length);
    for (const c of sheets.cues) expect(c.content.kind === 'generator' && GENERATOR_MAP[c.content.generator]?.beam, c.name).toBe(true);
  });
  it('every sheet renders visible line content (not static dots) across time', () => {
    for (const c of sheets.cues) {
      let lit = 0, extent = 0;
      for (const t of [0, 0.31, 1.7, 3.3, 6.1]) {
        const pts = renderCue(c, t, noAssets).points.filter((p) => !p.blank && p.r + p.g + p.b > 0.01);
        lit += pts.length;
        if (pts.length) extent = Math.max(extent, Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)));
      }
      expect(lit, c.name).toBeGreaterThan(0);
      expect(extent, c.name).toBeGreaterThan(0.1); // a sheet is a line, not a point
    }
  });
});
