// Media host – runs in a hidden renderer process, independent of the main UI.
// Owns: show audio playback (master or slave to the show clock), SMPTE LTC input
// decoding and SMPTE LTC output generation. Talks to the engine over its own
// MessagePort and to the UI through the main process (media-cmd / media-state).

import type { EngineStatus, EngineToUi, UiToEngine } from '../../shared/protocol';
import type { ShowAudio, TimecodeConfig, TimecodeFps } from '../../shared/types';
import { LtcDecoder, LtcGenerator } from '../../shared/ltc';
import { tcToSeconds, type Tc } from '../../shared/timecode';
import { computePeaks } from './peaks';
import { OnsetDetector } from '../../shared/onset';

export interface MediaConfig {
  show: { id: string; audio: ShowAudio | null; timecode: TimecodeConfig } | null;
  audioOutputDevice: string;
  ltcInputDevice: string;
  ltcInputChannel: number;
  ltcOutEnabled: boolean;
  ltcOutDevice: string;
  ltcOutLevel: number;
  beat: { analyse: 'off' | 'show' | 'input'; inputDevice: string; inputChannel: number; sensitivity: number };
}

export type MediaCommand =
  | { t: 'config'; config: MediaConfig }
  | { t: 'transport'; cmd: 'play' | 'pause' | 'stop' | 'seek'; time?: number }
  | { t: 'volume'; volume: number }
  | { t: 'ltcIn'; on: boolean }
  | { t: 'hello' };

export interface MediaState {
  t: 'state';
  ts: number;
  audio: { file: string | null; loading: boolean; error: string | null; duration: number; sampleRate: number; channels: number; position: number; playing: boolean; volume: number };
  ltcIn: { running: boolean; tc: Tc | null; fps: TimecodeFps | null; level: number; ageMs: number; error: string | null; channels: number; channel: number; levels: number[]; device: string };
  ltcOut: { running: boolean; error: string | null; time: number };
  beat: { running: boolean; source: string; error: string | null; level: number; bass: number; onsets: number };
  engineConnected: boolean;
}

export interface MediaWaveform { t: 'waveform'; file: string | null; peaks: Float32Array | null; duration: number }

interface Bridge {
  invoke(channel: string, ...args: unknown[]): Promise<{ ok: boolean; value?: unknown; error?: string }>;
  log(level: string, source: string, msg: string): void;
  onMediaCmd(fn: (c: MediaCommand) => void): () => void;
  publishMedia(s: MediaState | MediaWaveform): void;
}
const bridge = (window as unknown as { raznet: Bridge }).raznet;
const logM = (level: 'info' | 'warn' | 'error', msg: string) => { try { bridge.log(level, 'media', msg); } catch { /* ignore */ } };

// ---------------------------------------------------------------- engine link

let port: MessagePort | null = null;
let status: EngineStatus | null = null;
let statusAt = 0;
function sendEngine(m: UiToEngine) { try { port?.postMessage(m); } catch { /* ignore */ } }
window.addEventListener('message', (e) => {
  if (e.data !== 'raznet-engine-port' || !e.ports[0]) return;
  try { port?.close(); } catch { /* ignore */ }
  port = e.ports[0];
  port.onmessage = (ev) => { const m = ev.data as EngineToUi; if (m.t === 'status') { status = m; statusAt = performance.now(); } };
  port.start();
});
void bridge.invoke('engine:connect');

function clockNow(): { time: number; running: boolean; timelineEnabled: boolean } | null {
  if (!status || performance.now() - statusAt > 1500) return null;
  const c = status.clock;
  return { time: c.time + (c.running ? (Date.now() - status.ts) / 1000 : 0), running: c.running, timelineEnabled: c.timelineEnabled };
}

// ---------------------------------------------------------------- audio player

let config: MediaConfig = { show: null, audioOutputDevice: '', ltcInputDevice: '', ltcInputChannel: 0, ltcOutEnabled: false, ltcOutDevice: '', ltcOutLevel: 0.5, beat: { analyse: 'off', inputDevice: '', inputChannel: 0, sensitivity: 1 } };
const ctx = new AudioContext({ latencyHint: 'interactive' });
const gain = ctx.createGain();
gain.connect(ctx.destination);
let buffer: AudioBuffer | null = null;
let file: string | null = null;
let loadingFile: string | null = null;
let error: string | null = null;
let src: AudioBufferSourceNode | null = null;
let startedAt = 0;
let offset = 0;
let playing = false;
let sinkId = '';

