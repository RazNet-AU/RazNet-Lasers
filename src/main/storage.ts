// File-system layout, asset files, ILDA import/export, audio files, portable show
// packages (.rzshow), cue packages (.rzcues) and project backups (.rzbak).

import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { Animation, AssetMeta, Cue, Preset, Show } from '../shared/types';
import { ildaToAnimation, writeIlda } from '../shared/ilda';
import { countPoints, frameToPoints } from '../shared/frames';
import { uid } from '../shared/util';
import type { Store } from './db';

export interface Dirs {
  root: string;
  projects: string;
  shows: string;
  cues: string;
  ilda: string;
  audio: string;
  graphics: string;
  presets: string;
  config: string;
  backups: string;
  logs: string;
}

export function makeDirs(root: string): Dirs {
  const d: Dirs = {
    root,
    projects: path.join(root, 'Projects'),
    shows: path.join(root, 'Shows'),
    cues: path.join(root, 'Cues'),
    ilda: path.join(root, 'ILDA'),
    audio: path.join(root, 'Audio'),
    graphics: path.join(root, 'Graphics'),
    presets: path.join(root, 'Presets'),
    config: path.join(root, 'Config'),
    backups: path.join(root, 'Backups'),
    logs: path.join(root, 'Logs'),
  };
  for (const p of Object.values(d)) fs.mkdirSync(p, { recursive: true });
  return d;
}

const safeName = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || 'untitled';

export class Assets {
  constructor(private dirs: Dirs, private store: Store) {}

  file(id: string) {
    if (!/^[\w-]+$/.test(id)) throw new Error('invalid asset id');
    return path.join(this.dirs.graphics, `${id}.json`);
  }

  load(id: string): Animation | null {
    try { return JSON.parse(fs.readFileSync(this.file(id), 'utf8')) as Animation; } catch { return null; }
  }

  save(anim: Animation, meta: Partial<AssetMeta> = {}): AssetMeta {
    const tmp = this.file(anim.id) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(anim));
    fs.renameSync(tmp, this.file(anim.id));
    const existing = this.store.get<AssetMeta>('assets', anim.id);
    const m: AssetMeta = {
      id: anim.id,
      name: anim.name,
      kind: anim.source === 'ilda' ? 'ilda' : anim.frames.length > 1 ? 'animation' : 'graphic',
      category: 'Uncategorised',
      tags: [],
      favourite: false,
      lastUsed: 0,
      created: Date.now(),
      ...existing,
      ...meta,
      file: `${anim.id}.json`,
      frameCount: anim.frames.length,
      pointCount: anim.frames.reduce((n, f) => n + countPoints(f), 0),
    };
    m.name = meta.name ?? anim.name;
    this.store.put('assets', m as unknown as { id: string });
    return m;
  }

  remove(id: string) {
    try { fs.unlinkSync(this.file(id)); } catch { /* already gone */ }
    this.store.remove('assets', id);
  }

  importIlda(file: string): { meta: AssetMeta; warnings: string[] } {
    const data = fs.readFileSync(file);
    const base = path.basename(file).replace(/\.[^.]+$/, '');
    const { animation, warnings } = ildaToAnimation(data, base);
    // keep the original file in the ILDA library folder
    const dest = path.join(this.dirs.ilda, path.basename(file));
    if (path.resolve(dest) !== path.resolve(file)) { try { fs.copyFileSync(file, dest); } catch { /* non-fatal */ } }
    const meta = this.save(animation, { kind: 'ilda', category: 'Imported ILDA', tags: ['ilda'] });
    return { meta, warnings };
  }

  exportIlda(id: string, file: string, format: 0 | 1 | 4 | 5 = 5) {
    const anim = this.load(id);
    if (!anim) throw new Error('asset not found');
    const frames = anim.frames.map((f) => frameToPoints(f));
    fs.writeFileSync(file, writeIlda(frames, { format, name: anim.name.slice(0, 8), company: 'RAZNET' }));
  }
}

export function importAudio(dirs: Dirs, file: string): { file: string; name: string } {
  const name = path.basename(file);
  let dest = path.join(dirs.audio, safeName(name));
  if (fs.existsSync(dest) && fs.statSync(dest).size !== fs.statSync(file).size) {
    dest = path.join(dirs.audio, `${Date.now()}-${safeName(name)}`);
  }
  if (path.resolve(dest) !== path.resolve(file)) fs.copyFileSync(file, dest);
  return { file: path.basename(dest), name };
}

export function readAudio(dirs: Dirs, file: string): Uint8Array {
  const p = path.join(dirs.audio, path.basename(file));
  return fs.readFileSync(p);
}

// ---------------------------------------------------------------- show packages

