import { useEffect, useMemo, useState } from 'react';
import type { Animation, AssetKind, AssetMeta, EffectInstance } from '../../shared/types';
import { renderContent } from '../../shared/content';
import { defaultCue } from '../../shared/defaults';
import { GENERATORS } from '../../shared/generators';
import { frameToPoints } from '../../shared/frames';
import { useApp, uiAssets, loadAnimation } from '../lib/store';
import { bridge, call } from '../lib/api';
import { engine } from '../lib/engine';
import { renderThumbnail } from '../lib/render';
import { LaserView } from '../components/LaserView';
import { cueThumbnail } from '../components/CueEditor';
import { Field, Select, Tabs, confirmDialog } from '../components/ui';
import { ImportButton, PatternPacksPanel } from '../components/PatternTools';
import { BUILTIN_PACKS, ensureThumbnails } from '../lib/patterns';

const KINDS: AssetKind[] = ['graphic', 'animation', 'logo', 'text', 'ilda', 'beam', 'effect'];

export function LibraryPage() {
  const { assets, updateAssetMeta, deleteAsset, openInEditor, saveCue, toast, refreshAssets, presets, cues, setPage } = useApp();
  const [tab, setTab] = useState<'assets' | 'packs' | 'beams' | 'custom' | 'cues'>('assets');
  const [multi, setMulti] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'' | AssetKind>('');
  const [cat, setCat] = useState('');
  const [sort, setSort] = useState<'name' | 'recent' | 'created'>('name');
  const [favOnly, setFavOnly] = useState(false);
  const [selId, setSelId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const cats = useMemo(() => [...new Set(assets.map((a) => a.category))].sort(), [assets]);
  let list = assets.filter((a) => (!kind || a.kind === kind) && (!cat || a.category === cat) && (!favOnly || a.favourite) && `${a.name} ${a.tags.join(' ')} ${a.category}`.toLowerCase().includes(q.toLowerCase()));
  list = list.slice().sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'recent' ? b.lastUsed - a.lastUsed : b.created - a.created));
  const sel = assets.find((a) => a.id === selId) ?? null;
  const recent = assets.filter((a) => a.lastUsed).sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 8);

  const touch = (a: AssetMeta) => updateAssetMeta({ ...a, lastUsed: Date.now() });

  // generate missing thumbnails lazily
  useEffect(() => {
    const missing = assets.filter((a) => !a.thumbnail).slice(0, 5);
    for (const a of missing) void loadAnimation(a.id).then((anim) => { if (anim?.frames[0]) void updateAssetMeta({ ...a, thumbnail: renderThumbnail(frameToPoints(anim.frames[0]), 96) }); });
  }, [assets]);

  const importFiles = async (paths?: string[]) => {
    const res = await call<{ ok: boolean; meta?: AssetMeta; error?: string; file?: string; warnings?: string[] }[]>('library:import', 'replace', paths);
    await useApp.getState().loadAll();
    void ensureThumbnails();
    const ok = res.filter((r) => r.ok);
    if (ok.length) toast(`Imported ${ok.length} file(s)`, 'ok');
    for (const r of res) if (!r.ok) toast(`Failed: ${r.file}: ${r.error}`, 'error');
    for (const r of ok) if (r.warnings?.length) toast(`${r.meta?.name}: ${r.warnings.join('; ')}`, 'warn');
  };

  return (
    <div className="page" onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); const paths = [...e.dataTransfer.files].map((f) => bridge.getPathForFile?.(f) ?? '').filter((p) => /\.(ild|ilda|rzpack|rzcues|rzshow)$/i.test(p)); if (paths.length) void importFiles(paths); }}>
      <div className="page-head">
        <h1>Asset Library</h1>
        <ImportButton className="btn primary" label="Import…" />
        <button className="btn" disabled={!multi.length} onClick={async () => { const r = await call<{ file: string } | null>('pack:export', { name: multi.length === 1 ? assets.find((a) => a.id === multi[0])?.name ?? 'Animations' : 'Animations', cues: [], assetIds: multi }); if (r) toast(`Exported ${multi.length} animation(s) to ${r.file}`, 'ok'); }}>Export pack{multi.length ? ` (${multi.length})` : ''}…</button>
        <button className="btn" disabled={!multi.length} onClick={async () => { const r = await call<string[] | null>('ilda:exportMany', multi, 5); if (r) toast(`Wrote ${r.length} ILDA file(s)`, 'ok'); }}>Export ILDA files…</button>
        <button className="btn" onClick={() => setPage('editor')}>New drawing…</button>
        <span className="muted small">Ctrl-click to select several · drop .ild / .rzpack files anywhere on this page to import.</span>
      </div>
      {dragging && <div className="banner info">Drop ILDA files to import</div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'assets', label: `Graphics & animations (${assets.length})` }, { id: 'packs', label: `Pattern packs (${BUILTIN_PACKS.reduce((n, pk) => n + pk.cues.length, 0)})` }, { id: 'beams', label: 'Beam effects' }, { id: 'custom', label: `Custom effects (${presets.length})` }, { id: 'cues', label: `Cues (${cues.length})` }]} />
      {tab === 'assets' && (
        <div className="grid" style={{ gridTemplateColumns: '1fr 320px' }}>
          <div className="col">
            <div className="row">
              <input type="search" placeholder="Search name / tags" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
              <select value={kind} onChange={(e) => setKind(e.target.value as AssetKind)}><option value="">All types</option>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
              <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="name">Sort: name</option><option value="recent">Sort: recently used</option><option value="created">Sort: newest</option></select>
              <label className="check"><input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} /> ★ favourites</label>
            </div>
            {recent.length > 0 && !q && (
              <div className="row small"><span className="muted">Recently used:</span>{recent.map((a) => <span key={a.id} className="badge info" style={{ cursor: 'pointer' }} onClick={() => setSelId(a.id)}>{a.name}</span>)}</div>
            )}
            <div className="asset-grid">
              {list.map((a) => (
                <div key={a.id} className={`asset ${selId === a.id || multi.includes(a.id) ? 'sel' : ''}`} onClick={(e) => { setSelId(a.id); setMulti(e.ctrlKey || e.shiftKey ? (multi.includes(a.id) ? multi.filter((x) => x !== a.id) : [...multi, a.id]) : [a.id]); }} onDoubleClick={() => { void touch(a); openInEditor(a.id); }}>
                  {a.thumbnail ? <img src={a.thumbnail} /> : <div className="noimg" />}
                  {a.favourite && <span className="fav">★</span>}
                  <div className="meta"><b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</b><span className="muted small">{a.kind} · {a.frameCount} fr</span></div>
                </div>
              ))}
            </div>
            {!list.length && <div className="empty-state">No assets. Import ILDA files or draw in the Frame Editor.</div>}
          </div>
          <div className="col">
            {sel ? <AssetDetail key={sel.id} a={sel} onTouch={touch} /> : <div className="panel muted">Select an asset to preview. Double-click to edit.</div>}
          </div>
        </div>
      )}
      {tab === 'packs' && <PatternPacksPanel />}
      {tab === 'beams' && (
        <div className="asset-grid">
          {GENERATORS.filter((g) => g.beam).map((g) => (
            <div key={g.id} className="asset" onClick={async () => { const c = defaultCue({ name: g.name, content: { kind: 'generator', generator: g.id, params: {} }, category: 'Beams' }); c.thumbnail = cueThumbnail(c); await saveCue(c); toast(`Beam cue "${g.name}" added to Cue Library`, 'ok'); }}>
              <LaserView height={130} label={<span className="badge warn">beam</span>} source={(t) => renderContent({ kind: 'generator', generator: g.id, params: {} }, t, true, uiAssets).points} />
              <div className="meta"><b>{g.name}</b><div className="muted small">{g.description} · click to create cue</div></div>
            </div>
          ))}
        </div>
      )}
      {tab === 'custom' && (
        <div className="panel">
          {!presets.length && <div className="dim">No custom effects yet – save effect stacks as presets on the Effects page.</div>}
          {presets.map((p) => (
            <div key={p.id} className="row" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
              <b className="grow">{p.name}</b><span className="badge">{p.kind}</span>
              <span className="muted small">{Array.isArray(p.data) ? (p.data as EffectInstance[]).map((e) => e.type).join(' → ') : ''}</span>
              <button className="btn sm danger" onClick={() => useApp.getState().deletePreset(p.id)}>Delete</button>
            </div>
          ))}
        </div>
      )}
      {tab === 'cues' && (
        <div className="asset-grid">
          {cues.map((c) => (
            <div key={c.id} className="asset" onClick={() => setPage('cues')}>
              {c.thumbnail ? <img src={c.thumbnail} /> : <div className="noimg" style={{ background: c.color }} />}
              <div className="meta"><b>{c.name}</b><div className="muted small">{c.category}</div></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AssetDetail(props: { a: AssetMeta; onTouch: (a: AssetMeta) => Promise<void> }) {
  const { updateAssetMeta, deleteAsset, openInEditor, saveCue, toast } = useApp();
  const [m, setM] = useState(props.a);
  const [fmt, setFmt] = useState<'5' | '4' | '1' | '0'>('5');
  const [anim, setAnim] = useState<Animation | null>(null);
  useEffect(() => { void loadAnimation(props.a.id).then(setAnim); }, [props.a.id]);
  const save = (p: Partial<AssetMeta>) => { const n = { ...m, ...p }; setM(n); void updateAssetMeta(n); };
  return (
    <div className="panel">
      <h3>{m.name}<span className="grow" /><button className="btn sm" onClick={() => save({ favourite: !m.favourite })}>{m.favourite ? '★' : '☆'}</button></h3>
      <LaserView height={220} source={(t) => renderContent({ kind: 'animation', assetId: m.id }, t, true, uiAssets).points} />
      <div className="col" style={{ marginTop: 8 }}>
        <Field label="Name"><input type="text" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} onBlur={() => save({})} /></Field>
        <div className="row">
          <Field label="Type"><Select value={m.kind} options={KINDS} onChange={(kind) => save({ kind })} /></Field>
          <Field label="Category"><input type="text" value={m.category} onChange={(e) => setM({ ...m, category: e.target.value })} onBlur={() => save({})} /></Field>
        </div>
        <Field label="Tags"><input type="text" value={m.tags.join(', ')} onChange={(e) => setM({ ...m, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} onBlur={() => save({})} /></Field>
        <div className="kv small"><span>Frames</span><span>{m.frameCount}</span><span>Points</span><span>{m.pointCount}</span><span>FPS</span><span>{anim?.fps ?? '–'}</span><span>File</span><span className="mono">{m.file}</span></div>
        <div className="row">
          <button className="btn primary" onClick={() => { void props.onTouch(m); openInEditor(m.id); }}>Edit</button>
          <button className="btn" onClick={async () => { const c = defaultCue({ name: m.name, content: { kind: 'animation', assetId: m.id }, category: m.kind === 'ilda' ? 'ILDA' : 'Animations' }); c.thumbnail = m.thumbnail; await saveCue(c); void props.onTouch(m); toast(`Cue "${m.name}" created`, 'ok'); }}>Make cue</button>
          <button className="btn" onClick={() => { const c = defaultCue({ id: `quick_${m.id}`, name: m.name, content: { kind: 'animation', assetId: m.id } }); engine.send({ t: 'updateCues', cues: [c] }); engine.send({ t: 'cueGo', cueId: c.id, source: 'library' }); void props.onTouch(m); }}>GO</button>
        </div>
        <div className="row">
          <select value={fmt} onChange={(e) => setFmt(e.target.value as typeof fmt)}>
            <option value="5">ILDA format 5 (2D true colour)</option><option value="4">Format 4 (3D true colour)</option><option value="1">Format 1 (2D palette)</option><option value="0">Format 0 (3D palette)</option>
          </select>
          <button className="btn" onClick={async () => { const f = await call<string | null>('asset:exportIlda', m.id, +fmt); if (f) toast(`Exported ${f}`, 'ok'); }}>Export</button>
          <button className="btn danger" onClick={async () => { if (await confirmDialog(`Delete "${m.name}"?`, 'Cues using this asset will output nothing.', { danger: true, okLabel: 'Delete' })) await deleteAsset(m.id); }}>Delete</button>
        </div>
      </div>
    </div>
  );
}