const audioOffset = () => config.show?.audio?.offsetSec ?? 0;
const isAudioMaster = () => config.show?.timecode.source === 'audio';
const position = () => (playing ? offset + (ctx.currentTime - startedAt) : offset);

function stopSource() {
  if (src) { try { src.onended = null; src.stop(); } catch { /* ignore */ } src.disconnect(); src = null; }
  playing = false;
}

function play(from?: number) {
  if (!buffer) return;
  if (ctx.state === 'suspended') void ctx.resume();
  const pos = Math.max(0, from ?? position());
  stopSource();
  if (pos >= buffer.duration) { offset = pos; return; }
  const s = ctx.createBufferSource();
  s.buffer = buffer;
  s.connect(gain);
  s.start(0, pos);
  s.onended = () => { if (src === s) { offset = position(); playing = false; src = null; } };
  src = s; startedAt = ctx.currentTime; offset = pos; playing = true;
}
function pause() { if (!playing) return; offset = position(); stopSource(); }
function seek(t: number) { if (playing) play(t); else offset = Math.max(0, t); }

async function load(f: string | null) {
  if (f === file || f === loadingFile) return;
  stopSource();
  buffer = null; file = null; error = null; offset = 0;
  bridge.publishMedia({ t: 'waveform', file: null, peaks: null, duration: 0 });
  if (!f) return;
  loadingFile = f;
  try {
    const r = await bridge.invoke('audio:read', f);
    if (!r.ok) throw new Error(r.error);
    const bytes = r.value as Uint8Array;
    const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    if (loadingFile !== f) return;
    buffer = buf; file = f;
    const wf = computePeaks(buf, 4000);
    bridge.publishMedia({ t: 'waveform', file: f, peaks: wf.peaks, duration: wf.duration });
    logM('info', `Audio loaded: ${f} (${buf.duration.toFixed(1)} s)`);
  } catch (e) {
    error = `Could not load audio "${f}": ${(e as Error).message}`;
    logM('error', error);
  } finally {
    if (loadingFile === f) loadingFile = null;
  }
}

async function setSink(id: string) {
  if (id === sinkId) return;
  sinkId = id;
  const c = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  try { await c.setSinkId?.(id || ''); } catch (e) { logM('warn', `Audio output device: ${(e as Error).message}`); }
}

function transport(cmd: 'play' | 'pause' | 'stop' | 'seek', time?: number) {
  if (isAudioMaster()) {
    if (cmd === 'play') { const T = clockNow()?.time ?? 0; play(Math.max(0, T - audioOffset())); sendEngine({ t: 'timelineEnable', on: true }); }
    if (cmd === 'pause') pause();
    if (cmd === 'stop') { pause(); seek(0); sendEngine({ t: 'clock', cmd: 'stop' }); }
    if (cmd === 'seek') { const T = Math.max(0, time ?? 0); seek(Math.max(0, T - audioOffset())); sendEngine({ t: 'clock', cmd: 'seek', time: T }); }
  } else {
    sendEngine({ t: 'clock', cmd, time });
  }
}

// master / slave loop (20 Hz)
setInterval(() => {
  if (!config.show) return;
  if (isAudioMaster()) {
    if (!buffer) return;
    const pos = position();
    sendEngine({ t: 'clockSync', source: 'audio', time: pos + audioOffset(), playing: playing && pos < buffer.duration });
    return;
  }
  const c = clockNow();
  if (!c || !buffer) { if (!c && playing) pause(); return; }
  const want = c.time - audioOffset();
  const shouldPlay = c.running && c.timelineEnabled && want >= 0 && want < buffer.duration;
  if (shouldPlay) {
    if (!playing || Math.abs(position() - want) > 0.08) play(want);
  } else if (playing) pause();
  else if (Math.abs(position() - Math.max(0, want)) > 0.05) seek(Math.max(0, Math.min(want, buffer.duration)));
}, 50);

// ---------------------------------------------------------------- LTC input

