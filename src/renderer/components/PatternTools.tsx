import { useMemo, useState } from 'react';
import type { Cue } from '../../shared/types';
import { renderCue } from '../../shared/content';
import { useApp, uiAssets } from '../lib/store';
import { call } from '../lib/api';
import { engine } from '../lib/engine';
import { renderThumbnail } from '../lib/render';
import { BUILTIN_PACKS, ensureThumbnails, exportCueAsIlda, installBuiltinPack, isPackInstalled, saveCueAsAnimation } from '../lib/patterns';
import { Field, Modal, NumberInput, Select } from './ui';
import { LaserView } from './LaserView';

type ImportResult = { ok: boolean; file: string; kind?: string; assets?: number; cues?: number; presets?: number; shows?: number; warnings?: string[]; error?: string };

/** One import entry point: ILDA files and RazNet packages (.rzpack / .rzcues / .rzshow). */
export function ImportButton(props: { label?: string; className?: string }) {
  const { loadAll, toast } = useApp();
  const [ask, setAsk] = useState(false);
  const [conflict, setConflict] = useState<'replace' | 'copy'>('replace');
  const run = async () => {
    setAsk(false);
    const res = await call<ImportResult[]>('library:import', conflict);
    if (!res.length) return;
    await loadAll();
    void ensureThumbnails();
    const ok = res.filter((r) => r.ok);
    const sum = (k: 'assets' | 'cues' | 'presets' | 'shows') => ok.reduce((n, r) => n + (r[k] ?? 0), 0);
    if (ok.length) toast(`Imported ${ok.length} file(s): ${sum('cues')} cues/patterns, ${sum('assets')} animations, ${sum('presets')} presets, ${sum('shows')} shows`, 'ok');
    for (const r of res) if (!r.ok) toast(`${r.file}: ${r.error}`, 'error');
    for (const r of ok) if (r.warnings?.length) toast(`${r.file}: ${r.warnings.join('; ')}`, 'warn');
  };
  return (
    <>
      <button className={props.className ?? 'btn'} onClick={() => setAsk(true)}>{props.label ?? 'Import…'}</button>
      {ask && (
        <Modal title="Import patterns & animations" size="sm" onClose={() => setAsk(false)} footer={<><button className="btn" onClick={() => setAsk(false)}>Cancel</button><button className="btn primary" onClick={run}>Choose files…</button></>}>
          <p className="muted">Supported: ILDA animations (.ild), pattern packs (.rzpack), cue packages (.rzcues) and shows (.rzshow). You can select several files.</p>
          <Field label="If an item already exists">
            <Select value={conflict} onChange={setConflict} options={[{ value: 'replace', label: 'Replace it (update to the imported version)' }, { value: 'copy', label: 'Keep both (import as a copy)' }]} />
          </Field>
        </Modal>
      )}
    </>
  );
}