export interface PackageManifest {
  format: 'raznet-show' | 'raznet-cues' | 'raznet-pack';
  version: 1;
  name?: string;
  exported: string;
  app: string;
  missing: string[];
  counts?: { cues: number; assets: number; presets: number };
}

export type ImportConflict = 'replace' | 'copy';

function collectAssetIds(cues: Cue[], show?: Show): Set<string> {
  const ids = new Set<string>();
  for (const c of cues) if (c.content.kind === 'animation') ids.add(c.content.assetId);
  if (show) for (const t of show.timeline.tracks) for (const b of t.blocks) if (b.content?.kind === 'animation') ids.add(b.content.assetId);
  return ids;
}

export function cuesForShow(show: Show, allCues: Cue[]): Cue[] {
  const ids = new Set<string>(show.cueSequence);
  for (const b of show.banks) for (const s of b.slots) if (s) ids.add(s);
  for (const t of show.timeline.tracks) for (const b of t.blocks) if (b.cueId) ids.add(b.cueId);
  for (const m of show.timeline.markers) if (m.cueId) ids.add(m.cueId);
  return allCues.filter((c) => ids.has(c.id));
}

export function exportPackage(
  file: string, kind: 'show' | 'cues' | 'pack', dirs: Dirs, store: Store, assets: Assets,
  payload: { show?: Show; cues: Cue[]; assetIds?: string[]; presets?: Preset[]; name?: string }, appVersion: string,
) {
  const zip: Zippable = {};
  const missing: string[] = [];
  const ids = collectAssetIds(payload.cues, payload.show);
  for (const id of payload.assetIds ?? []) ids.add(id);
  let assetCount = 0;
  for (const id of ids) {
    const a = assets.load(id);
    const m = store.get<AssetMeta>('assets', id);
    if (!a) { missing.push(`asset:${id}`); continue; }
    zip[`assets/${id}.json`] = strToU8(JSON.stringify(a));
    if (m) zip[`assets/${id}.meta.json`] = strToU8(JSON.stringify(m));
    assetCount++;
  }
  if (payload.show?.audio) {
    try { zip[`audio/${payload.show.audio.file}`] = [readAudio(dirs, payload.show.audio.file), { level: 0 }]; } catch { missing.push(`audio:${payload.show.audio.file}`); }
  }
  if (payload.show) zip['show.json'] = strToU8(JSON.stringify(payload.show, null, 1));
  zip['cues.json'] = strToU8(JSON.stringify(payload.cues, null, 1));
  if (payload.presets?.length) zip['presets.json'] = strToU8(JSON.stringify(payload.presets, null, 1));
  const manifest: PackageManifest = {
    format: kind === 'show' ? 'raznet-show' : kind === 'cues' ? 'raznet-cues' : 'raznet-pack',
    version: 1, name: payload.name, exported: new Date().toISOString(), app: `RazNet Laser Studio ${appVersion}`, missing,
    counts: { cues: payload.cues.length, assets: assetCount, presets: payload.presets?.length ?? 0 },
  };
  zip['manifest.json'] = strToU8(JSON.stringify(manifest, null, 1));
  fs.writeFileSync(file, zipSync(zip, { level: 6 }));
  return manifest;
}

/**
 * Imports a .rzshow / .rzcues / .rzpack. `conflict`:
 *  - 'replace': items with the same id overwrite existing ones (re-importing updates them)
 *  - 'copy': items whose id already exists are imported under new ids (references remapped)
 */
