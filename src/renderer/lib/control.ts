// Operator input: keyboard hotkeys, MIDI controllers (incl. MIDI learn), and the shared
// action dispatcher used by buttons, keys, MIDI and touch.

import type { Hotkeys, MidiBinding } from '../../shared/types';
import { engine } from './engine';
import { useApp } from './store';

export type GlobalAction = keyof Hotkeys;

export const ACTION_LABELS: Record<GlobalAction, string> = {
  estop: 'Emergency stop',
  blackout: 'Blackout (toggle)',
  go: 'GO (next cue)',
  next: 'Next cue',
  prev: 'Previous cue',
  pause: 'Pause / resume',
  stopAll: 'Stop all (cut)',
  fadeOut: 'Fade out all',
  tap: 'Tap tempo',
};

export function runAction(a: GlobalAction, source = 'ui') {
  const st = engine.status;
  switch (a) {
    case 'estop': engine.estop(`E-STOP (${source})`); break;
    case 'blackout': engine.send({ t: 'blackout', on: !(st?.safety.blackout ?? false) }); break;
    case 'go':
    case 'next': engine.send({ t: 'seqStep', dir: 1 }); break;
    case 'prev': engine.send({ t: 'seqStep', dir: -1 }); break;
    case 'pause': engine.send({ t: st?.paused ? 'resume' : 'pause' }); break;
    case 'stopAll': engine.send({ t: 'stopAll', fadeMs: 0 }); break;
    case 'fadeOut': engine.send({ t: 'stopAll', fadeMs: useApp.getState().settings.defaultFadeOutMs }); break;
    case 'tap': engine.send({ t: 'beatTap' }); break;
  }
}

export function goCue(id: string, source = 'ui') {
  engine.send({ t: 'cueGo', cueId: id, source });
}
export function releaseCue(id: string) {
  engine.send({ t: 'cueRelease', cueId: id });
}

// ---------------------------------------------------------------- keyboard

export function normaliseKey(e: KeyboardEvent): string {
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

export function keyLabel(k: string | null | undefined): string {
  if (!k) return '';
  if (k === ' ') return 'Space';
  if (k.startsWith('Arrow')) return { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }[k] ?? k;
  return k.length === 1 ? k.toUpperCase() : k;
}

let keyCapture: ((k: string) => void) | null = null;
export function captureNextKey(fn: (k: string) => void) { keyCapture = fn; }

let hotkeysEnabled = true;
export function setHotkeysEnabled(on: boolean) { hotkeysEnabled = on; }

const held = new Set<string>();

function typingInField(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function installHotkeys() {
  window.addEventListener('keydown', (e) => {
    const k = normaliseKey(e);
    if (keyCapture) { e.preventDefault(); const f = keyCapture; keyCapture = null; f(k); return; }
    const { settings, cues } = useApp.getState();
    // E-stop works everywhere, even while typing
    if (k === settings.hotkeys.estop || (k === 'Escape' && settings.hotkeys.estop === 'Escape')) { e.preventDefault(); runAction('estop', 'keyboard'); return; }
    if (!hotkeysEnabled || typingInField(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat) { e.preventDefault(); return; }
    for (const [action, key] of Object.entries(settings.hotkeys) as [GlobalAction, string][]) {
      if (key && key === k) { e.preventDefault(); runAction(action, 'keyboard'); return; }
    }
    const cue = cues.find((c) => c.key && c.key === k);
    if (cue) { e.preventDefault(); held.add(k); goCue(cue.id, 'keyboard'); }
  });
  window.addEventListener('keyup', (e) => {
    const k = normaliseKey(e);
    if (!held.has(k)) return;
    held.delete(k);
    const cue = useApp.getState().cues.find((c) => c.key === k);
    if (cue) releaseCue(cue.id);
  });
}

// ---------------------------------------------------------------- MIDI
// MIDI is read natively by the engine process (cue triggers, global actions and MTC keep
// working if the UI crashes). The UI only shows state and performs MIDI learn.

export interface MidiState {
  supported: boolean;
  inputs: { id: string; name: string }[];
  open: string[];
  lastMessage: string;
  error: string | null;
}

export function getMidiState(): MidiState {
  const m = engine.status?.midi;
  return {
    supported: !!m?.available,
    inputs: (m?.inputs ?? []).map((n) => ({ id: n, name: n })),
    open: m?.open ?? [],
    lastMessage: m?.lastMessage ?? '',
    error: !engine.status ? 'engine offline' : m && !m.available ? m.error : null,
  };
}

export function onMidi(fn: () => void) { return engine.subscribeStatus(fn); }

let learn: ((b: MidiBinding) => void) | null = null;
export function midiLearn(fn: ((b: MidiBinding) => void) | null) { learn = fn; }

engine.onEvent((ev) => {
  if (ev.name !== 'midi' || !learn) return;
  const d = ev.data as { type: 'note' | 'cc'; channel: number; number: number; on: boolean };
  if (!d.on) return;
  const f = learn; learn = null;
  f({ type: d.type, channel: d.channel, number: d.number });
});

export function bindingLabel(b: MidiBinding | null | undefined) {
  if (!b) return '';
  return `${b.type === 'note' ? 'Note' : 'CC'} ${b.number}${b.channel >= 0 ? ` ch${b.channel + 1}` : ''}`;
}
