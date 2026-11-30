import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { Playlist, Show } from '../../shared/types';
import { defaultShow } from '../../shared/defaults';
import { deepClone, uid } from '../../shared/util';
import { useApp } from '../lib/store';
import { call } from '../lib/api';
import { engine, useEngineStatus } from '../lib/engine';
import { transport } from '../lib/audio';
import { formatTime } from '../../shared/timecode';
import { Check, Field, NumberInput, confirmDialog, promptDialog } from '../components/ui';

// playlist runner lives outside the page so it keeps running when navigating
interface Runner { playlistId: string | null; index: number; waiting: boolean; set(p: Partial<Runner>): void }
const useRunner = create<Runner>((set) => ({ playlistId: null, index: 0, waiting: false, set: (p) => set(p) }));

async function startShow(show: Show) {
  await useApp.getState().setActiveShow(show.id);
  transport.stop();
  setTimeout(() => { transport.seek(0); transport.play(); }, 400); // allow audio to load
}

engine.onEvent((ev) => {
  if (ev.name !== 'timelineEnded') return;
  const r = useRunner.getState();
  if (!r.playlistId) return;
  const pl = useApp.getState().playlists.find((p) => p.id === r.playlistId);
  if (!pl || !pl.autoAdvance) return;
  const next = r.index + 1;
  if (next >= pl.showIds.length) { r.set({ playlistId: null, waiting: false }); useApp.getState().toast(`Playlist "${pl.name}" finished`, 'ok'); return; }
  r.set({ waiting: true });
  setTimeout(() => {
    const show = useApp.getState().shows.find((s) => s.id === pl.showIds[next]);
    if (!useRunner.getState().playlistId) return;
    useRunner.getState().set({ index: next, waiting: false });
    if (show) void startShow(show);
  }, pl.gapSec * 1000);
});

