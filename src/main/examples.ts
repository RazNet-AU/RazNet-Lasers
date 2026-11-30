// Seeds a fresh installation with an example project: projector, cue library,
// live cue banks, a timecode show with audio, and a playlist.

import fs from 'node:fs';
import path from 'node:path';
import type { AnimFrame, Animation, Cue, Playlist, Projector, Show } from '../shared/types';
import { defaultBank, defaultCue, defaultDacConfig, defaultProjector, defaultShow, defaultTrack } from '../shared/defaults';
import { ellipsePath, rectPath, textToPaths, starPath } from '../shared/frames';
import { newEffect } from '../shared/effects';
import { uid } from '../shared/util';
import type { Store } from './db';
import type { Assets, Dirs } from './storage';

function makeWav(file: string, seconds: number, bpm: number) {
  const rate = 22050;
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  const beat = 60 / bpm;
  const chords = [220, 174.61, 196, 146.83];
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const b = Math.floor(t / beat), tb = t - b * beat;
    const accent = b % 4 === 0;
    const click = tb < 0.06 ? Math.sin(2 * Math.PI * (accent ? 1760 : 880) * tb) * Math.exp(-tb * 60) * (accent ? 0.6 : 0.35) : 0;
    const bar = Math.floor(b / 4);
    const f = chords[bar % 4];
    const pad = (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.5 * t)) * 0.08 * Math.min(1, t / 2) * Math.min(1, (seconds - t) / 2);
    const kick = tb < 0.15 && b % 2 === 0 ? Math.sin(2 * Math.PI * (60 + 80 * Math.exp(-tb * 30)) * tb) * Math.exp(-tb * 18) * 0.5 : 0;
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round((click + pad + kick) * 32767))), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

function bouncingBall(): Animation {
  const frames: AnimFrame[] = [];
  const N = 30;
  for (let i = 0; i < N; i++) {
    const u = i / N;
    const h = Math.abs(Math.sin(u * Math.PI));
    const y = -0.55 + h * 0.9;
    const squash = h < 0.15 ? 1 - (0.15 - h) * 2 : 1;
    const hue = ['#ff2020', '#ff9020', '#20ff40', '#20a0ff'][Math.floor(u * 4)];
    frames.push({
      id: uid('f'),
      paths: [ellipsePath(0, y, 0.18 / squash, 0.18 * squash, hue, 28), { id: uid('p'), closed: false, kind: 'line', vertices: [{ x: -0.6, y: -0.75, c: '#2060ff' }, { x: 0.6, y: -0.75, c: '#2060ff' }] }],
    });
  }
  return { id: uid('anim_'), name: 'Bouncing Ball', fps: 30, frames, source: 'generated' };
}

function logo(): Animation {
  const paths = [
    ...textToPaths('RAZNET', 0, 0.12, 0.28, '#00ffff', 0.25),
    ...textToPaths('LASERS', 0, -0.25, 0.16, '#ff00ff', 0.35),
    rectPath(-0.75, -0.45, 0.75, 0.38, '#ffffff'),
  ];
  return { id: uid('anim_'), name: 'RazNet Logo', fps: 30, frames: [{ id: uid('f'), paths }], source: 'drawn' };
}

function starBurst(): Animation {
  const frames: AnimFrame[] = [];
  for (let i = 0; i < 24; i++) {
    const s = 0.1 + (i / 24) * 0.7;
    frames.push({ id: uid('f'), paths: [starPath(0, 0, s, s * 0.45, 5, i % 2 ? '#ffff00' : '#ff8000', (i / 24) * Math.PI)] });
  }
  return { id: uid('anim_'), name: 'Star Burst', fps: 24, frames, source: 'generated' };
}

