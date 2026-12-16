import type { AppSettings, Cue, CueBank, DacConfig, Projector, Show, Timeline, Track } from './types';
import { uid } from './util';

export function defaultProjector(name = 'Projector 1', dacKey: string | null = null): Projector {
  return {
    id: uid('proj_'),
    name,
    enabled: true,
    dacKey,
    channel: 0,
    scanRate: 30000,
    maxFps: 100,
    geometry: { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, rotation: 0, invertX: false, invertY: false, swapXY: false, keystoneX: 0, keystoneY: 0, pincushionX: 0, pincushionY: 0 },
    color: { red: 1, green: 1, blue: 1, gamma: 1, minLevel: 0, maxBrightness: 1 },
    optimisation: { maxLitStep: 0.04, maxBlankStep: 0.12, blankDwellPre: 4, blankDwellPost: 6, cornerDwell: 3, cornerAngle: 45, colorShift: 0 },
    safety: { allowBeams: false, zones: [], minLitExtent: 0.05, maxSize: 1, outputArea: { x1: -1, y1: -1, x2: 1, y2: 1 }, outputAreaMode: 'cut' },
    preview: { x: 0, y: 0, scale: 1, rotation: 0 },
  };
}

export function defaultDacConfig(key: string, label: string): DacConfig {
  return { key, label, singleFrameMode: true, useShutter: true };
}

export function defaultSettings(): AppSettings {
  return {
    firstRunComplete: false,
    safetyAcknowledged: false,
    simulatorCount: 1,
    idnEnabled: false,
    idnHosts: '',
    ltcOutEnabled: false,
    ltcOutDevice: '',
    ltcOutLevel: 0.5,
    artnet: { enabled: false, mode: 'colour', universe: 0, address: 1, perProjector: false, lossTimeoutMs: 3000, lossAction: 'hold', allowEstop: false, bindAddress: '0.0.0.0' },
    touchMode: false,
    touchLocked: true,
    osc: { enabled: false, port: 8000 },
    dmxOut: { enabled: false, host: '255.255.255.255', universe: 1, faders: [{ id: 'haze', name: 'Haze', channel: 1, value: 0 }, { id: 'fan', name: 'Haze fan', channel: 2, value: 0 }] },
    beat: { source: 'tap', bpm: 120, autoGoBeats: 0, analyse: 'off', inputDevice: '', inputChannel: 0, sensitivity: 1 },
    requireArmConfirm: true,
    blackoutOnUiDisconnect: false,
    masterIntensityLimit: 1,
    defaultFadeOutMs: 1500,
    apiEnabled: false,
    apiPort: 7920,
    apiLan: false,
    apiPin: '',
    hotkeys: { estop: 'Escape', blackout: 'b', go: ' ', next: 'ArrowRight', prev: 'ArrowLeft', pause: 'p', stopAll: 'Backspace', fadeOut: 'f', tap: 'Enter' },
    midiEnabled: false,
    midiInput: '',
    midiGlobal: {},
    midiControls: [],
    timecode: { source: 'internal', fps: 30, offsetSec: 0, freewheelMs: 2000, lossAction: 'pause' },
    ltcInputDevice: '',
    ltcInputChannel: 0,
    audioOutputDevice: '',
    previewGlow: true,
    previewShowBlanking: false,
    previewPointSize: 1.6,
    liveGridCols: 6,
    liveButtonSize: 110,
    autoBackupOnExit: true,
    backupsToKeep: 10,
  };
}

export function defaultCue(partial: Partial<Cue> = {}): Cue {
  return {
    id: uid('cue_'),
    name: 'New Cue',
    description: '',
    color: '#2e7dff',
    category: 'General',
    tags: [],
    content: { kind: 'generator', generator: 'circle', params: {} },
    effects: [],
    projectors: [],
    dacKey: null,
    speed: 1,
    scanRate: 0,
    durationSec: 0,
    transition: 'crossfade',
    transitionMs: 300,
    fadeInMs: 150,
    fadeOutMs: 300,
    loop: true,
    triggerMode: 'go',
    stack: false,
    intensity: 1,
    key: null,
    midi: null,
    ...partial,
  };
}

export function defaultBank(name = 'Bank 1', rows = 4, cols = 6): CueBank {
  return { id: uid('bank_'), name, rows, cols, slots: Array(rows * cols).fill(null) };
}

export function defaultTrack(name: string, kind: Track['kind'] = 'laser', color = '#2e7dff'): Track {
  return { id: uid('trk_'), name, kind, color, muted: false, solo: false, locked: false, projectors: [], blocks: [] };
}

export function defaultTimeline(): Timeline {
  return {
    durationSec: 180,
    bpm: 120,
    snapSec: 0.25,
    tracks: [defaultTrack('Timecode', 'timecode', '#888'), defaultTrack('Audio', 'audio', '#8a6'), defaultTrack('Laser 1'), defaultTrack('Laser 2', 'laser', '#c4f'), defaultTrack('FX', 'laser', '#fa4')],
    markers: [],
  };
}

export function defaultShow(name = 'New Show'): Show {
  return {
    id: uid('show_'),
    name,
    folder: '',
    description: '',
    banks: [defaultBank()],
    timeline: defaultTimeline(),
    audio: null,
    timecode: { source: 'internal', fps: 30, offsetSec: 0, freewheelMs: 2000, lossAction: 'pause' },
    projectorIds: [],
    cueSequence: [],
  };
}
