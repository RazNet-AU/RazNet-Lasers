// Messages exchanged with the laser output engine process.

import type { MasterOverlay, PlaybackOverlay } from './overlay';
import type { AppSettings, ArtnetMode, SafetyZone, Cue, DacConfig, DacInfo, EffectInstance, Preset, Projector, Show, TimecodeConfig, TimecodeFps, TimecodeSource } from './types';

export type ClockCommand = 'play' | 'pause' | 'stop' | 'seek';

/** UI → engine (sent over the dedicated MessagePort) */
export type UiToEngine =
  | { t: 'hello' }
  | { t: 'heartbeat' }
  | { t: 'arm'; confirm: true }
  | { t: 'disarm' }
  | { t: 'estop'; reason: string }
  | { t: 'resetEstop' }
  | { t: 'blackout'; on: boolean }
  | { t: 'master'; intensity: number }
  | { t: 'masterSpeed'; speed: number }
  | { t: 'enableDac'; key: string; enabled: boolean }
  | { t: 'loadShow'; show: Show; cues: Cue[] }
  | { t: 'updateCues'; cues: Cue[] }
  | { t: 'removeCue'; id: string }
  | { t: 'cueGo'; cueId: string; source?: string }
  | { t: 'cueStop'; cueId: string; fadeMs?: number }
  | { t: 'cueRelease'; cueId: string }
  | { t: 'seqStep'; dir: 1 | -1 }
  | { t: 'beatTap' }
  | { t: 'dmxFader'; id: string; value: number }
  | { t: 'beatSet'; bpm: number }
  | { t: 'beatResync' }
  | { t: 'beatNudge'; beats: number }
  | { t: 'beatAutoGo'; every: number }
  | { t: 'audioOnset'; strength: number }
  | { t: 'audioLevel'; level: number; bass: number }
  | { t: 'setSequence'; ids: string[] }
  | { t: 'stopAll'; fadeMs?: number }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'liveFx'; effects: EffectInstance[] }
  /** playback overlay (cueId null = master: level → master intensity, fxAmount / colour → live FX) */
  | { t: 'overlay'; cueId: string | null; patch: Partial<PlaybackOverlay> }
  | { t: 'overlayClear'; cueId: string }
  | { t: 'testPattern'; projectorId: string | null; on: boolean; pattern?: string; /** power cap 0..1 for low-power commissioning */ power?: number }
  | { t: 'aim'; projectorId: string; on: boolean; power?: number; content?: boolean; zones?: SafetyZone[]; area?: { x1: number; y1: number; x2: number; y2: number } }
  | { t: 'clock'; cmd: ClockCommand; time?: number }
  | { t: 'clockConfig'; config: TimecodeConfig }
  | { t: 'clockSync'; source: TimecodeSource; time: number; playing: boolean; fps?: TimecodeFps }
  | { t: 'timelineEnable'; on: boolean }
  | { t: 'subscribePreview'; on: boolean; fps?: number }
  | { t: 'scanDacs' }
  | { t: 'renameDac'; key: string; name: string }
  | { t: 'assetChanged'; id: string }
  | { t: 'getLog' };

/** main → engine (parentPort) */
export type MainToEngine =
  | { t: 'init'; assetsDir: string; logDir: string }
  | { t: 'config'; projectors: Projector[]; dacConfigs: DacConfig[]; settings: AppSettings; presets?: Preset[] }
  | { t: 'ping'; n: number }
  | { t: 'shutdown' }
  | { t: 'estop'; reason: string }
  | { t: 'uiGone' };

export interface LiveInstanceStatus {
  uid: string;
  cueId: string;
  name: string;
  intensity: number;
  elapsed: number;
  state: 'in' | 'on' | 'out';
  source: 'live' | 'timeline';
}

