import { useEffect, useMemo, useState } from 'react';
import type { Cue, CueBank, EffectInstance, Show } from '../../shared/types';
import { defaultBank, defaultCue } from '../../shared/defaults';
import { GENERATORS, defaultsForGenerator } from '../lib/genHelpers';
import { EFFECTS, EFFECT_MAP, newEffect } from '../../shared/effects';
import { useApp, useActiveShow } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { goCue, keyLabel, releaseCue, runAction } from '../lib/control';
import { OutputMonitor } from '../components/LaserView';
import { BeatPanel } from '../components/BeatPanel';
import { DmxFaders } from '../components/ControlIO';
import { CueEditor } from '../components/CueEditor';
import { Modal, NumberInput, ParamEditor, Tabs, confirmDialog, promptDialog } from '../components/ui';
import { deepClone } from '../../shared/util';
import { useLiveFx } from '../lib/liveFx';
import { MasterOverlayFaders, PlaybackOverlayPanel, overlayActive } from '../components/PlaybackControls';
import { colourFaderCss } from '../../shared/overlay';


function fireQuick(cue: Cue) {
  engine.send({ t: 'updateCues', cues: [cue] });
  engine.send({ t: 'cueGo', cueId: cue.id, source: 'quick' });
}

export function LivePage() {
  const show = useActiveShow();
  const { cues, saveShow, settings, saveCue } = useApp();
  const st = useEngineStatus();
  const [bankIdx, setBankIdx] = useState(0);
  const [editing, setEditing] = useState(false);
  const [assignSlot, setAssignSlot] = useState<number | null>(null);
  const [editCue, setEditCue] = useState<Cue | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const bank = show?.banks[Math.min(bankIdx, (show?.banks.length ?? 1) - 1)];
  const cueMap = useMemo(() => new Map(cues.map((c) => [c.id, c])), [cues]);

  // GO / next / prev follows the show cue list, or the visible bank when no list is set
  useEffect(() => {
    if (!show || !bank) return;
    const ids = show.cueSequence.length ? show.cueSequence : (bank.slots.filter(Boolean) as string[]);
    engine.send({ t: 'setSequence', ids });
  }, [show?.id, bank?.id, bank?.slots.join(','), show?.cueSequence.join(',')]);

  if (!show || !bank) return <div className="page">No show loaded.</div>;

  const saveBank = (b: CueBank) => saveShow({ ...show, banks: show.banks.map((x) => (x.id === b.id ? b : x)) });
  const setSlot = (i: number, id: string | null) => { const slots = bank.slots.slice(); slots[i] = id; void saveBank({ ...bank, slots }); };
  const resize = (rows: number, cols: number) => {
    const slots: (string | null)[] = Array(rows * cols).fill(null);
    // keep cue positions by row/col
    for (let r = 0; r < Math.min(rows, bank.rows); r++) for (let c = 0; c < Math.min(cols, bank.cols); c++) slots[r * cols + c] = bank.slots[r * bank.cols + c] ?? null;
    const dropped = bank.slots.filter(Boolean).length - slots.filter(Boolean).length;
    for (const id of bank.slots) if (id && dropped > 0 && !slots.includes(id)) { const free = slots.indexOf(null); if (free >= 0) slots[free] = id; }
    void saveBank({ ...bank, rows, cols, slots });
  };
  const active = new Map((st?.live ?? []).filter((l) => l.source === 'live').map((l) => [l.cueId, l]));
  const size = settings.liveButtonSize;

  return (
    <div className="page noscroll">
      <div className="page-head">
        <h1>Live Show</h1>
        <span className="muted">{show.name}</span>
        <div className="tabs" style={{ margin: 0, border: 0 }}>
          {show.banks.map((b, i) => <button key={b.id} className={i === bankIdx ? 'active' : ''} onClick={() => setBankIdx(i)}>{b.name}</button>)}
          <button title="Add bank" onClick={async () => { const n = await promptDialog('New cue bank', `Bank ${show.banks.length + 1}`); if (n) { await saveShow({ ...show, banks: [...show.banks, defaultBank(n, bank.rows, bank.cols)] }); setBankIdx(show.banks.length); } }}>＋</button>
        </div>
        <div className="row right">
          <button className={`btn ${editing ? 'on' : ''}`} onClick={() => setEditing(!editing)}>{editing ? 'Done editing' : 'Edit layout'}</button>
          {editing && <>
            <span className="muted small">Rows</span><NumberInput value={bank.rows} min={1} max={10} step={1} width={50} onChange={(r) => resize(Math.round(r), bank.cols)} />
            <span className="muted small">Cols</span><NumberInput value={bank.cols} min={1} max={12} step={1} width={50} onChange={(c) => resize(bank.rows, Math.round(c))} />
            <button className="btn sm" onClick={async () => { const n = await promptDialog('Rename bank', bank.name); if (n) void saveBank({ ...bank, name: n }); }}>Rename</button>
            <button className="btn sm danger" disabled={show.banks.length < 2} onClick={async () => { if (await confirmDialog(`Delete bank "${bank.name}"?`, 'Cues stay in the library.', { danger: true, okLabel: 'Delete' })) { await saveShow({ ...show, banks: show.banks.filter((b) => b.id !== bank.id) }); setBankIdx(0); } }}>Delete bank</button>
          </>}
        </div>
      </div>

      <div className="live" style={{ flex: 1, minHeight: 0 }}>
        <div className="col" style={{ minHeight: 0 }}>
          <div className="panel" style={{ padding: 10 }}>
            <div className="transport">
              <button className="btn big primary" onClick={() => runAction('go')} title={`Hotkey: ${keyLabel(settings.hotkeys.go)}`}>GO ▶</button>
              <button className="btn big" onClick={() => runAction('prev')}>◀ Prev</button>
              <button className="btn big" onClick={() => runAction('next')}>Next ▶</button>
              <button className={`btn big ${st?.paused ? 'warn' : ''}`} onClick={() => runAction('pause')}>{st?.paused ? 'Resume' : 'Pause'}</button>
              <button className="btn big" onClick={() => runAction('fadeOut')}>Fade out</button>
              <button className="btn big" onClick={() => runAction('stopAll')}>Stop</button>
              <button className={`btn big ${st?.safety.blackout ? 'warn' : ''}`} onClick={() => runAction('blackout')}>Blackout</button>
              <button className="btn big danger" onClick={() => engine.estop('Live page E-STOP')}>E-STOP</button>
              <div className="row right" style={{ minWidth: 220 }}>
                <span className="muted small">Speed</span>
                <input type="range" min={0} max={3} step={0.05} value={st?.masterSpeed ?? 1} onChange={(e) => engine.send({ t: 'masterSpeed', speed: +e.target.value })} style={{ width: 120 }} />
                <span className="mono small">{(st?.masterSpeed ?? 1).toFixed(2)}×</span>
              </div>
            </div>
          </div>
          <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
            <div className="cuegrid" style={{ gridTemplateColumns: `repeat(${bank.cols}, minmax(${size * 0.8}px, 1fr))`, gridAutoRows: size }}>
              {bank.slots.map((id, i) => {
                const cue = id ? cueMap.get(id) : undefined;
                const dropProps = editing ? {
                  draggable: !!cue,
                  onDragStart: (e: React.DragEvent) => e.dataTransfer.setData('text/slot', String(i)),
                  onDragOver: (e: React.DragEvent) => { e.preventDefault(); setDragOver(i); },
                  onDragLeave: () => setDragOver(null),
                  onDrop: (e: React.DragEvent) => {
                    e.preventDefault(); setDragOver(null);
                    const from = e.dataTransfer.getData('text/slot');
                    const cueId = e.dataTransfer.getData('text/cue');
                    if (from !== '') { const slots = bank.slots.slice(); const f = +from; [slots[f], slots[i]] = [slots[i], slots[f]]; void saveBank({ ...bank, slots }); }
                    else if (cueId) setSlot(i, cueId);
                  },
                } : {};
                if (!cue) return <div key={i} className={`cuebtn empty ${editing ? 'editing' : ''} ${dragOver === i ? 'dragover' : ''}`} onClick={() => editing && setAssignSlot(i)} {...dropProps}>{editing ? '+ assign' : ''}</div>;
                const a = active.get(cue.id);
                return (
                  <button key={i} className={`cuebtn ${a ? 'active' : ''} ${st?.currentCueId === cue.id ? 'current' : ''} ${dragOver === i ? 'dragover' : ''}`}
                    style={{ borderColor: cue.color, background: `linear-gradient(160deg, ${cue.color}55, #10131b 70%)` }}
                    onPointerDown={(e) => { if (editing || e.button !== 0) return; goCue(cue.id, 'touch'); try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* synthetic event */ } }}
                    onPointerUp={() => { if (!editing && cue.triggerMode === 'flash') releaseCue(cue.id); }}
                    onClick={() => { if (editing) setAssignSlot(i); }}
                    onContextMenu={(e) => { e.preventDefault(); setEditCue(cue); }}
                    title={`${cue.name}${cue.description ? ' – ' + cue.description : ''}\nRight-click to edit`}
                    {...dropProps}>
                    {cue.thumbnail && <div className="thumb" style={{ backgroundImage: `url(${cue.thumbnail})` }} />}
                    {cue.key && <span className="key">{keyLabel(cue.key)}</span>}
                    {cue.triggerMode !== 'go' && <span className="mode">{cue.triggerMode}</span>}
                    {cue.stack && <span className="mode" style={{ left: cue.triggerMode !== 'go' ? 50 : 6 }}>stack</span>}
                    <span className="name">{cue.name}</span>
                    {a && <div className="bar" style={{ width: `${Math.round(a.intensity * 100)}%`, background: cue.color }} />}
                  </button>
                );
              })}
            </div>
          </div>
          {editing && <CueDragList cues={cues} />}
        </div>
        <div className="col" style={{ minHeight: 0, overflow: 'auto' }}>
          <OutputMonitor height={250} />
          <ActiveCues />
          <BeatPanel />
          <DmxFaders />
          <QuickAccess show={show} onSaveCue={saveCue} />
        </div>
      </div>

      {assignSlot !== null && (
        <AssignModal cues={cues} current={bank.slots[assignSlot]} onClose={() => setAssignSlot(null)}
          onPick={(id) => { setSlot(assignSlot, id); setAssignSlot(null); }} />
      )}
      {editCue && <CueEditor cue={editCue} onClose={() => setEditCue(null)} />}
    </div>
  );
}