const ltcIn = { running: false, tc: null as Tc | null, fps: null as TimecodeFps | null, level: 0, at: 0, error: null as string | null, channels: 0, levels: [] as number[], device: '' };
let ltcTapNode: AudioWorkletNode | null = null;
let ltcInCtx: AudioContext | null = null;
let ltcInStream: MediaStream | null = null;

async function startLtcIn() {
  stopLtcIn();
  try {
    // ask for as many channels as the interface offers (multi-channel interfaces carry LTC on any input)
    ltcInStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: config.ltcInputDevice ? { exact: config.ltcInputDevice } : undefined, channelCount: { ideal: 32 }, sampleRate: { ideal: 48000 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    ltcIn.device = ltcInStream.getAudioTracks()[0]?.label ?? '';
    ltcInCtx = new AudioContext({ latencyHint: 'interactive' });
    // tap: forwards the selected channel, plus per-channel peak levels for the channel picker
    const tap = `class P extends AudioWorkletProcessor{constructor(){super();this.ch=0;this.pk=[];this.n=0;this.port.onmessage=(e)=>{this.ch=e.data.ch|0}}
      process(i){const inp=i[0];if(!inp||!inp.length)return true;const c=inp[Math.min(this.ch,inp.length-1)];this.port.postMessage({s:c.slice(0),n:inp.length});
      for(let k=0;k<inp.length;k++){let m=this.pk[k]||0;const d=inp[k];for(let j=0;j<d.length;j+=8)m=Math.max(m*0.999,Math.abs(d[j]));this.pk[k]=m}
      if((++this.n&15)===0)this.port.postMessage({levels:this.pk.slice(0,inp.length)});return true}}registerProcessor('ltc-tap',P);`;
    const url = URL.createObjectURL(new Blob([tap], { type: 'application/javascript' }));
    await ltcInCtx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ltcInCtx, 'ltc-tap', { channelCountMode: 'max' });
    ltcTapNode = node;
    node.port.postMessage({ ch: config.ltcInputChannel });
    const sr = ltcInCtx.sampleRate;
    const dec = new LtcDecoder(sr);
    dec.onFrame = (tc, df, frameSamples) => {
      const measured = sr / frameSamples;
      const fps: TimecodeFps = df ? 29.97 : measured < 24.5 ? 24 : measured < 27.5 ? 25 : 30;
      ltcIn.tc = tc; ltcIn.fps = fps; ltcIn.at = performance.now(); ltcIn.error = null;
      sendEngine({ t: 'clockSync', source: 'ltc', time: tcToSeconds(tc, fps) + 1 / fps, playing: true, fps });
    };
    let peak = 0;
    node.port.onmessage = (e) => {
      const m = e.data as { s?: Float32Array; n?: number; levels?: number[] };
      if (m.levels) { ltcIn.levels = m.levels; return; }
      if (!m.s) return;
      ltcIn.channels = m.n ?? 1;
      dec.process(m.s);
      for (let i = 0; i < m.s.length; i += 8) peak = Math.max(peak * 0.9995, Math.abs(m.s[i]));
      ltcIn.level = peak;
    };
    ltcInCtx.createMediaStreamSource(ltcInStream).connect(node);
    ltcIn.running = true;
    logM('info', 'LTC input started');
  } catch (e) {
    ltcIn.error = (e as Error).message;
    logM('error', `LTC input failed: ${ltcIn.error}`);
  }
}

function stopLtcIn() {
  ltcInStream?.getTracks().forEach((t) => t.stop());
  ltcInStream = null;
  void ltcInCtx?.close();
  ltcInCtx = null;
  ltcIn.running = false;
  ltcIn.channels = 0;
  ltcIn.levels = [];
  ltcTapNode = null;
}

// ---------------------------------------------------------------- LTC output

const ltcOut = { running: false, error: null as string | null, time: 0 };
let ltcOutCtx: AudioContext | null = null;
let ltcOutNode: AudioWorkletNode | null = null;
let ltcOutKey = '';