export interface SafetyStatus {
  armed: boolean;
  estop: boolean;
  estopReason: string | null;
  blackout: boolean;
  faults: string[];
  emitting: boolean;
  testPattern: boolean;
  aim: { projectorId: string; power: number; content: boolean } | null;
  events: string[];
}

export interface ClockStatus {
  time: number;
  running: boolean;
  source: TimecodeSource;
  fps: TimecodeFps;
  sync: 'internal' | 'locked' | 'freewheel' | 'lost' | 'waiting';
  lastSyncAgoMs: number;
  offsetSec: number;
  timelineEnabled: boolean;
}

export interface ProjectorStatus {
  id: string;
  name: string;
  dacKey: string | null;
  connected: boolean;
  emitting: boolean;
  points: number;
  fps: number;
  pps: number;
  beamBlocked: boolean;
  safetyEvents: string[];
}

export interface EngineStatus {
  t: 'status';
  ts: number;
  safety: SafetyStatus;
  dacs: DacInfo[];
  projectors: ProjectorStatus[];
  clock: ClockStatus;
  live: LiveInstanceStatus[];
  paused: boolean;
  master: number;
  masterSpeed: number;
  /** playback overlays by cue id, and the master FX amount / colour */
  overlays: Record<string, PlaybackOverlay>;
  masterOverlay: MasterOverlay;
  showId: string | null;
  showName: string | null;
  currentCueId: string | null;
  midi: {
    available: boolean;
    error: string | null;
    inputs: string[];
    open: string[];
    lastMessage: string;
    mtc: { tc: { h: number; m: number; s: number; f: number }; fps: number; ageMs: number; port: string } | null;
  };
  api: { enabled: boolean; port: number; lan: boolean; urls: string[]; failedAuth: number };
  osc: { listening: boolean; error: string | null; packets: number; lastAddress: string; lastAgoMs: number };
  dmxOut: { enabled: boolean; packets: number; error: string | null; faders: Record<string, number> };
  beat: { bpm: number; beat: number; source: string; confidence: number; level: number; bass: number; autoGo: number; lastOnsetAgoMs: number };
  artnet: {
    enabled: boolean;
    mode: ArtnetMode;
    universe: number;
    listening: boolean;
    error: string | null;
    packets: number;
    polls: number;
    lastPacketAgoMs: number;
    sources: string[];
    state: 'active' | 'blackout' | 'off';
    dmxBlackout: boolean;
    fixtures: { projector: string; address: number; values: number[] }[];
  };
  stats: { tickMs: number; maxTickMs: number; renderMs: number; uptimeSec: number; memMb: number; apiClients: number };
}

export interface PreviewFrame {
  projectorId: string;
  /** packed x,y,r,g,b,blank per point */
  data: Float32Array;
  emitting: boolean;
  simulated: boolean;
  connected: boolean;
}

export interface LogEntry {
  ts: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  source: string;
  msg: string;
}

/** engine → UI */
export type EngineToUi =
  | EngineStatus
  | { t: 'preview'; frames: PreviewFrame[] }
  | { t: 'log'; entries: LogEntry[] }
  | { t: 'event'; name: 'cueStarted' | 'cueEnded' | 'timelineEnded' | 'marker' | 'fault' | 'estop' | 'trigger' | 'midi'; data: Record<string, unknown> };

/** engine → main */
export type EngineToMain =
  | { t: 'ready' }
  | { t: 'pong'; n: number }
  | { t: 'log'; entry: LogEntry }
  | { t: 'shutdownComplete' }
  | { t: 'dacSeen'; key: string; name: string; driver: string };

export function packPoints(points: { x: number; y: number; r: number; g: number; b: number; blank: boolean }[]): Float32Array {
  const a = new Float32Array(points.length * 6);
  for (let i = 0; i < points.length; i++) {
    const p = points[i], o = i * 6;
    a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.r; a[o + 3] = p.g; a[o + 4] = p.b; a[o + 5] = p.blank ? 1 : 0;
  }
  return a;
}
