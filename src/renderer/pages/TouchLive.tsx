// Touch screen mode: a single full-screen live surface sized for fingers.
// Everything is pointer-event based (no hover, no right-click, no tiny controls).

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cue } from '../../shared/types';
import { useApp, useActiveShow } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { goCue, keyLabel, releaseCue, runAction } from '../lib/control';
import { liveColour, setLiveColour, useLiveFx } from '../lib/liveFx';
import { call } from '../lib/api';
import { OutputMonitor } from '../components/LaserView';
import { CueEditor } from '../components/CueEditor';

const PALETTE = ['#ff0000', '#ff6000', '#ffd000', '#00ff00', '#00ffc0', '#00a0ff', '#2040ff', '#a000ff', '#ff00c0', '#ffffff'];

function VFader(props: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; format: (v: number) => string; color?: string; onDoubleTap?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const lastTap = useRef(0);
  const frac = (props.value - props.min) / (props.max - props.min);
  const setFromY = (clientY: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, 1 - (clientY - r.top) / r.height));
    props.onChange(props.min + f * (props.max - props.min));
  };
  return (
    <div className="vfader">
      <div className="vfader-val">{props.format(props.value)}</div>
      <div ref={ref} className="vfader-track"
        onPointerDown={(e) => {
          const now = Date.now();
          if (now - lastTap.current < 300) { props.onDoubleTap?.(); lastTap.current = 0; return; }
          lastTap.current = now;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setFromY(e.clientY);
        }}
        onPointerMove={(e) => { if (e.buttons) setFromY(e.clientY); }}>
        <div className="vfader-fill" style={{ height: `${frac * 100}%`, background: props.color ?? 'var(--accent)' }} />
        <div className="vfader-thumb" style={{ bottom: `calc(${frac * 100}% - 14px)` }} />
      </div>
      <div className="vfader-label">{props.label}</div>
    </div>
  );
}