export function importPackage(file: string, dirs: Dirs, store: Store, assets: Assets, conflict: ImportConflict = 'replace'):
  { show: Show | null; cues: Cue[]; presets: Preset[]; manifest: PackageManifest; assetCount: number } {
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)));
  const mf = files['manifest.json'];
  if (!mf) throw new Error('Not a RazNet package (manifest.json missing)');
  const manifest = JSON.parse(strFromU8(mf)) as PackageManifest;
  if (!['raznet-show', 'raznet-cues', 'raznet-pack'].includes(manifest.format)) throw new Error('Unknown package format');
  const assetMap = new Map<string, string>();
  let assetCount = 0;
  for (const [name, data] of Object.entries(files)) {
    const m = name.match(/^assets\/([\w-]+)\.json$/);
    if (m) {
      const anim = JSON.parse(strFromU8(data)) as Animation;
      const metaRaw = files[`assets/${m[1]}.meta.json`];
      const meta = metaRaw ? (JSON.parse(strFromU8(metaRaw)) as Partial<AssetMeta>) : {};
      if (conflict === 'copy' && store.get('assets', anim.id)) {
        const nid = uid('anim_');
        assetMap.set(anim.id, nid);
        anim.id = nid;
        anim.name += ' (imported)';
        meta.name = anim.name;
      }
      assets.save(anim, { ...meta, id: anim.id });
      assetCount++;
    }
    const au = name.match(/^audio\/(.+)$/);
    if (au) fs.writeFileSync(path.join(dirs.audio, path.basename(au[1])), data);
  }
  const cueMap = new Map<string, string>();
  const cues = (JSON.parse(strFromU8(files['cues.json'] ?? strToU8('[]'))) as Cue[]).map((c) => {
    if (c.content.kind === 'animation' && assetMap.has(c.content.assetId)) c = { ...c, content: { kind: 'animation', assetId: assetMap.get(c.content.assetId)! } };
    if (conflict === 'copy' && store.get('cues', c.id)) { const nid = uid('cue_'); cueMap.set(c.id, nid); c = { ...c, id: nid, name: `${c.name} (imported)`, key: null, midi: null }; }
    return c;
  });
  for (const c of cues) store.put('cues', c as unknown as { id: string });
  const presets = files['presets.json'] ? (JSON.parse(strFromU8(files['presets.json'])) as Preset[]) : [];
  for (const p of presets) {
    if (conflict === 'copy' && store.get('presets', p.id)) { p.id = uid('pre_'); p.name += ' (imported)'; }
    store.put('presets', p as unknown as { id: string });
  }
  let show: Show | null = null;
  if (files['show.json']) {
    show = JSON.parse(strFromU8(files['show.json'])) as Show;
    const remap = (id: string | null) => (id && cueMap.get(id)) || id;
    show.banks = show.banks.map((b) => ({ ...b, slots: b.slots.map(remap) }));
    show.cueSequence = show.cueSequence.map((id) => remap(id)!);
    for (const t of show.timeline.tracks) for (const b of t.blocks) {
      if (b.cueId) b.cueId = remap(b.cueId)!;
      if (b.content?.kind === 'animation' && assetMap.has(b.content.assetId)) b.content = { kind: 'animation', assetId: assetMap.get(b.content.assetId)! };
    }
    for (const m of show.timeline.markers) if (m.cueId) m.cueId = remap(m.cueId)!;
    if (store.get('shows', show.id)) { show.id = uid('show_'); show.name += ' (imported)'; }
    store.put('shows', show as unknown as { id: string });
  }
  return { show, cues, presets, manifest, assetCount };
}

/** Writes several animations as individual ILDA files into a folder. */
export function exportIldaMany(assets: Assets, ids: string[], folder: string, format: 0 | 1 | 4 | 5): string[] {
  const written: string[] = [];
  for (const id of ids) {
    const a = assets.load(id);
    if (!a) continue;
    let f = path.join(folder, `${a.name.replace(/[^\w-]+/g, '_') || id}.ild`);
    if (fs.existsSync(f)) f = f.replace(/\.ild$/, `_${id.slice(-4)}.ild`);
    assets.exportIlda(id, f, format);
    written.push(f);
  }
  return written;
}

// ---------------------------------------------------------------- backups

function walk(dir: string, base: string, out: Zippable, skip: Set<string>) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (skip.has(rel.split('/')[0])) continue;
    if (e.isDirectory()) walk(full, base, out, skip);
    else if (!e.name.endsWith('.tmp')) out[rel] = [new Uint8Array(fs.readFileSync(full)), { level: /\.(mp3|flac|ogg|m4a)$/i.test(e.name) ? 0 : 6 }];
  }
}

export function createBackup(dirs: Dirs, store: Store, keep: number, label = 'backup'): string {
  store.flush();
  const zip: Zippable = {};
  walk(dirs.root, dirs.root, zip, new Set(['Backups', 'Logs']));
  zip['backup-manifest.json'] = strToU8(JSON.stringify({ format: 'raznet-backup', version: 1, created: new Date().toISOString() }));
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const file = path.join(dirs.backups, `${label}-${stamp}.rzbak`);
  fs.writeFileSync(file, zipSync(zip));
  const all = listBackups(dirs);
  for (const old of all.slice(Math.max(1, keep))) { try { fs.unlinkSync(path.join(dirs.backups, old.name)); } catch { /* ignore */ } }
  return file;
}

export function listBackups(dirs: Dirs) {
  return fs.readdirSync(dirs.backups)
    .filter((f) => f.endsWith('.rzbak'))
    .map((name) => { const s = fs.statSync(path.join(dirs.backups, name)); return { name, size: s.size, created: s.mtimeMs }; })
    .sort((a, b) => b.created - a.created);
}

/** Restores a backup into the data folder. The caller must restart the application afterwards. */
export function restoreBackup(dirs: Dirs, file: string) {
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)));
  if (!files['backup-manifest.json']) throw new Error('Not a RazNet backup');
  for (const [rel, data] of Object.entries(files)) {
    if (rel === 'backup-manifest.json' || rel.endsWith('/')) continue;
    const dest = path.resolve(dirs.root, rel);
    if (!dest.startsWith(path.resolve(dirs.root))) continue; // zip-slip guard
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
}
