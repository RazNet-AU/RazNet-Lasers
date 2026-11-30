import { useMemo, useState } from 'react';
import type { Cue } from '../../shared/types';
import { defaultCue } from '../../shared/defaults';
import { renderCue } from '../../shared/content';
import { deepClone, uid } from '../../shared/util';
import { useApp, useActiveShow, uiAssets } from '../lib/store';
import { call } from '../lib/api';
import { goCue, keyLabel, bindingLabel } from '../lib/control';
import { engine } from '../lib/engine';
import { LaserView } from '../components/LaserView';
import { CueEditor, cueThumbnail } from '../components/CueEditor';
import { confirmDialog } from '../components/ui';
import { BakeDialog, ImportButton } from '../components/PatternTools';

export function CueLibraryPage() {
  const { cues, saveCue, deleteCue, toast, saveShow, loadAll } = useApp();
  const show = useActiveShow();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [groupBy, setGroupBy] = useState<'category' | 'group' | 'none'>('category');
  const [sel, setSel] = useState<string[]>([]);
  const [edit, setEdit] = useState<Cue | null>(null);
  const [bake, setBake] = useState<Cue | null>(null);
  const cats = useMemo(() => [...new Set(cues.map((c) => c.category))].sort(), [cues]);
  const list = cues.filter((c) => (!cat || c.category === cat) && `${c.name} ${c.description} ${c.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  const groups = new Map<string, Cue[]>();
  for (const c of list) { const k = groupBy === 'none' ? 'All cues' : groupBy === 'group' ? c.group || '(no group)' : c.category; groups.set(k, [...(groups.get(k) ?? []), c]); }
  const current = cues.find((c) => c.id === sel[0]);
  const seq = show?.cueSequence ?? [];

  const toggle = (id: string, multi: boolean) => setSel(multi ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id]);
  const dup = async () => { for (const id of sel) { const c = cues.find((x) => x.id === id); if (c) await saveCue({ ...deepClone(c), id: uid('cue_'), name: c.name + ' copy', key: null, midi: null }); } toast('Duplicated', 'ok'); };
  const del = async () => {
    if (!(await confirmDialog(`Delete ${sel.length} cue(s)?`, 'Bank slots and timeline blocks that reference them will become empty.', { danger: true, okLabel: 'Delete' }))) return;
    for (const id of sel) await deleteCue(id);
    setSel([]);
  };
  const setSeq = (ids: string[]) => show && saveShow({ ...show, cueSequence: ids });

  return (
    <div className="page">
      <div className="page-head">
        <h1>Cue Library</h1>
        <input type="search" placeholder="Search name, description, tags" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}><option value="category">Group by category</option><option value="group">Group by group</option><option value="none">No grouping</option></select>
        <div className="row right">
          <button className="btn primary" onClick={() => setEdit(defaultCue())}>+ New cue</button>
          <button className="btn" disabled={!sel.length} onClick={dup}>Duplicate</button>
          <button className="btn danger" disabled={!sel.length} onClick={del}>Delete</button>
          <button className="btn" disabled={!sel.length} title="Exports the selected cues/patterns with the animations they use" onClick={async () => { const picked = cues.filter((c) => sel.includes(c.id)); const r = await call<{ file: string } | null>('pack:export', { name: picked.length === 1 ? picked[0].name : `${picked.length} patterns`, cues: picked }); if (r) toast(`Exported ${picked.length} pattern(s) to ${r.file}`, 'ok'); }}>Export pack{sel.length ? ` (${sel.length})` : ''}…</button>
          <ImportButton />
        </div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: '1fr 320px' }}>
        <div className="panel" style={{ padding: 0 }}>
          <table className="tbl">
            <thead><tr><th style={{ width: 54 }} /><th>Name</th><th>Content</th><th>Effects</th><th>Trigger</th><th>Key / MIDI</th><th>Timing</th><th /></tr></thead>
            <tbody>
              {[...groups.entries()].map(([g, cs]) => [
                <tr key={`g-${g}`}><td colSpan={8} style={{ background: 'var(--panel2)', fontWeight: 600, color: 'var(--muted)' }}>{g} <span className="dim">({cs.length})</span></td></tr>,
                ...cs.map((c) => (
                  <tr key={c.id} className={sel.includes(c.id) ? 'sel' : ''} onClick={(e) => toggle(c.id, e.ctrlKey || e.shiftKey)} onDoubleClick={() => setEdit(c)} draggable onDragStart={(e) => e.dataTransfer.setData('text/cue', c.id)}>
                    <td>{c.thumbnail ? <img src={c.thumbnail} width={40} height={40} style={{ borderRadius: 4, border: `2px solid ${c.color}` }} /> : <div style={{ width: 40, height: 40, borderRadius: 4, background: c.color }} />}</td>
                    <td><b>{c.name}</b><div className="muted small">{c.description}</div></td>
                    <td className="small">{c.content.kind === 'generator' ? c.content.generator : c.content.kind === 'animation' ? 'animation' : '–'}</td>
                    <td className="small">{c.effects.length || ''}</td>
                    <td className="small">{c.triggerMode}{c.stack ? ' · stack' : ''}{c.loop ? '' : ' · once'}</td>
                    <td className="small">{keyLabel(c.key)} {bindingLabel(c.midi)}</td>
                    <td className="small">{c.durationSec ? `${c.durationSec}s` : '∞'} · {c.transition}</td>
                    <td><button className="btn sm" onClick={(e) => { e.stopPropagation(); goCue(c.id); }}>GO</button></td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
          {!list.length && <div className="empty-state">No cues match.</div>}
        </div>
        <div className="col">
          {current ? (
            <div className="panel">
              <h3>{current.name}</h3>
              <LaserView height={220} source={(t) => renderCue(current, t * current.speed, uiAssets).points} />
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn primary" onClick={() => setEdit(current)}>Edit</button>
                <button className="btn" title="Render to frames: save as animation or export as ILDA" onClick={() => setBake(current)}>Bake / ILDA…</button>
                <button className="btn" onClick={() => goCue(current.id)}>GO (output)</button>
                <button className="btn" onClick={() => engine.send({ t: 'cueStop', cueId: current.id })}>Stop</button>
                <button className="btn" onClick={async () => { await saveCue({ ...current, thumbnail: cueThumbnail(current) }); }}>Refresh thumbnail</button>
              </div>
            </div>
          ) : <div className="panel muted">Select a cue to preview it. Double-click to edit. Ctrl-click to multi-select. Drag cues to the GO list below or onto Live / Timeline.</div>}
          <div className="panel" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData('text/cue'); if (id && !seq.includes(id)) void setSeq([...seq, id]); }}>
            <h3>GO cue list – {show?.name} <span className="grow" />{seq.length > 0 && <button className="btn sm" onClick={() => setSeq([])}>Clear</button>}</h3>
            <div className="muted small" style={{ marginBottom: 6 }}>Order used by GO / Next / Previous. Empty = the current live bank order. Drop cues here.</div>
            {seq.map((id, i) => {
              const c = cues.find((x) => x.id === id);
              return (
                <div key={id + i} className="row nowrap" style={{ padding: '2px 0' }} draggable onDragStart={(e) => e.dataTransfer.setData('text/seq', String(i))}
                  onDrop={(e) => { const from = e.dataTransfer.getData('text/seq'); if (from !== '') { e.stopPropagation(); const s = seq.slice(); const [x] = s.splice(+from, 1); s.splice(i, 0, x); void setSeq(s); } }}>
                  <span className="mono dim" style={{ width: 22 }}>{i + 1}</span>
                  <span className="swatch" style={{ background: c?.color ?? '#555' }} />
                  <span className="grow">{c?.name ?? <span className="danger-text">missing cue</span>}</span>
                  <button className="btn sm icon" disabled={i === 0} onClick={() => { const s = seq.slice(); [s[i - 1], s[i]] = [s[i], s[i - 1]]; void setSeq(s); }}>↑</button>
                  <button className="btn sm icon" disabled={i === seq.length - 1} onClick={() => { const s = seq.slice(); [s[i + 1], s[i]] = [s[i], s[i + 1]]; void setSeq(s); }}>↓</button>
                  <button className="btn sm icon danger" onClick={() => void setSeq(seq.filter((_, j) => j !== i))}>✕</button>
                </div>
              );
            })}
            {sel.length > 0 && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => void setSeq([...seq, ...sel.filter((id) => !seq.includes(id))])}>Add selected ({sel.length})</button>}
          </div>
        </div>
      </div>
      {edit && <CueEditor cue={edit} onClose={() => setEdit(null)} onSaved={(c) => setSel([c.id])} />}
      {bake && <BakeDialog cue={bake} onClose={() => setBake(null)} />}
    </div>
  );
}
