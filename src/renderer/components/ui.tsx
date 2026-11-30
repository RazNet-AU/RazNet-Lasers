import { Component, useEffect, useState, type ReactNode } from 'react';
import { logUi } from '../lib/api';
import { create } from 'zustand';
import type { ParamDef, Params, ParamValue } from '../../shared/types';
import { useApp } from '../lib/store';
import { setHotkeysEnabled } from '../lib/control';

export function Modal(props: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' }) {
  useEffect(() => {
    setHotkeysEnabled(false);
    return () => setHotkeysEnabled(true);
  }, []);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className={`modal ${props.size === 'sm' ? 'sm' : ''}`}>
        <div className="modal-head"><h2>{props.title}</h2><button className="btn sm right" onClick={props.onClose}>✕</button></div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- promise dialogs

interface DialogReq { kind: 'confirm' | 'prompt'; title: string; body?: ReactNode; okLabel?: string; danger?: boolean; value?: string; resolve: (v: unknown) => void }
const useDialogs = create<{ req: DialogReq | null }>(() => ({ req: null }));

export function confirmDialog(title: string, body?: ReactNode, opts: { okLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => useDialogs.setState({ req: { kind: 'confirm', title, body, ...opts, resolve: resolve as (v: unknown) => void } }));
}
export function promptDialog(title: string, value = '', body?: ReactNode): Promise<string | null> {
  return new Promise((resolve) => useDialogs.setState({ req: { kind: 'prompt', title, value, body, resolve: resolve as (v: unknown) => void } }));
}

export function DialogHost() {
  const req = useDialogs((s) => s.req);
  const [val, setVal] = useState('');
  useEffect(() => { setVal(req?.value ?? ''); }, [req]);
  if (!req) return null;
  const done = (v: unknown) => { useDialogs.setState({ req: null }); req.resolve(v); };
  const cancel = () => done(req.kind === 'confirm' ? false : null);
  const ok = () => done(req.kind === 'confirm' ? true : val);
  return (
    <Modal title={req.title} onClose={cancel} size="sm" footer={<>
      <button className="btn" onClick={cancel}>Cancel</button>
      <button className={`btn ${req.danger ? 'danger' : 'primary'}`} onClick={ok}>{req.okLabel ?? 'OK'}</button>
    </>}>
      {req.body && <div style={{ marginBottom: 10 }}>{req.body}</div>}
      {req.kind === 'prompt' && <input type="text" autoFocus style={{ width: '100%' }} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} />}
    </Modal>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>;
}

// ---------------------------------------------------------------- inputs

export function NumberInput(props: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; width?: number; disabled?: boolean }) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => { setText(String(+props.value.toFixed(4))); }, [props.value]);
  const commit = (s: string) => {
    let v = parseFloat(s);
    if (Number.isNaN(v)) { setText(String(props.value)); return; }
    if (props.min !== undefined) v = Math.max(props.min, v);
    if (props.max !== undefined) v = Math.min(props.max, v);
    props.onChange(v);
  };
  return <input type="number" disabled={props.disabled} style={props.width ? { width: props.width } : undefined} value={text} step={props.step ?? 'any'} min={props.min} max={props.max}
    onChange={(e) => { setText(e.target.value); if (e.target.value !== '' && !Number.isNaN(+e.target.value)) commit(e.target.value); }}
    onBlur={(e) => commit(e.target.value)} />;
}

export function Slider(props: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; disabled?: boolean }) {
  return (
    <div className="param">
      <span className="lbl" title={props.label}>{props.label}</span>
      <input type="range" disabled={props.disabled} min={props.min} max={props.max} step={props.step ?? 0.01} value={props.value} onChange={(e) => props.onChange(+e.target.value)} onDoubleClick={() => undefined} />
      <NumberInput value={props.value} onChange={props.onChange} min={props.min} max={props.max} step={props.step} disabled={props.disabled} />
    </div>
  );
}

export function Check(props: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" disabled={props.disabled} checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />{props.label}</label>;
}

export function Field(props: { label: string; children: ReactNode; style?: React.CSSProperties }) {
  return <label className="field" style={props.style}><span>{props.label}</span>{props.children}</label>;
}

export function Select<T extends string>(props: { value: T; onChange: (v: T) => void; options: (T | { value: T; label: string })[]; disabled?: boolean; style?: React.CSSProperties }) {
  return (
    <select value={props.value} disabled={props.disabled} style={props.style} onChange={(e) => props.onChange(e.target.value as T)}>
      {props.options.map((o) => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function ParamEditor(props: { defs: ParamDef[]; values: Params; onChange: (p: Params) => void }) {
  const set = (k: string, v: ParamValue) => props.onChange({ ...props.values, [k]: v });
  return (
    <div>
      {props.defs.map((d) => {
        const v = props.values[d.key] ?? d.default;
        if (d.type === 'number') return <Slider key={d.key} label={d.label + (d.unit ? ` (${d.unit})` : '')} value={Number(v)} min={d.min ?? 0} max={d.max ?? 1} step={d.step} onChange={(x) => set(d.key, x)} />;
        if (d.type === 'bool') return <div key={d.key} className="param"><span className="lbl">{d.label}</span><Check label="" checked={!!v} onChange={(x) => set(d.key, x)} /><span /></div>;
        if (d.type === 'color') return <div key={d.key} className="param"><span className="lbl">{d.label}</span><div className="row"><input type="color" value={String(v)} onChange={(e) => set(d.key, e.target.value)} /><ColorChips onPick={(c) => set(d.key, c)} /></div><span /></div>;
        if (d.type === 'select') return <div key={d.key} className="param"><span className="lbl">{d.label}</span><Select value={String(v)} options={d.options ?? []} onChange={(x) => set(d.key, x)} /><span /></div>;
        return <div key={d.key} className="param"><span className="lbl">{d.label}</span><input type="text" value={String(v)} onChange={(e) => set(d.key, e.target.value)} /><span /></div>;
      })}
    </div>
  );
}

export const LASER_COLORS = ['#ff0000', '#ff8000', '#ffff00', '#00ff00', '#00ffff', '#0040ff', '#ff00ff', '#ffffff'];
export function ColorChips(props: { onPick: (c: string) => void }) {
  return <div className="row" style={{ gap: 3 }}>{LASER_COLORS.map((c) => <span key={c} className="swatch" style={{ background: c, cursor: 'pointer', width: 14, height: 14 }} onClick={() => props.onPick(c)} />)}</div>;
}

export function Tabs<T extends string>(props: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return <div className="tabs">{props.tabs.map((t) => <button key={t.id} className={t.id === props.value ? 'active' : ''} onClick={() => props.onChange(t.id)}>{t.label}</button>)}</div>;
}

export function Empty(props: { children: ReactNode }) {
  return <div className="empty-state">{props.children}</div>;
}

/** Keeps a crashing page from taking down the whole UI (safety bar and E-STOP stay usable). */
export class ErrorBoundary extends Component<{ children: ReactNode; name: string }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override componentDidCatch(error: Error) { logUi('error', `Page "${this.props.name}" crashed: ${error.stack ?? error.message}`); }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="banner danger">This page hit an error: {this.state.error.message}. Laser output is unaffected (it runs in the separate engine process).</div>
        <button className="btn" onClick={() => this.setState({ error: null })}>Reload page</button>
      </div>
    );
  }
}