/** Bake a procedural cue into frames: save as an editable animation or export as ILDA. */
export function BakeDialog(props: { cue: Cue; onClose: () => void }) {
  const { toast } = useApp();
  const [seconds, setSeconds] = useState(4);
  const [fps, setFps] = useState(30);
  const [format, setFormat] = useState<'5' | '4' | '1' | '0'>('5');
  const frames = Math.max(1, Math.round(seconds * fps));
  const c = props.cue;
  return (
    <Modal title={`Bake “${c.name}”`} onClose={props.onClose} footer={<>
      <button className="btn" onClick={props.onClose}>Close</button>
      <button className="btn" onClick={async () => { const m = await saveCueAsAnimation(c, seconds, fps); toast(`Saved animation "${m.name}" (${m.frameCount} frames) – open it in the Frame Editor`, 'ok'); props.onClose(); }}>Save as animation</button>
      <button className="btn primary" onClick={async () => { const f = await exportCueAsIlda(c, seconds, fps, +format as 5); if (f) { toast(`Exported ${f}`, 'ok'); props.onClose(); } }}>Export ILDA…</button>
    </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 260px', gap: 14 }}>
        <div className="col">
          <p className="muted small">Renders the cue's generator and effects into real frames. Use it to share patterns with other ILDA software, or to hand-edit a procedural pattern in the Frame Editor. Choose a length that covers one full cycle of the animation for seamless looping.</p>
          <div className="fields">
            <Field label="Length (s)"><NumberInput value={seconds} min={0.1} max={120} step={0.5} onChange={setSeconds} /></Field>
            <Field label="Frame rate"><NumberInput value={fps} min={1} max={60} step={1} onChange={(v) => setFps(Math.round(v))} /></Field>
            <Field label="ILDA format"><Select value={format} onChange={setFormat} options={[{ value: '5', label: '5 – 2D true colour' }, { value: '4', label: '4 – 3D true colour' }, { value: '1', label: '1 – 2D palette' }, { value: '0', label: '0 – 3D palette' }]} /></Field>
          </div>
          <span className="small">{frames} frames{frames > 1200 ? ' – large file' : ''}</span>
        </div>
        <LaserView height={220} source={(t) => renderCue(c, (t % seconds) * (c.speed || 1), uiAssets).points} />
      </div>
    </Modal>
  );
}

/** Built-in pattern packs: preview, install into the cue library, export as .rzpack. */
export function PatternPacksPanel() {
  const { toast, cues } = useApp();
  const [open, setOpen] = useState(BUILTIN_PACKS[0].id);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Cue | null>(null);
  const pack = BUILTIN_PACKS.find((p) => p.id === open)!;
  const thumbs = useMemo(() => new Map(pack.cues.map((c) => [c.id, renderThumbnail(renderCue(c, 0.6, uiAssets).points, 96)])), [pack]);
  void cues; // re-render when the library changes (installed state)
  return (
    <div className="grid" style={{ gridTemplateColumns: '1fr 320px' }}>
      <div className="col">
        <div className="row">
          {BUILTIN_PACKS.map((p) => <button key={p.id} className={`btn ${p.id === open ? 'on' : ''}`} onClick={() => setOpen(p.id)}>{p.name}{isPackInstalled(p.id) ? ' ✓' : ''}</button>)}
          <div className="row right">
            <ImportButton label="Import pack / ILDA…" />
          </div>
        </div>
        <div className="panel">
          <h3>{pack.name}<span className="grow" />
            <button className="btn sm primary" disabled={!!busy} onClick={async () => { setBusy(pack.id); try { const r = await installBuiltinPack(pack.id); toast(`Installed ${r.cues} patterns into the Cue Library and ${r.banks} cue banks in the “Pattern Library” show`, 'ok'); } finally { setBusy(null); } }}>{busy ? 'Installing…' : isPackInstalled(pack.id) ? 'Re-install / update' : 'Install pack'}</button>
            <button className="btn sm" onClick={async () => { const r = await call<{ file: string } | null>('pack:export', { name: pack.name, cues: pack.cues }); if (r) toast(`Exported ${r.file}`, 'ok'); }}>Export as .rzpack…</button>
          </h3>
          <p className="muted small">{pack.description}</p>
          <div className="asset-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
            {pack.cues.map((c, i) => (
              <div key={c.id} className={`asset ${preview?.id === c.id ? 'sel' : ''}`} onClick={() => setPreview(c)}>
                <img src={thumbs.get(c.id)} />
                <div className="meta"><span className="dim small">{i + 1}.</span> <b className="small">{c.name}</b></div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="col">
        {preview ? (
          <div className="panel">
            <h3>{preview.name}</h3>
            <LaserView height={240} source={(t) => renderCue(preview, t * (preview.speed || 1), uiAssets).points} />
            <div className="muted small" style={{ marginTop: 6 }}>{preview.content.kind === 'generator' ? preview.content.generator : ''}{preview.effects.length ? ` + ${preview.effects.map((e) => e.type).join(', ')}` : ''}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" onClick={() => { engine.send({ t: 'updateCues', cues: [{ ...preview, id: `quick_${preview.id}` }] }); engine.send({ t: 'cueGo', cueId: `quick_${preview.id}`, source: 'packs' }); }}>GO (output)</button>
              <button className="btn" onClick={() => engine.send({ t: 'cueStop', cueId: `quick_${preview.id}` })}>Stop</button>
            </div>
            {(pack.id === 'beams50' || pack.id === 'sheets50') && <div className="banner warn small" style={{ marginTop: 8 }}><span>Beam patterns only output on projectors with beams permitted (Laser Setup → Safety).</span></div>}
          </div>
        ) : <div className="panel muted">Click a pattern to preview it.</div>}
      </div>
    </div>
  );
}
