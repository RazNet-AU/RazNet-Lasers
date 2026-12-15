// UI-side proxy for the media host (hidden process that plays show audio and handles
// LTC in/out). Audio keeps playing and timecode keeps flowing even if this UI reloads.

import type { AppSettings, Show } from '../../shared/types';
import type { MediaCommand, MediaConfig, MediaState, MediaWaveform } from '../media/host';
import { bridge } from './api';

const mediaBridge = bridge as typeof bridge & {
  sendMedia(cmd: MediaCommand): void;
  onMediaState(fn: (s: MediaState | MediaWaveform) => void): () => void;
};

export interface Waveform { peaks: Float32Array; duration: number }

const listeners = new Set<() => void>();
let state: MediaState | null = null;
let stateAt = 0;

class AudioProxy {
  waveform: Waveform | null = null;
  get duration() { return state?.audio.duration ?? 0; }
  get playing() { return !!state?.audio.playing; }
  get error() { return state?.audio.error ?? null; }
  get volume() { return state?.audio.volume ?? 0.9; }
  get loading() { return !!state?.audio.loading; }
  get info() { return state && state.audio.duration > 0 ? { sampleRate: state.audio.sampleRate, channels: state.audio.channels } : null; }
  get hostConnected() { return !!state && performance.now() - stateAt < 1500; }
  position() {
    if (!state) return 0;
    return state.audio.position + (state.audio.playing ? (performance.now() - stateAt) / 1000 : 0);
  }
  onChange(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
  setVolume(v: number) { mediaBridge.sendMedia({ t: 'volume', volume: v }); }
}

export const audio = new AudioProxy();

export function mediaState(): MediaState | null { return state; }

mediaBridge.onMediaState((m) => {
  if (m.t === 'waveform') {
    audio.waveform = m.peaks ? { peaks: m.peaks, duration: m.duration } : null;
    listeners.forEach((f) => f());
    return;
  }
  const changed = !state || state.audio.file !== m.audio.file || state.audio.error !== m.audio.error || state.audio.playing !== m.audio.playing || state.audio.loading !== m.audio.loading;
  state = m;
  stateAt = performance.now();
  mediaTick++;
  mediaL.forEach((f) => f());
  if (changed) listeners.forEach((f) => f());
});
mediaBridge.sendMedia({ t: 'hello' });

let mediaTick = 0;
const mediaL = new Set<() => void>();
export function onMediaState(fn: () => void) { mediaL.add(fn); return () => { mediaL.delete(fn); }; }
export function mediaVersion() { return mediaTick; }

// ---------------------------------------------------------------- configuration & transport

let currentShow: Show | null = null;
let currentSettings: AppSettings | null = null;

function pushConfig() {
  const s = currentSettings;
  const config: MediaConfig = {
    show: currentShow ? { id: currentShow.id, audio: currentShow.audio, timecode: currentShow.timecode } : null,
    audioOutputDevice: s?.audioOutputDevice ?? '',
    ltcInputDevice: s?.ltcInputDevice ?? '',
    ltcInputChannel: s?.ltcInputChannel ?? 0,
    ltcOutEnabled: !!s?.ltcOutEnabled,
    ltcOutDevice: s?.ltcOutDevice ?? '',
    ltcOutLevel: s?.ltcOutLevel ?? 0.5,
    beat: { analyse: s?.beat?.analyse ?? 'off', inputDevice: s?.beat?.inputDevice ?? '', inputChannel: s?.beat?.inputChannel ?? 0, sensitivity: s?.beat?.sensitivity ?? 1 },
  };
  mediaBridge.sendMedia({ t: 'config', config });
}

export function setTransportShow(show: Show | null) { currentShow = show; pushConfig(); }
export function setMediaSettings(settings: AppSettings) { currentSettings = settings; pushConfig(); }
export function setLtcInput(on: boolean) { mediaBridge.sendMedia({ t: 'ltcIn', on }); }

/** Unified transport (timeline, timecode page, playlists). The media host decides whether
 * audio is the master clock or the engine clock is. */
export const transport = {
  play() { mediaBridge.sendMedia({ t: 'transport', cmd: 'play' }); },
  pause() { mediaBridge.sendMedia({ t: 'transport', cmd: 'pause' }); },
  stop() { mediaBridge.sendMedia({ t: 'transport', cmd: 'stop' }); },
  seek(t: number) { mediaBridge.sendMedia({ t: 'transport', cmd: 'seek', time: Math.max(0, t) }); },
};
