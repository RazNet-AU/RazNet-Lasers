// Application state (zustand). Persists through the main process (SQLite) and keeps the
// engine's copy of the active show and cue library in sync.

import { create } from 'zustand';
import type { Animation, AppSettings, AssetMeta, Cue, DacConfig, Playlist, Preset, Projector, Show } from '../../shared/types';
import type { AssetProvider } from '../../shared/content';
import { defaultSettings, defaultShow } from '../../shared/defaults';
import { call } from './api';
import { engine } from './engine';

export type Page =
  | 'dashboard' | 'live' | 'timecode' | 'timeline' | 'editor' | 'effects' | 'cues' | 'library'
  | 'playlists' | 'setup' | 'dacs' | 'settings' | 'diagnostics';

export interface Toast { id: number; msg: string; kind: 'info' | 'ok' | 'warn' | 'error' }

interface State {
  ready: boolean;
  page: Page;
  settings: AppSettings;
  projectors: Projector[];
  dacConfigs: DacConfig[];
  cues: Cue[];
  shows: Show[];
  activeShowId: string | null;
  assets: AssetMeta[];
  presets: Preset[];
  playlists: Playlist[];
  toasts: Toast[];
  editAssetId: string | null;
  assetVersion: number;
  setPage(p: Page): void;
  loadAll(): Promise<void>;
  saveSettings(p: Partial<AppSettings>): Promise<void>;
  saveProjector(p: Projector): Promise<void>;
  deleteProjector(id: string): Promise<void>;
  saveDacConfig(d: DacConfig): Promise<void>;
  saveCue(c: Cue): Promise<void>;
  saveCues(c: Cue[]): Promise<void>;
  deleteCue(id: string): Promise<void>;
  saveShow(s: Show): Promise<void>;
  deleteShow(id: string): Promise<void>;
  setActiveShow(id: string): Promise<void>;
  refreshAssets(): Promise<void>;
  saveAsset(anim: Animation, meta?: Partial<AssetMeta>): Promise<AssetMeta>;
  updateAssetMeta(meta: AssetMeta): Promise<void>;
  deleteAsset(id: string): Promise<void>;
  savePreset(p: Preset): Promise<void>;
  deletePreset(id: string): Promise<void>;
  savePlaylist(p: Playlist): Promise<void>;
  deletePlaylist(id: string): Promise<void>;
  toast(msg: string, kind?: Toast['kind']): void;
  openInEditor(assetId: string): void;
  historyVersion: number;
  undo(): Promise<string | null>;
  redo(): Promise<string | null>;
}

let toastN = 0;

// ---------------------------------------------------------------- undo / redo (cues, projectors, shows, settings)

type HistKind = 'cues' | 'projectors' | 'shows' | 'settings';
interface HistOp { kind: HistKind; id: string; label: string; before: unknown; after: unknown; at: number }
export const history = { undo: [] as HistOp[], redo: [] as HistOp[] };
let applyingHistory = false;
const clone = <T,>(v: T): T => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));

function record(kind: HistKind, id: string, label: string, before: unknown, after: unknown) {
  if (applyingHistory) return;
  const last = history.undo[history.undo.length - 1];
  const now = Date.now();
  if (last && last.kind === kind && last.id === id && now - last.at < 800) {
    // coalesce rapid edits of the same object (slider drags, typing)
    last.after = clone(after); last.at = now; last.label = label;
  } else {
    history.undo.push({ kind, id, label, before: clone(before), after: clone(after), at: now });
    if (history.undo.length > 200) history.undo.shift();
  }
  history.redo = [];
  useApp.setState({ historyVersion: useApp.getState().historyVersion + 1 });
}

/** run housekeeping changes (e.g. generated thumbnails) without creating undo steps */
export async function withoutHistory(fn: () => Promise<void>) {
  const prev = applyingHistory;
  applyingHistory = true;
  try { await fn(); } finally { applyingHistory = prev; }
}

export function undoLabel() { const o = history.undo[history.undo.length - 1]; return o ? o.label : null; }
export function redoLabel() { const o = history.redo[history.redo.length - 1]; return o ? o.label : null; }