export function seedExamples(store: Store, assets: Assets, dirs: Dirs) {
  const proj: Projector = defaultProjector('Main Projector', 'sim:1');
  store.put('projectors', proj as unknown as { id: string });
  store.put('dacs', { id: 'sim:1', ...defaultDacConfig('sim:1', 'Simulator 1') } as unknown as { id: string });

  const ball = bouncingBall();
  const lg = logo();
  const burst = starBurst();
  assets.save(ball, { category: 'Examples', tags: ['example', 'animation'], kind: 'animation' });
  assets.save(lg, { category: 'Logos', tags: ['example', 'logo'], kind: 'logo' });
  assets.save(burst, { category: 'Examples', tags: ['example'], kind: 'animation' });

  const g = (generator: string, params: Record<string, string | number | boolean> = {}) => ({ kind: 'generator' as const, generator, params });
  const cues: Cue[] = [
    defaultCue({ name: 'Green Circle', category: 'Graphics', color: '#1db954', content: g('circle', { color: '#00ff00', size: 0.5 }), key: '1' }),
    defaultCue({ name: 'Rainbow Star', category: 'Graphics', color: '#e91e63', content: g('star', { rainbow: true, speed: 0.1 }), key: '2' }),
    defaultCue({ name: 'Spin Triangle', category: 'Graphics', color: '#2196f3', content: g('polygon', { sides: 3, color: '#2080ff', speed: 0 }), effects: [newEffect('spin3d', { speed: 0.3 })], key: '3' }),
    defaultCue({ name: 'Sine Wave', category: 'Patterns', color: '#00bcd4', content: g('wave', { color: '#00ffff', cycles: 2, speed: 0.6 }), key: '4' }),
    defaultCue({ name: 'Lissajous', category: 'Patterns', color: '#9c27b0', content: g('lissajous', { color: '#ff00ff' }), effects: [newEffect('colorCycle', { speed: 0.2 })], key: '5' }),
    defaultCue({ name: 'Spiral', category: 'Patterns', color: '#ff9800', content: g('spiral', { color: '#ff8000', speed: 0.3 }), key: '6' }),
    defaultCue({ name: 'Tunnel', category: 'Patterns', color: '#3f51b5', content: g('tunnel', { rainbow: true, rings: 5 }), key: 'q' }),
    defaultCue({ name: 'Flower', category: 'Patterns', color: '#f44336', content: g('rose', { petals: 5, color: '#ff3030' }), effects: [newEffect('zoom', { depth: 0.2, rate: 0.5 })], key: 'w' }),
    defaultCue({ name: 'RAZNET Text', category: 'Text', color: '#009688', content: g('text', { text: 'RAZNET', size: 0.3, color: '#00ffaa' }), effects: [newEffect('wave', { amplitude: 0.05 })], key: 'e' }),
    defaultCue({ name: 'Welcome Scroll', category: 'Text', color: '#607d8b', content: g('text', { text: 'WELCOME TO THE SHOW', size: 0.25, scroll: 0.6, color: '#ffff00' }), key: 'r' }),
    defaultCue({ name: 'Logo', category: 'Graphics', color: '#00e5ff', content: { kind: 'animation', assetId: lg.id }, effects: [newEffect('pulse', { rate: 0.5, depth: 0.3 })], key: 't' }),
    defaultCue({ name: 'Bouncing Ball', category: 'Animations', color: '#ffc107', content: { kind: 'animation', assetId: ball.id }, key: 'y' }),
    defaultCue({ name: 'Star Burst', category: 'Animations', color: '#ffeb3b', content: { kind: 'animation', assetId: burst.id }, key: 'a' }),
    defaultCue({ name: 'Kaleido Stars', category: 'Effects', color: '#673ab7', content: g('star', { color: '#ff40ff', size: 0.5 }), effects: [newEffect('kaleidoscope', { segments: 6, speed: 0.08 })], key: 's' }),
    defaultCue({ name: 'Colour Chase Circle', category: 'Effects', color: '#8bc34a', content: g('circle', { color: '#ffffff', size: 0.55 }), effects: [newEffect('colorCycle', { speed: 0.5, spread: 2 }), newEffect('chase', { length: 0.5, speed: 0.6 })], key: 'd' }),
    defaultCue({ name: 'Alignment Grid', category: 'Utility', color: '#9e9e9e', content: g('grid', { color: '#ffffff' }), key: 'g' }),
    defaultCue({ name: 'Beam Fan', category: 'Beams', color: '#ff5722', content: g('beamFan', { color: '#00ff00' }), description: 'Beam effect – only outputs on projectors with beams permitted', key: 'z' }),
    defaultCue({ name: 'Rotating Beams', category: 'Beams', color: '#ff7043', content: g('beamRotate', { rainbow: true }), description: 'Beam effect', key: 'x' }),
    defaultCue({ name: 'Cone', category: 'Beams', color: '#ff8a65', content: g('beamCone', { color: '#00aaff', orbit: 0.2 }), description: 'Beam effect', key: 'c' }),
    defaultCue({ name: 'Light Sheet', category: 'Beams', color: '#ffab91', content: g('beamSheet', { color: '#ff0040' }), description: 'Beam effect', key: 'v' }),
  ];
  cues.find((c) => c.name === 'Colour Chase Circle')!.stack = true;
  for (const c of cues) store.put('cues', c as unknown as { id: string });

  // ---- live show
  const live: Show = defaultShow('Example Live Show');
  live.description = 'Example live cue banks. Press number/letter keys or click cue buttons.';
  live.folder = 'Examples';
  const bank1 = defaultBank('Graphics & Patterns', 4, 6);
  cues.filter((c) => c.category !== 'Beams').forEach((c, i) => { bank1.slots[i] = c.id; });
  const bank2 = defaultBank('Beams', 2, 6);
  cues.filter((c) => c.category === 'Beams').forEach((c, i) => { bank2.slots[i] = c.id; });
  live.banks = [bank1, bank2];
  live.cueSequence = cues.filter((c) => c.category !== 'Beams' && c.category !== 'Utility').map((c) => c.id);
  live.projectorIds = [proj.id];
  store.put('shows', live as unknown as { id: string });

  // ---- timecode show (60 s at 120 BPM with generated audio)
  const wavName = 'example-120bpm.wav';
  try { makeWav(path.join(dirs.audio, wavName), 60, 120); } catch { /* non-fatal */ }
  const tc: Show = defaultShow('Example Timecode Show');
  tc.folder = 'Examples';
  tc.description = '60 second programmed show synchronised to an example audio track (120 BPM).';
  tc.audio = { file: wavName, name: 'Example 120 BPM', offsetSec: 0 };
  tc.projectorIds = [proj.id];
  const byName = (n: string) => cues.find((c) => c.name === n)!;
  const t1 = defaultTrack('Main');
  const t2 = defaultTrack('Overlay', 'laser', '#c4f');
  const fx = defaultTrack('FX', 'laser', '#fa4');
  const blk = (cue: Cue, start: number, duration: number, extra: Partial<import('../shared/types').TimelineBlock> = {}) => ({
    id: uid('blk_'), kind: 'cue' as const, label: cue.name, color: cue.color, start, duration, fadeIn: 0.5, fadeOut: 0.5, speed: 1, transition: 'crossfade' as const, cueId: cue.id, ...extra,
  });
  t1.blocks = [
    blk(byName('Logo'), 0, 8, { fadeIn: 2 }),
    blk(byName('Green Circle'), 8, 8),
    blk(byName('Rainbow Star'), 16, 8),
    blk(byName('Tunnel'), 24, 8),
    blk(byName('Lissajous'), 32, 8),
    blk(byName('Flower'), 40, 8),
    blk(byName('Bouncing Ball'), 48, 8),
    blk(byName('RAZNET Text'), 56, 4, { fadeOut: 2 }),
  ];
  t2.blocks = [
    blk(byName('Sine Wave'), 12, 4),
    blk(byName('Spiral'), 28, 4),
    blk(byName('Star Burst'), 44, 4),
  ];
  fx.blocks = [
    { id: uid('blk_'), kind: 'effect', label: 'Rotate', color: '#fa4', start: 16, duration: 8, fadeIn: 0, fadeOut: 0, speed: 1, transition: 'cut', effects: [newEffect('rotate', { speed: 0.25 })] },
    { id: uid('blk_'), kind: 'color', label: 'Colour cycle', color: '#f4a', start: 32, duration: 8, fadeIn: 0, fadeOut: 0, speed: 1, transition: 'cut', effects: [newEffect('colorCycle', { speed: 0.4 })] },
  ];
  tc.timeline = {
    durationSec: 60,
    bpm: 120,
    snapSec: 0.5,
    tracks: [defaultTrack('Timecode', 'timecode', '#888'), defaultTrack('Audio', 'audio', '#8a6'), t1, t2, fx],
    markers: [
      { id: uid('m'), time: 0, label: 'Intro', color: '#4caf50', action: 'none' },
      { id: uid('m'), time: 16, label: 'Verse', color: '#2196f3', action: 'none' },
      { id: uid('m'), time: 32, label: 'Chorus', color: '#e91e63', action: 'none' },
      { id: uid('m'), time: 48, label: 'Outro', color: '#ff9800', action: 'none' },
    ],
  };
  store.put('shows', tc as unknown as { id: string });

  const pl: Playlist = { id: uid('pl_'), name: 'Example Playlist', showIds: [tc.id, live.id], autoAdvance: true, gapSec: 2 };
  store.put('playlists', pl as unknown as { id: string });

  store.setSettings({ activeShowId: live.id });
  store.flush();
}