function CueDragList(props: { cues: Cue[] }) {
  const [q, setQ] = useState('');
  const list = props.cues.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="panel" style={{ padding: 8 }}>
      <div className="row"><b className="small muted">DRAG CUES ONTO SLOTS</b><input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="row" style={{ marginTop: 6, maxHeight: 90, overflow: 'auto' }}>
        {list.map((c) => <span key={c.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/cue', c.id)} className="badge" style={{ cursor: 'grab', borderColor: c.color, color: '#fff', padding: '3px 8px' }}>{c.name}</span>)}
      </div>
    </div>
  );
}

function AssignModal(props: { cues: Cue[]; current: string | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = props.cues.filter((c) => `${c.name} ${c.category}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Assign cue to slot" onClose={props.onClose} size="sm" footer={<><button className="btn danger" onClick={() => props.onPick(null)}>Clear slot</button><button className="btn" onClick={props.onClose}>Cancel</button></>}>
      <input type="search" autoFocus placeholder="Search cues" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
      <div className="list" style={{ maxHeight: 380 }}>
        {list.map((c) => <div key={c.id} className={`list-item ${props.current === c.id ? 'sel' : ''}`} onClick={() => props.onPick(c.id)}><span className="swatch" style={{ background: c.color }} />{c.name}<span className="right muted small">{c.category}</span></div>)}
      </div>
    </Modal>
  );
}

function ActiveCues() {
  const st = useEngineStatus();
  const live = st?.live ?? [];
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="panel" style={{ padding: 10 }}>
      <h3>Playbacks <span className="grow" />{live.length > 0 && <button className="btn sm" onClick={() => engine.send({ t: 'stopAll', fadeMs: 500 })}>Stop all</button>}</h3>
      {!live.length && <div className="dim small">Nothing playing</div>}
      {live.length > 0 && <div className="dim small" style={{ marginBottom: 4 }}>Click a playback for its fader, FX overlay and colour. Each fader can be MIDI-learned.</div>}
      {live.map((l) => {
        const ov = st?.overlays?.[l.cueId];
        const isOpen = open === l.cueId && l.source === 'live';
        return (
          <div key={l.uid}>
            <div className="row nowrap" style={{ padding: '2px 0', cursor: l.source === 'live' ? 'pointer' : undefined }} onClick={() => l.source === 'live' && setOpen(isOpen ? null : l.cueId)}>
              <span className={`badge ${l.source === 'timeline' ? 'info' : l.state === 'out' ? '' : 'ok'}`}>{l.source === 'timeline' ? 'TL' : l.state}</span>
              <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.source === 'live' ? (isOpen ? '▾ ' : '▸ ') : ''}{l.name}</span>
              {overlayActive(ov) && <span className="badge warn" title="Playback overlay active">{ov && ov.colour > 0.004 && <span className="swatch" style={{ background: colourFaderCss(ov.colour), width: 8, height: 8, marginRight: 3 }} />}FX</span>}
              <div className="meter" style={{ width: 60 }}><div style={{ width: `${l.intensity * 100}%` }} /></div>
              <span className="mono small" style={{ width: 44, textAlign: 'right' }}>{l.elapsed.toFixed(1)}s</span>
              {l.source === 'live' && <button className="btn sm icon" onClick={(e) => { e.stopPropagation(); engine.send({ t: 'cueStop', cueId: l.cueId }); }}>■</button>}
            </div>
            {isOpen && <PlaybackOverlayPanel cueId={l.cueId} />}
          </div>
        );
      })}
    </div>
  );
}

type QTab = 'animations' | 'graphics' | 'beams' | 'text' | 'effects' | 'ilda';

function QuickAccess(props: { show: Show; onSaveCue: (c: Cue) => Promise<void> }) {
  const [tab, setTab] = useState<QTab>('graphics');
  const { assets, projectors, toast } = useApp();
  const [text, setText] = useState('HELLO');
  const [color, setColor] = useState('#00ff00');
  const [scroll, setScroll] = useState(false);
  const { fx, set } = useLiveFx();
  const [openFx, setOpenFx] = useState<string | null>(null);
  const beamsAllowed = projectors.some((p) => p.safety.allowBeams);
  const quick = (id: string, name: string, content: Cue['content'], extra: Partial<Cue> = {}) => defaultCue({ id: `quick_${id}`, name, content, category: 'Quick', transition: 'crossfade', ...extra });
  const saveAsCue = async (c: Cue) => { const n = { ...deepClone(c), id: `cue_${Date.now().toString(36)}`, category: 'Live' }; await props.onSaveCue(n); toast(`Saved cue "${n.name}"`, 'ok'); };
  return (
    <div className="panel" style={{ padding: 10 }}>
      <h3>Quick access</h3>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'graphics', label: 'Graphics' }, { id: 'animations', label: 'Anims' }, { id: 'beams', label: 'Beams' }, { id: 'text', label: 'Text' }, { id: 'effects', label: `FX${fx.filter((f) => f.enabled).length ? ` (${fx.filter((f) => f.enabled).length})` : ''}` }, { id: 'ilda', label: 'ILDA' }]} />
      {(tab === 'graphics' || tab === 'beams') && (
        <div className="col">
          {tab === 'beams' && !beamsAllowed && <div className="banner warn small">No projector permits beams – beam cues will be blocked (Laser Setup → Safety).</div>}
          <div className="row">
            {GENERATORS.filter((g) => (tab === 'beams' ? g.beam : !g.beam && g.id !== 'text')).map((g) => (
              <button key={g.id} className="btn sm" onClick={() => fireQuick(quick(g.id, g.name, { kind: 'generator', generator: g.id, params: defaultsForGenerator(g.id) }))}>{g.name}</button>
            ))}
          </div>
        </div>
      )}
      {(tab === 'animations' || tab === 'ilda') && (
        <div className="list" style={{ maxHeight: 220 }}>
          {assets.filter((a) => (tab === 'ilda' ? a.kind === 'ilda' : a.kind !== 'ilda')).map((a) => (
            <div key={a.id} className="list-item" onClick={() => fireQuick(quick(a.id, a.name, { kind: 'animation', assetId: a.id }))}>
              {a.thumbnail ? <img src={a.thumbnail} width={28} height={28} style={{ borderRadius: 3 }} /> : <span className="swatch" />}
              {a.name}<span className="right muted small">{a.frameCount} fr</span>
            </div>
          ))}
          {!assets.length && <div className="dim small">No assets – create some in the Frame Editor or import ILDA files.</div>}
        </div>
      )}
      {tab === 'text' && (
        <div className="col">
          <input type="text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') fireQuick(quick('text', text, { kind: 'generator', generator: 'text', params: { ...defaultsForGenerator('text'), text, color, scroll: scroll ? 0.6 : 0 } })); }} />
          <div className="row">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            <label className="check"><input type="checkbox" checked={scroll} onChange={(e) => setScroll(e.target.checked)} /> scrolling</label>
            <button className="btn sm primary right" onClick={() => fireQuick(quick('text', text, { kind: 'generator', generator: 'text', params: { ...defaultsForGenerator('text'), text, color, scroll: scroll ? 0.6 : 0 } }))}>Show text</button>
            <button className="btn sm" onClick={() => saveAsCue(quick('text', text, { kind: 'generator', generator: 'text', params: { ...defaultsForGenerator('text'), text, color, scroll: scroll ? 0.6 : 0 } }))}>Save as cue</button>
          </div>
        </div>
      )}
      {tab === 'effects' && (
        <div className="col">
          <div className="muted small">Live FX apply on top of everything currently playing. For FX on one playback only, open it in the Playbacks panel.</div>
          <MasterOverlayFaders />
          <div className="row">
            <select value="" onChange={(e) => { if (e.target.value) { const n = newEffect(e.target.value); set([...fx, n]); setOpenFx(n.id); } }}>
              <option value="">+ Add live effect…</option>
              {EFFECTS.map((f) => <option key={f.type} value={f.type}>{f.name}</option>)}
            </select>
            {fx.length > 0 && <button className="btn sm" onClick={() => set([])}>Clear all</button>}
          </div>
          {fx.map((f, i) => (
            <div key={f.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 4 }}>
              <div className="row nowrap">
                <button className={`btn sm ${f.enabled ? 'on' : ''}`} onClick={() => set(fx.map((x, j) => (j === i ? { ...x, enabled: !x.enabled } : x)))}>{f.enabled ? 'ON' : 'off'}</button>
                <b className="grow" style={{ cursor: 'pointer' }} onClick={() => setOpenFx(openFx === f.id ? null : f.id)}>{EFFECT_MAP[f.type]?.name}</b>
                <button className="btn sm icon danger" onClick={() => set(fx.filter((_, j) => j !== i))}>✕</button>
              </div>
              {openFx === f.id && <ParamEditor defs={EFFECT_MAP[f.type].params} values={f.params} onChange={(p) => set(fx.map((x, j) => (j === i ? { ...x, params: p } : x)))} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
