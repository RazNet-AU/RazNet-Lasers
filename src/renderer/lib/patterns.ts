// Pattern utilities for the UI: baking procedural cues into real frames (for ILDA export or
// the frame editor), installing the built-in pattern packs, and thumbnail generation.

import type { Animation, Cue, CueBank, LaserPoint, Show } from '../../shared/types';
import { renderCue } from '../../shared/content';
import { pointsToFrame, frameToPoints } from '../../shared/frames';
import { BUILTIN_PACKS } from '../../shared/packs';
import { defaultBank, defaultShow } from '../../shared/defaults';
import { uid } from '../../shared/util';
import { renderThumbnail } from './render';
import { call } from './api';
import { useApp, uiAssets, loadAnimation, withoutHistory } from './store';

/** Renders `seconds` of a cue at `fps` into point frames (content + effects, before projector geometry). */
export function bakeCueFrames(cue: Cue, seconds: number, fps: number): LaserPoint[][] {
  const n = Math.max(1, Math.round(seconds * fps));
  const frames: LaserPoint[][] = [];
  for (let i = 0; i < n; i++) frames.push(renderCue(cue, (i / fps) * (cue.speed || 1), uiAssets).points);
  return frames;
}

export function bakeCueToAnimation(cue: Cue, seconds: number, fps: number): Animation {
  return { id: uid('anim_'), name: `${cue.name} (baked)`, fps, source: 'generated', frames: bakeCueFrames(cue, seconds, fps).map((pts) => pointsToFrame(pts)) };
}

export async function exportCueAsIlda(cue: Cue, seconds: number, fps: number, format: 0 | 1 | 4 | 5 = 5): Promise<string | null> {
  if (cue.content.kind === 'animation') await loadAnimation(cue.content.assetId);
  return call<string | null>('ilda:exportFrames', bakeCueFrames(cue, seconds, fps), cue.name, format);
}

export async function saveCueAsAnimation(cue: Cue, seconds: number, fps: number) {
  if (cue.content.kind === 'animation') await loadAnimation(cue.content.assetId);
  const anim = bakeCueToAnimation(cue, seconds, fps);
  return useApp.getState().saveAsset(anim, { kind: 'animation', category: 'Baked patterns', tags: ['baked'], thumbnail: renderThumbnail(frameToPoints(anim.frames[0]), 96) });
}

/** Generates thumbnails for cues and assets that do not have one yet. */
export async function ensureThumbnails() {
  const st = useApp.getState();
  const missing = st.cues.filter((c) => !c.thumbnail);
  for (const c of missing) if (c.content.kind === 'animation') await loadAnimation(c.content.assetId).catch(() => null);
  const updated = missing.map((c) => { try { const pts = renderCue(c, 0.5, uiAssets).points; return { ...c, thumbnail: pts.length ? renderThumbnail(pts, 96) : undefined }; } catch { return c; } }).filter((c) => c.thumbnail);
  if (updated.length) await withoutHistory(() => st.saveCues(updated));
  for (const a of st.assets.filter((x) => !x.thumbnail)) {
    const anim = await loadAnimation(a.id).catch(() => null);
    if (anim?.frames[0]) await st.updateAssetMeta({ ...a, thumbnail: renderThumbnail(frameToPoints(anim.frames[0]), 96) });
  }
}

const LIBRARY_SHOW_ID = 'show_pattern_library';

/**
 * Installs a built-in pack: adds/updates its cues in the cue library and lays them out as
 * 5×5 cue banks in the "Pattern Library" show (created on first install).
 */
export async function installBuiltinPack(packId: string): Promise<{ cues: number; banks: number }> {
  const pack = BUILTIN_PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error('unknown pack');
  const st = useApp.getState();
  const cues = pack.cues.map((c) => ({ ...c, thumbnail: renderThumbnail(renderCue(c, 0.5, uiAssets).points, 96) }));
  await withoutHistory(() => st.saveCues(cues));
  const existing = st.shows.find((s) => s.id === LIBRARY_SHOW_ID);
  const show: Show = existing ? { ...existing } : { ...defaultShow('Pattern Library'), id: LIBRARY_SHOW_ID, folder: 'Pattern packs', description: 'Built-in pattern packs laid out as cue banks.', banks: [] };
  const per = 25;
  const banks: CueBank[] = [];
  for (let i = 0; i < cues.length; i += per) {
    const name = `${pack.bankPrefix} ${String.fromCharCode(65 + i / per)}`;
    const old = show.banks.find((b) => b.name === name);
    const bank = old ? { ...old } : defaultBank(name, 5, 5);
    bank.rows = 5; bank.cols = 5;
    bank.slots = Array.from({ length: per }, (_, k) => cues[i + k]?.id ?? null);
    banks.push(bank);
  }
  show.banks = [...show.banks.filter((b) => !banks.some((n) => n.name === b.name)), ...banks];
  await withoutHistory(() => st.saveShow(show));
  return { cues: cues.length, banks: banks.length };
}

export function isPackInstalled(packId: string): boolean {
  const pack = BUILTIN_PACKS.find((p) => p.id === packId);
  if (!pack) return false;
  const ids = new Set(useApp.getState().cues.map((c) => c.id));
  return pack.cues.every((c) => ids.has(c.id));
}

export { BUILTIN_PACKS };