export const useApp = create<State>((set, get) => ({
  ready: false,
  page: 'dashboard',
  settings: defaultSettings(),
  projectors: [],
  dacConfigs: [],
  cues: [],
  shows: [],
  activeShowId: null,
  assets: [],
  presets: [],
  playlists: [],
  toasts: [],
  editAssetId: null,
  assetVersion: 0,
  historyVersion: 0,

  setPage: (page) => set({ page }),

  async loadAll() {
    const [settings, projectors, dacConfigs, cues, shows, assets, presets, playlists] = await Promise.all([
      call<AppSettings & { activeShowId?: string }>('settings:get'),
      call<Projector[]>('db:list', 'projectors'),
      call<DacConfig[]>('db:list', 'dacs'),
      call<Cue[]>('db:list', 'cues'),
      call<Show[]>('db:list', 'shows'),
      call<AssetMeta[]>('asset:list'),
      call<Preset[]>('db:list', 'presets'),
      call<Playlist[]>('db:list', 'playlists'),
    ]);
    let shows2 = shows;
    if (!shows2.length) { const s = defaultShow('My Show'); await call('db:put', 'shows', s); shows2 = [s]; }
    const activeShowId = settings.activeShowId && shows2.find((s) => s.id === settings.activeShowId) ? settings.activeShowId : shows2[0].id;
    cues.sort((a, b) => a.name.localeCompare(b.name));
    const d = defaultSettings();
    set({ settings: { ...d, ...settings, hotkeys: { ...d.hotkeys, ...settings.hotkeys }, beat: { ...d.beat, ...(settings.beat ?? {}) }, artnet: { ...d.artnet, ...(settings.artnet ?? {}) }, osc: { ...d.osc, ...(settings.osc ?? {}) }, dmxOut: { ...d.dmxOut, ...(settings.dmxOut ?? {}) } }, projectors, dacConfigs, cues, shows: shows2, activeShowId, assets, presets, playlists, ready: true });
    syncEngineShow();
  },

  async saveSettings(p) {
    const prev = get().settings as unknown as Record<string, unknown>;
    const before: Record<string, unknown> = {};
    for (const k of Object.keys(p)) before[k] = prev[k];
    record('settings', Object.keys(p).sort().join(','), `settings (${Object.keys(p).join(', ')})`, before, p);
    const settings = { ...get().settings, ...p };
    set({ settings });
    await call('settings:set', p);
  },

  async saveProjector(p) {
    record('projectors', p.id, `projector "${p.name}"`, get().projectors.find((x) => x.id === p.id) ?? null, p);
    const list = get().projectors.slice();
    const i = list.findIndex((x) => x.id === p.id);
    if (i >= 0) list[i] = p; else list.push(p);
    set({ projectors: list });
    await call('db:put', 'projectors', p);
  },
  async deleteProjector(id) {
    const old = get().projectors.find((x) => x.id === id);
    record('projectors', id, `delete projector "${old?.name}"`, old ?? null, null);
    set({ projectors: get().projectors.filter((p) => p.id !== id) });
    await call('db:delete', 'projectors', id);
  },
  async saveDacConfig(d) {
    const list = get().dacConfigs.filter((x) => x.key !== d.key);
    list.push(d);
    set({ dacConfigs: list });
    await call('db:put', 'dacs', { id: d.key, ...d });
  },

  async saveCue(c) {
    record('cues', c.id, `cue "${c.name}"`, get().cues.find((x) => x.id === c.id) ?? null, c);
    c.updated = Date.now();
    const list = get().cues.slice();
    const i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = c; else list.push(c);
    set({ cues: list });
    engine.send({ t: 'updateCues', cues: [c] });
    await call('db:put', 'cues', c);
  },
  async saveCues(cs) {
    for (const c of cs) record('cues', c.id, `cue "${c.name}"`, get().cues.find((x) => x.id === c.id) ?? null, c);
    const map = new Map(get().cues.map((c) => [c.id, c]));
    for (const c of cs) map.set(c.id, c);
    set({ cues: [...map.values()] });
    engine.send({ t: 'updateCues', cues: cs });
    for (const c of cs) await call('db:put', 'cues', c);
  },
  async deleteCue(id) {
    const old = get().cues.find((x) => x.id === id);
    record('cues', id, `delete cue "${old?.name}"`, old ?? null, null);
    set({ cues: get().cues.filter((c) => c.id !== id) });
    engine.send({ t: 'removeCue', id });
    await call('db:delete', 'cues', id);
  },

  async saveShow(s) {
    record('shows', s.id, `show "${s.name}"`, get().shows.find((x) => x.id === s.id) ?? null, s);
    s.updated = Date.now();
    const list = get().shows.slice();
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list[i] = s; else list.push(s);
    set({ shows: list });
    if (s.id === get().activeShowId) syncEngineShow();
    await call('db:put', 'shows', s);
  },
  async deleteShow(id) {
    const old = get().shows.find((x) => x.id === id);
    record('shows', id, `delete show "${old?.name}"`, old ?? null, null);
    const shows = get().shows.filter((s) => s.id !== id);
    set({ shows });
    await call('db:delete', 'shows', id);
    if (get().activeShowId === id && shows[0]) await get().setActiveShow(shows[0].id);
  },
  async setActiveShow(id) {
    set({ activeShowId: id });
    syncEngineShow();
    await call('settings:set', { activeShowId: id });
  },

  async refreshAssets() {
    set({ assets: await call<AssetMeta[]>('asset:list') });
  },
  async saveAsset(anim, meta) {
    const m = await call<AssetMeta>('asset:save', anim, meta);
    assetCache.set(anim.id, anim);
    engine.send({ t: 'assetChanged', id: anim.id });
    const list = get().assets.filter((a) => a.id !== m.id);
    set({ assets: [m, ...list], assetVersion: get().assetVersion + 1 });
    return m;
  },
  async updateAssetMeta(meta) {
    set({ assets: get().assets.map((a) => (a.id === meta.id ? meta : a)) });
    await call('asset:meta', meta);
  },
  async deleteAsset(id) {
    set({ assets: get().assets.filter((a) => a.id !== id) });
    assetCache.delete(id);
    await call('asset:delete', id);
  },

  async savePreset(p) {
    set({ presets: [...get().presets.filter((x) => x.id !== p.id), p] });
    await call('db:put', 'presets', p);
  },
  async deletePreset(id) {
    set({ presets: get().presets.filter((x) => x.id !== id) });
    await call('db:delete', 'presets', id);
  },
  async savePlaylist(p) {
    set({ playlists: [...get().playlists.filter((x) => x.id !== p.id), p] });
    await call('db:put', 'playlists', p);
  },
  async deletePlaylist(id) {
    set({ playlists: get().playlists.filter((x) => x.id !== id) });
    await call('db:delete', 'playlists', id);
  },

  toast(msg, kind = 'info') {
    const id = ++toastN;
    set({ toasts: [...get().toasts, { id, msg, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 7000 : 3500);
  },

  openInEditor(assetId) {
    set({ editAssetId: assetId, page: 'editor' });
  },

  async undo() {
    const op = history.undo.pop();
    if (!op) return null;
    history.redo.push(op);
    await applyHistory(op, op.before);
    return op.label;
  },
  async redo() {
    const op = history.redo.pop();
    if (!op) return null;
    history.undo.push(op);
    await applyHistory(op, op.after);
    return op.label;
  },
}));

export function activeShow(): Show | null {
  const s = useApp.getState();
  return s.shows.find((x) => x.id === s.activeShowId) ?? null;
}

export function useActiveShow(): Show | null {
  return useApp((s) => s.shows.find((x) => x.id === s.activeShowId) ?? null);
}

/** Sends the active show and the whole cue library to the engine. */
export function syncEngineShow() {
  const st = useApp.getState();
  const show = st.shows.find((s) => s.id === st.activeShowId);
  if (show) engine.send({ t: 'loadShow', show, cues: st.cues });
}

engine.onConnect(() => syncEngineShow());

// ---------------------------------------------------------------- renderer-side asset cache

const assetCache = new Map<string, Animation>();
const pending = new Set<string>();

export const uiAssets: AssetProvider = {
  getAnimation(id: string) {
    const a = assetCache.get(id);
    if (a) return a;
    if (!pending.has(id)) {
      pending.add(id);
      call<Animation | null>('asset:load', id).then((anim) => {
        pending.delete(id);
        if (anim) { assetCache.set(id, anim); useApp.setState({ assetVersion: useApp.getState().assetVersion + 1 }); }
      }).catch(() => pending.delete(id));
    }
    return null;
  },
};

export async function loadAnimation(id: string): Promise<Animation | null> {
  const a = assetCache.get(id);
  if (a) return a;
  const anim = await call<Animation | null>('asset:load', id);
  if (anim) assetCache.set(id, anim);
  return anim;
}

export function cacheAnimation(anim: Animation) {
  assetCache.set(anim.id, anim);
}

async function applyHistory(op: HistOp, value: unknown) {
  const st = useApp.getState();
  applyingHistory = true;
  try {
    const v = clone(value);
    switch (op.kind) {
      case 'cues': if (v) await st.saveCue(v as Cue); else await st.deleteCue(op.id); break;
      case 'projectors': if (v) await st.saveProjector(v as Projector); else await st.deleteProjector(op.id); break;
      case 'shows': if (v) await st.saveShow(v as Show); else await st.deleteShow(op.id); break;
      case 'settings': await st.saveSettings(v as Partial<AppSettings>); break;
    }
  } finally {
    applyingHistory = false;
    useApp.setState({ historyVersion: useApp.getState().historyVersion + 1 });
  }
}