export function PlaylistsPage() {
  const { playlists, shows, savePlaylist, deletePlaylist, saveShow, setActiveShow, activeShowId, toast, loadAll, deleteShow } = useApp();
  const runner = useRunner();
  const st = useEngineStatus();
  const [selId, setSelId] = useState<string | null>(playlists[0]?.id ?? null);
  const pl = playlists.find((p) => p.id === selId);
  const folders = [...new Set(shows.map((s) => s.folder || ''))].sort();
  const set = (p: Partial<Playlist>) => pl && savePlaylist({ ...pl, ...p });
  const dragFrom = useRef<number | null>(null);
  useEffect(() => { if (!selId && playlists[0]) setSelId(playlists[0].id); }, [playlists]);

  const play = (p: Playlist, idx = 0) => {
    const show = shows.find((s) => s.id === p.showIds[idx]);
    if (!show) return;
    runner.set({ playlistId: p.id, index: idx, waiting: false });
    void startShow(show);
  };

  return (
    <div className="page">
      <div className="page-head"><h1>Playlists & Shows</h1></div>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="panel">
          <h3>Shows <span className="grow" />
            <button className="btn sm primary" onClick={async () => { const n = await promptDialog('New show name', 'New Show'); if (n) { const s = defaultShow(n); await saveShow(s); } }}>+ New</button>
            <button className="btn sm" onClick={async () => { const r = await call<{ show: Show | null } | null>('package:import'); if (r) { await loadAll(); toast(r.show ? `Imported show "${r.show.name}"` : 'Imported', 'ok'); } }}>Import…</button>
          </h3>
          {folders.map((f) => (
            <div key={f || 'root'}>
              <div className="muted small" style={{ margin: '8px 0 2px' }}>📁 {f || 'No folder'}</div>
              {shows.filter((s) => (s.folder || '') === f).map((s) => (
                <div key={s.id} className={`list-item ${s.id === activeShowId ? 'sel' : ''}`}>
                  <span className="grow" onClick={() => setActiveShow(s.id)}><b>{s.name}</b> <span className="muted small">{s.timeline.tracks.reduce((n, t) => n + t.blocks.length, 0)} blocks · {s.banks.length} banks{s.audio ? ' · ♪' : ''}</span></span>
                  {s.id === activeShowId && <span className="badge ok">active</span>}
                  <button className="btn sm" onClick={async () => { const n = await promptDialog('Rename show', s.name); if (n) await saveShow({ ...s, name: n }); }}>Rename</button>
                  <button className="btn sm" onClick={async () => { const n = await promptDialog('Folder', s.folder); if (n !== null) await saveShow({ ...s, folder: n }); }}>Folder</button>
                  <button className="btn sm" onClick={() => saveShow({ ...deepClone(s), id: uid('show_'), name: s.name + ' copy' })}>Duplicate</button>
                  <button className="btn sm" onClick={async () => { const r = await call<{ file: string; manifest: { missing: string[] } } | null>('show:export', s.id); if (r) toast(`Exported ${r.file}${r.manifest.missing.length ? ` – missing: ${r.manifest.missing.join(', ')}` : ''}`, r.manifest.missing.length ? 'warn' : 'ok'); }}>Export</button>
                  <button className="btn sm danger" disabled={shows.length < 2} onClick={async () => { if (await confirmDialog(`Delete show "${s.name}"?`, undefined, { danger: true, okLabel: 'Delete' })) await deleteShow(s.id); }}>✕</button>
                </div>
              ))}
            </div>
          ))}
          <p className="muted small">Exported .rzshow packages contain the show, its cues, all animations and the audio file, so they can be moved to another installation.</p>
        </div>

        <div className="col">
          <div className="panel">
            <h3>Playlists <span className="grow" /><button className="btn sm primary" onClick={async () => { const n = await promptDialog('Playlist name', 'Playlist'); if (n) { const p: Playlist = { id: uid('pl_'), name: n, showIds: [], autoAdvance: true, gapSec: 2 }; await savePlaylist(p); setSelId(p.id); } }}>+ New</button></h3>
            <div className="row">{playlists.map((p) => <button key={p.id} className={`btn ${p.id === selId ? 'on' : ''}`} onClick={() => setSelId(p.id)}>{p.name}</button>)}</div>
          </div>
          {pl && (
            <div className="panel">
              <h3>{pl.name}<span className="grow" />
                {runner.playlistId === pl.id ? <button className="btn sm" onClick={() => { runner.set({ playlistId: null }); transport.stop(); }}>■ Stop playlist</button>
                  : <button className="btn sm primary" disabled={!pl.showIds.length} onClick={() => play(pl)}>▶ Play playlist</button>}
              </h3>
              <div className="row">
                <Field label="Name"><input type="text" value={pl.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                <Field label="Gap between shows (s)"><NumberInput value={pl.gapSec} min={0} max={600} step={1} onChange={(gapSec) => set({ gapSec })} /></Field>
                <Check label="Auto-advance" checked={pl.autoAdvance} onChange={(autoAdvance) => set({ autoAdvance })} />
              </div>
              {runner.playlistId === pl.id && <div className="banner info" style={{ marginTop: 8 }}>Playing {runner.index + 1}/{pl.showIds.length}{runner.waiting ? ' – waiting for next show…' : ''} · {formatTime(st?.clock.time ?? 0)}</div>}
              <div style={{ marginTop: 8 }}>
                {pl.showIds.map((id, i) => {
                  const s = shows.find((x) => x.id === id);
                  return (
                    <div key={id + i} className={`list-item ${runner.playlistId === pl.id && runner.index === i ? 'sel' : ''}`} draggable onDragStart={() => { dragFrom.current = i; }} onDragOver={(e) => e.preventDefault()}
                      onDrop={() => { const f = dragFrom.current; if (f === null) return; const ids = pl.showIds.slice(); const [x] = ids.splice(f, 1); ids.splice(i, 0, x); set({ showIds: ids }); }}>
                      <span className="mono dim">{i + 1}</span><b className="grow">{s?.name ?? 'missing show'}</b>
                      <span className="muted small">{s ? `${formatTime(s.timeline.durationSec)}` : ''}</span>
                      <button className="btn sm" onClick={() => play(pl, i)}>▶</button>
                      <button className="btn sm icon danger" onClick={() => set({ showIds: pl.showIds.filter((_, j) => j !== i) })}>✕</button>
                    </div>
                  );
                })}
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <select value="" onChange={(e) => { if (e.target.value) set({ showIds: [...pl.showIds, e.target.value] }); }}>
                  <option value="">+ Add show…</option>
                  {shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button className="btn sm danger right" onClick={async () => { if (await confirmDialog(`Delete playlist "${pl.name}"?`, undefined, { danger: true })) { await deletePlaylist(pl.id); setSelId(null); } }}>Delete playlist</button>
              </div>
              <p className="muted small">Each show plays its timeline from the start; when the timeline reaches its end the next show is loaded after the gap.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
