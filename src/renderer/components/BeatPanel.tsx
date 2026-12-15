import { useEffect, useRef, useState } from 'react';
import type { BeatSettings } from '../../shared/types';
import { useApp } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { listAudioDevices } from '../lib/timecodeIn';
import { NumberInput, Select } from './ui';

/** current beat position, interpolated between engine status updates */
export function liveBeat(): number {
  const s = engine.status;
  if (!s) return 0;
  return s.beat.beat + ((Date.now() - s.ts) / 1000) * (s.beat.bpm / 60);
}

function BeatLights() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      if (el) {
        const b = liveBeat(), n = ((Math.floor(b) % 4) + 4) % 4, ph = b - Math.floor(b);
        el.querySelectorAll('span').forEach((d, i) => {
          const on = i === n;
          (d as HTMLElement).style.opacity = on ? String(1 - ph * 0.7) : '0.18';
          (d as HTMLElement).style.background = i === 0 ? 'var(--warn)' : 'var(--accent2)';
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div ref={ref} className="row" style={{ gap: 6 }}>{[0, 1, 2, 3].map((i) => <span key={i} style={{ width: 16, height: 16, borderRadius: '50%', display: 'inline-block' }} />)}</div>;
}

export function BeatPanel(props: { compact?: boolean }) {
  const { settings, saveSettings } = useApp();
  const st = useEngineStatus();
  const b = settings.beat;
  const sb = st?.beat;
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const set = (p: Partial<BeatSettings>) => saveSettings({ beat: { ...b, ...p } });
  useEffect(() => { if (b.analyse === 'input') void listAudioDevices('audioinput').then(setInputs); }, [b.analyse]);
  const tap = () => engine.send({ t: 'beatTap' });
  return (
    <div className="panel" style={{ padding: 10 }}>
      <h3>Beat sync <span className="grow" /><span className="badge info">{sb?.source ?? b.source}</span></h3>
      <div className="row nowrap" style={{ alignItems: 'center' }}>
        <div className="tc-mid" style={{ fontSize: 30, minWidth: 92 }}>{(sb?.bpm ?? b.bpm).toFixed(1)}</div>
        <div className="col" style={{ gap: 4 }}>
          <span className="muted small">BPM</span>
          <BeatLights />
        </div>
        <button className="btn big primary right" style={{ minWidth: 86 }} onPointerDown={tap} title="Tap on the beat (Enter key)">TAP</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <Select value={b.source} onChange={(source) => { set({ source }); }} options={[{ value: 'tap', label: 'Tap tempo' }, { value: 'manual', label: 'Manual BPM' }, { value: 'midi', label: 'MIDI clock' }, { value: 'audio', label: 'Detect from audio' }]} />
        {b.source === 'manual' && <NumberInput value={b.bpm} min={20} max={300} step={0.5} width={64} onChange={(bpm) => { set({ bpm }); engine.send({ t: 'beatSet', bpm }); }} />}
        <div className="btn-group">
          <button className="btn sm" title="Nudge later" onClick={() => engine.send({ t: 'beatNudge', beats: -0.05 })}>◀</button>
          <button className="btn sm" title="Make now beat 1" onClick={() => engine.send({ t: 'beatResync' })}>Sync 1</button>
          <button className="btn sm" title="Nudge earlier" onClick={() => engine.send({ t: 'beatNudge', beats: 0.05 })}>▶</button>
        </div>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <span className="muted small">Auto GO every</span>
        <Select value={String(b.autoGoBeats)} onChange={(v) => { set({ autoGoBeats: +v }); engine.send({ t: 'beatAutoGo', every: +v }); }} options={[{ value: '0', label: 'off' }, ...[1, 2, 4, 8, 16, 32].map((n) => ({ value: String(n), label: `${n} beat${n > 1 ? 's' : ''}` }))]} />
        {b.autoGoBeats > 0 && <span className="badge warn">auto</span>}
      </div>
      {!props.compact && (
        <>
          <div className="row" style={{ marginTop: 6 }}>
            <span className="muted small">Audio analysis</span>
            <Select value={b.analyse} onChange={(analyse) => set({ analyse })} options={[{ value: 'off', label: 'Off' }, { value: 'show', label: 'Show audio' }, { value: 'input', label: 'Audio input…' }]} />
            {b.analyse !== 'off' && <><span className="muted small">Sensitivity</span><input type="range" min={0.5} max={2} step={0.05} value={b.sensitivity} onChange={(e) => set({ sensitivity: +e.target.value })} style={{ width: 80 }} /></>}
          </div>
          {b.analyse === 'input' && (
            <div className="row" style={{ marginTop: 4 }}>
              <select value={b.inputDevice} onChange={(e) => set({ inputDevice: e.target.value })} style={{ maxWidth: 190 }}>
                <option value="">System default input</option>
                {inputs.map((i, n) => <option key={i.deviceId} value={i.deviceId}>{i.label || `Audio input ${n + 1}`}</option>)}
              </select>
              <Select value={String(b.inputChannel)} onChange={(v) => set({ inputChannel: +v })} options={[{ value: '0', label: 'Mix (all)' }, ...Array.from({ length: 7 }, (_, i) => ({ value: String(i + 1), label: `Input ${i + 2}` }))]} />
            </div>
          )}
          {b.analyse !== 'off' && (
            <div className="col" style={{ gap: 3, marginTop: 6 }}>
              <div className="row nowrap"><span className="muted small" style={{ width: 40 }}>Level</span><div className="meter grow"><div style={{ width: `${(sb?.level ?? 0) * 100}%` }} /></div></div>
              <div className="row nowrap"><span className="muted small" style={{ width: 40 }}>Bass</span><div className="meter grow"><div style={{ width: `${(sb?.bass ?? 0) * 100}%`, background: 'var(--warn)' }} /></div>
                <span className={`dot ${sb && sb.lastOnsetAgoMs >= 0 && sb.lastOnsetAgoMs < 120 ? 'ok' : ''}`} title="Detected beat" /></div>
            </div>
          )}
          <p className="muted small" style={{ margin: '6px 0 0' }}>Beat effects (Effects → Music: beat pulse, zoom kick, strobe, colour step, rotate step, audio level) follow this clock. {b.source === 'audio' && b.analyse === 'off' ? 'Turn on audio analysis to detect beats.' : ''}</p>
        </>
      )}
    </div>
  );
}
