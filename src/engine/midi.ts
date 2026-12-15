// Native MIDI input in the engine process (RtMidi via @julusian/midi, N-API prebuilt).
// Cue triggers, global actions and MIDI Timecode keep working even if the UI crashes.

import type { MidiBinding } from '../shared/types';
import { MtcDecoder, parseMidi, describeMidi, type MidiEvent, type MtcResult } from '../shared/midi';
import type { Tc } from '../shared/timecode';
import { log } from './log';

/* eslint-disable @typescript-eslint/no-explicit-any */
let midiLib: any = null;
let loadError: string | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  midiLib = require('@julusian/midi');
} catch (e) {
  loadError = `MIDI library could not be loaded: ${(e as Error).message}`;
}

export interface MidiStatus {
  available: boolean;
  error: string | null;
  inputs: string[];
  open: string[];
  lastMessage: string;
  mtc: { tc: Tc; fps: number; ageMs: number; port: string } | null;
}

export class MidiManager {
  private ports = new Map<string, any>(); // name → Input
  private decoders = new Map<string, MtcDecoder>();
  private wanted = '';
  private inputs: string[] = [];
  lastMessage = '';
  private mtc: { tc: Tc; fps: number; at: number; port: string } | null = null;
  onEvent: ((e: MidiEvent, port: string) => void) | null = null;
  onMtc: ((r: MtcResult, port: string) => void) | null = null;
  /** MIDI real-time messages: 0xF8 clock, 0xFA start, 0xFB continue, 0xFC stop */
  onRealtime: ((status: number, port: string) => void) | null = null;
  private timer: NodeJS.Timeout | null = null;

  start() {
    if (!midiLib) { if (loadError) log('warn', 'midi', loadError); return; }
    this.refresh();
    this.timer = setInterval(() => this.refresh(), 2000);
  }

  /** '' = listen on all inputs, otherwise the port name */
  setInput(name: string) {
    if (name === this.wanted) return;
    this.wanted = name;
    this.refresh(true);
  }

  private listPorts(): string[] {
    const probe = new midiLib.Input();
    try {
      const n = probe.getPortCount();
      const names: string[] = [];
      for (let i = 0; i < n; i++) names.push(probe.getPortName(i));
      return names;
    } finally {
      try { probe.closePort(); } catch { /* ignore */ }
    }
  }

  private refresh(force = false) {
    let names: string[];
    try { names = this.listPorts(); } catch (e) { log('warn', 'midi', `Port enumeration failed: ${(e as Error).message}`); return; }
    const changed = force || names.join('\n') !== this.inputs.join('\n');
    this.inputs = names;
    if (!changed) return;
    // the selected port may be unplugged (or a stale setting): fall back to listening on all inputs
    const selectedPresent = !this.wanted || names.includes(this.wanted);
    const want = new Set(names.filter((n) => !selectedPresent || !this.wanted || n === this.wanted));
    for (const [name, inp] of this.ports) {
      if (!want.has(name) || force) {
        try { inp.closePort(); } catch { /* ignore */ }
        this.ports.delete(name);
      }
    }
    names.forEach((name, idx) => {
      if (!want.has(name) || this.ports.has(name)) return;
      try {
        const inp = new midiLib.Input();
        inp.ignoreTypes(false, false, true); // receive SysEx and timing (MTC), ignore active sensing
        inp.on('message', (_dt: number, msg: number[]) => this.handle(name, msg));
        inp.openPort(idx);
        this.ports.set(name, inp);
        this.decoders.set(name, new MtcDecoder());
        log('info', 'midi', `MIDI input opened: ${name}`);
      } catch (e) {
        log('warn', 'midi', `Could not open MIDI input "${name}": ${(e as Error).message}`);
      }
    });
  }

  private handle(port: string, msg: number[]) {
    if (msg.length === 1 && (msg[0] === 0xf8 || msg[0] === 0xfa || msg[0] === 0xfb || msg[0] === 0xfc)) { this.onRealtime?.(msg[0], port); return; }
    const dec = this.decoders.get(port);
    const r = dec?.feed(msg);
    if (r && typeof r === 'object') {
      this.mtc = { tc: r.tc, fps: r.fps, at: Date.now(), port };
      this.onMtc?.(r, port);
      return;
    }
    if (r === true) return;
    const e = parseMidi(msg);
    if (!e) return;
    this.lastMessage = `${describeMidi(e)} (${port})`;
    this.onEvent?.(e, port);
  }

  status(): MidiStatus {
    return {
      available: !!midiLib,
      error: loadError,
      inputs: this.inputs,
      open: [...this.ports.keys()],
      lastMessage: this.lastMessage,
      mtc: this.mtc ? { tc: this.mtc.tc, fps: this.mtc.fps, ageMs: Date.now() - this.mtc.at, port: this.mtc.port } : null,
    };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    for (const inp of this.ports.values()) { try { inp.closePort(); } catch { /* ignore */ } }
    this.ports.clear();
  }
}

export type { MidiBinding };