async function applyLtcOut() {
  const canRun = config.ltcOutEnabled && config.show?.timecode.source !== 'ltc'; // never loop LTC in → LTC out
  const key = canRun ? `${config.ltcOutDevice}|${config.show?.timecode.fps}` : '';
  if (key === ltcOutKey) { ltcOutNode?.port.postMessage({ level: config.ltcOutLevel }); return; }
  ltcOutKey = key;
  ltcOutNode?.disconnect(); ltcOutNode = null;
  await ltcOutCtx?.close().catch(() => undefined);
  ltcOutCtx = null; ltcOut.running = false;
  if (!canRun) return;
  try {
    const c = new AudioContext({ latencyHint: 'interactive' }) as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (config.ltcOutDevice) await c.setSinkId?.(config.ltcOutDevice);
    // The generator class source is injected into the worklet so the tested code is what runs.
    const code = `const LtcGenerator = (${LtcGenerator.toString()});
class LtcOut extends AudioWorkletProcessor {
  constructor() { super(); this.gen = new LtcGenerator(sampleRate, ${config.show?.timecode.fps ?? 30}, 0.5); this.t = 0; this.running = false; this.base = 0; this.baseFrame = 0;
    this.port.onmessage = (e) => { const d = e.data;
      if (d.level !== undefined) this.gen.level = d.level;
      if (d.time !== undefined) { const expected = this.t; this.running = d.running;
        if (!d.running || Math.abs(expected - d.time) > 1 / this.gen.fps) this.t = d.time; } }; }
  process(_i, outputs) { const out = outputs[0][0]; if (!out) return true;
    if (!this.running) { out.fill(0); for (let c = 1; c < outputs[0].length; c++) outputs[0][c].fill(0); return true; }
    this.gen.render(out, this.t); this.t += out.length / sampleRate;
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true; } }
registerProcessor('ltc-out', LtcOut);`;
    const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    await c.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(c, 'ltc-out', { outputChannelCount: [2] });
    node.connect(c.destination);
    node.port.postMessage({ level: config.ltcOutLevel });
    ltcOutCtx = c; ltcOutNode = node; ltcOut.running = true; ltcOut.error = null;
    logM('info', `LTC output started (${config.show?.timecode.fps} fps)`);
  } catch (e) {
    ltcOut.error = (e as Error).message;
    logM('error', `LTC output failed: ${ltcOut.error}`);
  }
}

// feed the generator from the show clock (worklet keeps phase; resyncs on jumps > 1 frame)
setInterval(() => {
  if (!ltcOutNode) return;
  const c = clockNow();
  const latency = (ltcOutCtx?.outputLatency ?? 0) + (ltcOutCtx?.baseLatency ?? 0);
  const time = c ? c.time + (c.running ? latency : 0) : 0;
  ltcOut.time = time;
  ltcOutNode.port.postMessage({ time, running: !!c && c.running });
}, 40);

// ---------------------------------------------------------------- beat / audio analysis

const beatState = { running: false, source: 'off', error: null as string | null, level: 0, bass: 0, onsets: 0 };
let beatNode: AudioWorkletNode | null = null;
let beatCtx: AudioContext | null = null; // own context when analysing an input device
let beatStream: MediaStream | null = null;
let beatKey = '';
let lastLevelSend = 0;

function stopBeatAnalysis() {
  beatNode?.disconnect(); beatNode = null;
  beatStream?.getTracks().forEach((t) => t.stop()); beatStream = null;
  void beatCtx?.close().catch(() => undefined); beatCtx = null;
  beatState.running = false; beatState.level = 0; beatState.bass = 0;
  sendEngine({ t: 'audioLevel', level: 0, bass: 0 });
}