export function TouchLive() {
  const show = useActiveShow();
  const { cues, settings, saveSettings, shows, setActiveShow } = useApp();
  const st = useEngineStatus();
  const [bankIdx, setBankIdx] = useState(0);
  const [editCue, setEditCue] = useState<Cue | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useLiveFx((s) => s.fx);
  const colour = liveColour();
  const cueMap = useMemo(() => new Map(cues.map((c) => [c.id, c])), [cues]);
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; long: boolean }>({ timer: null, long: false });
  const bank = show?.banks[Math.min(bankIdx, (show?.banks.length ?? 1) - 1)];

  useEffect(() => {
    if (!show || !bank) return;
    engine.send({ t: 'setSequence', ids: show.cueSequence.length ? show.cueSequence : (bank.slots.filter(Boolean) as string[]) });
  }, [show?.id, bank?.id]);

  if (!show || !bank) return <div className="page">No show loaded.</div>;
  const active = new Map((st?.live ?? []).filter((l) => l.source === 'live').map((l) => [l.cueId, l]));
  const locked = settings.touchLocked;

  const down = (e: React.PointerEvent, cue: Cue) => {
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    goCue(cue.id, 'touch');
    press.current.long = false;
    if (!locked && cue.triggerMode !== 'flash') {
      press.current.timer = setTimeout(() => { press.current.long = true; setEditCue(cue); }, 700);
    }
  };
  const up = (cue: Cue) => {
    if (press.current.timer) clearTimeout(press.current.timer);
    press.current.timer = null;
    if (cue.triggerMode === 'flash') releaseCue(cue.id);
  };

  return (
    <div className="touch-live">
      <div className="touch-top">
        <select className="touch-select" value={show.id} onChange={(e) => setActiveShow(e.target.value)}>
          {shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <div className="touch-banks">
          {show.banks.map((b, i) => <button key={b.id} className={`tbtn ${i === bankIdx ? 'on' : ''}`} onClick={() => setBankIdx(i)}>{b.name}</button>)}
        </div>
        <button className={`tbtn ${locked ? '' : 'warn'}`} onClick={() => saveSettings({ touchLocked: !locked })}>{locked ? '🔒 Locked' : '🔓 Editing'}</button>
        <button className="tbtn" onClick={async () => setFullscreen(await call<boolean>('window:fullscreen', !fullscreen))}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
        <button className="tbtn" onClick={() => saveSettings({ touchMode: false })}>Desktop mode</button>
      </div>

      <div className="touch-body">
        <div className="touch-faders">
          <VFader label="Master" value={st?.master ?? 1} min={0} max={settings.masterIntensityLimit} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => engine.send({ t: 'master', intensity: v })} />
          <VFader label="Speed" color="#8a5cff" value={st?.masterSpeed ?? 1} min={0} max={3} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => engine.send({ t: 'masterSpeed', speed: v })} onDoubleTap={() => engine.send({ t: 'masterSpeed', speed: 1 })} />
        </div>

        <div className="touch-grid" style={{ gridTemplateColumns: `repeat(${bank.cols}, 1fr)`, gridTemplateRows: `repeat(${bank.rows}, 1fr)` }}>
          {bank.slots.map((id, i) => {
            const cue = id ? cueMap.get(id) : undefined;
            if (!cue) return <div key={i} className="cuebtn empty" />;
            const a = active.get(cue.id);
            return (
              <button key={i} className={`cuebtn touch ${a ? 'active' : ''} ${st?.currentCueId === cue.id ? 'current' : ''}`}
                style={{ borderColor: cue.color, background: `linear-gradient(160deg, ${cue.color}66, #10131b 75%)` }}
                onPointerDown={(e) => down(e, cue)} onPointerUp={() => up(cue)} onPointerCancel={() => up(cue)} onContextMenu={(e) => e.preventDefault()}>
                {cue.thumbnail && <div className="thumb" style={{ backgroundImage: `url(${cue.thumbnail})` }} />}
                {cue.key && <span className="key">{keyLabel(cue.key)}</span>}
                {cue.triggerMode !== 'go' && <span className="mode">{cue.triggerMode}</span>}
                <span className="name">{cue.name}</span>
                {a && <div className="bar" style={{ width: `${Math.round(a.intensity * 100)}%`, background: cue.color }} />}
              </button>
            );
          })}
        </div>

        <div className="touch-side">
          <OutputMonitor height={200} compact />
          <div className="touch-palette">
            {PALETTE.map((c) => <button key={c} className={`swatch-btn ${colour === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setLiveColour(colour === c ? null : c)} />)}
            <button className={`tbtn ${!colour ? 'on' : ''}`} style={{ gridColumn: 'span 5' }} onClick={() => setLiveColour(null)}>Cue colours</button>
          </div>
          <div className="touch-active">
            {(st?.live ?? []).filter((l) => l.source === 'live').map((l) => (
              <button key={l.uid} className="tbtn stop-row" onClick={() => engine.send({ t: 'cueStop', cueId: l.cueId })}>
                <span className="grow" style={{ textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.name}</span>
                <span className="meter" style={{ width: 50 }}><div style={{ width: `${l.intensity * 100}%` }} /></span>
                <span>■</span>
              </button>
            ))}
            {!st?.live.some((l) => l.source === 'live') && <div className="dim center" style={{ padding: 10 }}>Nothing playing</div>}
          </div>
        </div>
      </div>

      <div className="touch-transport">
        <button className="tbtn xl primary" onClick={() => runAction('go')}>GO ▶</button>
        <button className="tbtn xl" onClick={() => runAction('prev')}>◀ PREV</button>
        <button className="tbtn xl" onClick={() => runAction('next')}>NEXT ▶</button>
        <button className={`tbtn xl ${st?.paused ? 'warn' : ''}`} onClick={() => runAction('pause')}>{st?.paused ? 'RESUME' : 'PAUSE'}</button>
        <button className="tbtn xl" onPointerDown={() => engine.send({ t: 'beatTap' })} title="Tap tempo">TAP {st ? Math.round(st.beat.bpm) : ''}</button>
        <button className="tbtn xl" onClick={() => runAction('fadeOut')}>FADE OUT</button>
        <button className="tbtn xl" onClick={() => runAction('stopAll')}>STOP</button>
        <button className={`tbtn xl ${st?.safety.blackout ? 'warn' : ''}`} onClick={() => runAction('blackout')}>BLACKOUT</button>
        <button className="tbtn xl estop" onClick={() => engine.estop('Touch E-STOP')}>E-STOP</button>
      </div>
      {editCue && <CueEditor cue={editCue} onClose={() => setEditCue(null)} />}
    </div>
  );
}