/** Runs onset detection on the show audio or on an input device; sends beats + levels to the engine. */
async function applyBeatAnalysis() {
  const b = config.beat;
  const key = b.analyse === 'off' ? '' : `${b.analyse}|${b.inputDevice}|${b.inputChannel}`;
  if (key === beatKey) { beatNode?.port.postMessage({ sensitivity: b.sensitivity, ch: b.inputChannel }); return; }
  beatKey = key;
  stopBeatAnalysis();
  beatState.source = b.analyse;
  if (b.analyse === 'off') return;
  try {
    let actx: AudioContext = ctx;
    let source: AudioNode = gain; // show audio, after the volume control
    if (b.analyse === 'input') {
      beatStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: b.inputDevice ? { exact: b.inputDevice } : undefined, channelCount: { ideal: 32 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      beatCtx = new AudioContext({ latencyHint: 'interactive' });
      actx = beatCtx;
      source = beatCtx.createMediaStreamSource(beatStream);
    }
    // the tested detector class is injected into the worklet as source text
    const code = `const OnsetDetector = (${OnsetDetector.toString()});
class BeatTap extends AudioWorkletProcessor {
  constructor() { super(); this.det = new OnsetDetector(sampleRate, 1); this.ch = 0; this.n = 0;
    this.port.onmessage = (e) => { if (e.data.sensitivity) this.det.sensitivity = e.data.sensitivity; if (e.data.ch !== undefined) this.ch = e.data.ch | 0; }; }
  process(inputs) { const inp = inputs[0]; if (!inp || !inp.length) return true;
    let buf = inp[Math.min(this.ch, inp.length - 1)];
    if (this.ch === 0 && inp.length > 1) { buf = new Float32Array(inp[0].length); for (let c = 0; c < inp.length; c++) for (let i = 0; i < buf.length; i++) buf[i] += inp[c][i] / inp.length; }
    const r = this.det.process(buf);
    if (r.onsets || (++this.n & 7) === 0) this.port.postMessage(r);
    return true; } }
registerProcessor('beat-tap-${Date.now()}', BeatTap);`;
    const name = code.match(/registerProcessor\('([^']+)'/)![1];
    await actx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    const node = new AudioWorkletNode(actx, name, { channelCountMode: 'max' });
    node.port.postMessage({ sensitivity: b.sensitivity, ch: b.analyse === 'input' ? b.inputChannel : 0 });
    node.port.onmessage = (e) => {
      const r = e.data as { onsets: number; level: number; bass: number };
      beatState.level = r.level; beatState.bass = r.bass;
      if (r.onsets) { beatState.onsets += r.onsets; sendEngine({ t: 'audioOnset', strength: r.bass }); }
      const now = performance.now();
      if (now - lastLevelSend > 40) { lastLevelSend = now; sendEngine({ t: 'audioLevel', level: r.level, bass: r.bass }); }
    };
    source.connect(node);
    const mute = actx.createGain(); mute.gain.value = 0; node.connect(mute); mute.connect(actx.destination); // keep the node pulled
    beatNode = node;
    beatState.running = true; beatState.error = null;
    logM('info', `Beat analysis started (${b.analyse === 'show' ? 'show audio' : 'audio input'})`);
  } catch (e) {
    beatState.error = (e as Error).message;
    logM('error', `Beat analysis failed: ${beatState.error}`);
  }
}

// ---------------------------------------------------------------- commands & state

bridge.onMediaCmd((c) => {
  switch (c.t) {
    case 'config': {
      const prevLtcDev = config.ltcInputDevice;
      config = c.config;
      void load(config.show?.audio?.file ?? null);
      void setSink(config.audioOutputDevice);
      void applyLtcOut();
      if (ltcIn.running && prevLtcDev !== config.ltcInputDevice) void startLtcIn();
      ltcTapNode?.port.postMessage({ ch: config.ltcInputChannel });
      void applyBeatAnalysis();
      break;
    }
    case 'transport': transport(c.cmd, c.time); break;
    case 'volume': gain.gain.value = c.volume; break;
    case 'ltcIn': if (c.on) void startLtcIn(); else stopLtcIn(); break;
    case 'hello':
      bridge.publishMedia({ t: 'waveform', file, peaks: buffer ? computePeaks(buffer, 4000).peaks : null, duration: buffer?.duration ?? 0 });
      break;
  }
});

setInterval(() => {
  bridge.publishMedia({
    t: 'state',
    ts: Date.now(),
    audio: { file, loading: !!loadingFile, error, duration: buffer?.duration ?? 0, sampleRate: buffer?.sampleRate ?? 0, channels: buffer?.numberOfChannels ?? 0, position: position(), playing, volume: gain.gain.value },
    ltcIn: { running: ltcIn.running, tc: ltcIn.tc, fps: ltcIn.fps, level: ltcIn.level, ageMs: ltcIn.at ? Math.round(performance.now() - ltcIn.at) : -1, error: ltcIn.error, channels: ltcIn.channels, channel: config.ltcInputChannel, levels: ltcIn.levels, device: ltcIn.device },
    ltcOut: { ...ltcOut },
    beat: { ...beatState },
    engineConnected: !!clockNow(),
  });
}, 100);

logM('info', 'Media host started');
