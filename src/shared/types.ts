// Core data model shared by the laser engine, the main process and the UI.
// Coordinates are normalised: x,y in [-1, 1] (y up). Colours are 0..1.

export interface LaserPoint {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  /** true = laser off while moving to this point */
  blank: boolean;
  /** optional depth from 3D ILDA files (formats 0 / 4); not used for output, preserved on export */
  z?: number;
}

export type ParamValue = number | string | boolean;
export type Params = Record<string, ParamValue>;

export interface ParamDef {
  key: string;
  label: string;
  type: 'number' | 'bool' | 'color' | 'select' | 'text';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
}

// ---------------------------------------------------------------- vector frames

export interface Vertex {
  x: number;
  y: number;
  /** colour as #rrggbb */
  c: string;
  /** optional depth (3D ILDA) */
  z?: number;
}

export interface VectorPath {
  id: string;
  closed: boolean;
  vertices: Vertex[];
  /** which tool created this path – informational */
  kind?: string;
}

export interface AnimFrame {
  id: string;
  paths: VectorPath[];
  /** frame hold time in ms; when absent the animation fps is used */
  durationMs?: number;
}

export interface Animation {
  id: string;
  name: string;
  fps: number;
  frames: AnimFrame[];
  source?: 'ilda' | 'drawn' | 'generated';
}

// ---------------------------------------------------------------- content & effects

export type ContentRef =
  | { kind: 'animation'; assetId: string }
  | { kind: 'generator'; generator: string; params: Params }
  | { kind: 'none' };

export interface EffectInstance {
  id: string;
  type: string;
  enabled: boolean;
  params: Params;
}

export type TransitionType = 'cut' | 'crossfade' | 'fadeThroughBlack';
export type TriggerMode = 'go' | 'toggle' | 'flash';

/** A MIDI fader/knob mapped to a playback's level, FX amount or colour (cueId null = master). */
export interface MidiControl {
  id: string;
  binding: MidiBinding;
  cueId: string | null;
  param: 'level' | 'brightness' | 'zoom' | 'fxAmount' | 'colour';
}

export interface MidiBinding {
  type: 'note' | 'cc';
  channel: number; // 0-15, -1 = any
  number: number;
}

export interface Cue {
  id: string;
  name: string;
  description: string;
  color: string;
  category: string;
  tags: string[];
  thumbnail?: string;
  content: ContentRef;
  effects: EffectInstance[];
  /** projector ids; empty = all projectors */
  projectors: string[];
  /** optional DAC key: restrict to projectors attached to this DAC */
  dacKey?: string | null;
  speed: number;
  /** optional scan rate override (pps); 0 = projector default */
  scanRate: number;
  /** seconds; 0 = run until stopped */
  durationSec: number;
  transition: TransitionType;
  transitionMs: number;
  fadeInMs: number;
  fadeOutMs: number;
  loop: boolean;
  triggerMode: TriggerMode;
  /** stacked cues layer on top of others instead of replacing them */
  stack: boolean;
  intensity: number;
  key?: string | null;
  midi?: MidiBinding | null;
  /** DMX channel levels output (via Art-Net) while this cue plays, scaled by its intensity */
  dmx?: { channel: number; value: number }[];
  group?: string;
  updated?: number;
}

export interface CueBank {
  id: string;
  name: string;
  rows: number;
  cols: number;
  /** cue id per slot (row-major); null = empty */
  slots: (string | null)[];
}

// ---------------------------------------------------------------- timeline

export type BlockKind = 'cue' | 'animation' | 'effect' | 'text' | 'color';

export interface TimelineBlock {
  id: string;
  kind: BlockKind;
  label: string;
  color: string;
  start: number; // seconds
  duration: number; // seconds
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  speed: number;
  transition: TransitionType;
  cueId?: string;
  content?: ContentRef;
  effects?: EffectInstance[];
}

export interface Track {
  id: string;
  name: string;
  kind: 'laser' | 'audio' | 'timecode';
  color: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  /** projector ids; empty = all */
  projectors: string[];
  blocks: TimelineBlock[];
}

export type MarkerAction = 'none' | 'goCue' | 'stopAll' | 'blackoutOn' | 'blackoutOff' | 'pause';

export interface Marker {
  id: string;
  time: number;
  label: string;
  color: string;
  action: MarkerAction;
  cueId?: string;
}

export interface Timeline {
  durationSec: number;
  bpm: number;
  snapSec: number;
  tracks: Track[];
  markers: Marker[];
}

// ---------------------------------------------------------------- timecode

export type TimecodeSource = 'internal' | 'audio' | 'mtc' | 'ltc';
export type TimecodeFps = 24 | 25 | 29.97 | 30;
export type TimecodeLossAction = 'freewheel' | 'pause' | 'blackout';

export interface TimecodeConfig {
  source: TimecodeSource;
  fps: TimecodeFps;
  /** seconds subtracted from incoming timecode, i.e. show time = tc - offset */
  offsetSec: number;
  freewheelMs: number;
  lossAction: TimecodeLossAction;
}

// ---------------------------------------------------------------- shows

export interface ShowAudio {
  file: string; // file name inside the Audio directory
  name: string;
  offsetSec: number;
}

export interface Show {
  id: string;
  name: string;
  folder: string;
  description: string;
  banks: CueBank[];
  timeline: Timeline;
  audio: ShowAudio | null;
  timecode: TimecodeConfig;
  projectorIds: string[];
  /** ordered cue list used for GO / next / previous */
  cueSequence: string[];
  updated?: number;
}

export interface Playlist {
  id: string;
  name: string;
  showIds: string[];
  autoAdvance: boolean;
  gapSec: number;
}

// ---------------------------------------------------------------- projectors & DACs

export interface SafetyZone {
  id: string;
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 'mask' blanks inside the rectangle */
  mode: 'mask';
}

export interface ProjectorGeometry {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  rotation: number; // degrees
  invertX: boolean;
  invertY: boolean;
  swapXY: boolean;
  keystoneX: number;
  keystoneY: number;
  /** bow correction for the left/right edges (negative straightens sides that bow outwards) */
  pincushionX?: number;
  /** bow correction for the top/bottom edges */
  pincushionY?: number;
}

export interface ProjectorColor {
  red: number;
  green: number;
  blue: number;
  gamma: number;
  /** minimum non-zero colour level sent (diode threshold) 0..1 */
  minLevel: number;
  /** hard brightness ceiling 0..1 */
  maxBrightness: number;
}

export interface ProjectorOptimisation {
  /** maximum distance between lit points (normalised units) */
  maxLitStep: number;
  /** maximum distance between blanked points while jumping */
  maxBlankStep: number;
  /** extra blank points held at the start of a jump (galvo settle) */
  blankDwellPre: number;
  /** extra blank points held at the end of a jump */
  blankDwellPost: number;
  /** repeated points at sharp corners */
  cornerDwell: number;
  /** degrees; corners sharper than this get dwell points */
  cornerAngle: number;
  /** colour delay in points to compensate scanner lag */
  colorShift: number;
}

export interface ProjectorSafety {
  allowBeams: boolean;
  zones: SafetyZone[];
  /** blank any output whose lit area is smaller than this (normalised) unless beams allowed */
  minLitExtent: number;
  /** maximum output size 0..1 (limits scan angle) */
  maxSize: number;
  /** allowed projection rectangle; everything outside is blanked and the scanners are kept inside (default full area) */
  outputArea?: { x1: number; y1: number; x2: number; y2: number };
  /** how content relates to the output area: cut (clip), fit (scale uniformly into it) or stretch (fill it) */
  outputAreaMode?: 'cut' | 'fit' | 'stretch';
}

export interface Projector {
  id: string;
  name: string;
  enabled: boolean;
  dacKey: string | null;
  channel: number;
  scanRate: number;
  maxFps: number;
  geometry: ProjectorGeometry;
  color: ProjectorColor;
  optimisation: ProjectorOptimisation;
  safety: ProjectorSafety;
  preview: { x: number; y: number; scale: number; rotation: number };
  /** last completed commissioning (wizard) */
  commissioned?: { at: number; dac: string; checks: string[]; notes: string; report?: string };
}

export interface DacConfig {
  key: string;
  label: string;
  /** use Helios single-frame mode so the DAC stops (blanked) if the engine stops feeding frames */
  singleFrameMode: boolean;
  /** use the shutter output when arming / disarming */
  useShutter: boolean;
}

export type DacDriverName = 'helios' | 'simulator' | 'idn';

export interface DacInfo {
  key: string;
  driver: DacDriverName;
  simulated: boolean;
  name: string;
  firmware: string;
  connected: boolean;
  state: 'idle' | 'streaming' | 'blanked' | 'error' | 'disconnected' | 'locked';
  /** operator must re-enable after reconnect */
  outputPermitted: boolean;
  lastError: string | null;
  framesSent: number;
  pointsSent: number;
  fps: number;
  pps: number;
  usbErrors: number;
  maxPoints: number;
  maxPps: number;
  projectorIds: string[];
  busAddress: string;
}

// ---------------------------------------------------------------- settings

export interface Hotkeys {
  estop: string;
  blackout: string;
  go: string;
  next: string;
  prev: string;
  pause: string;
  stopAll: string;
  fadeOut: string;
  tap: string;
}

export type ArtnetMode = 'colour' | 'full';
export type ArtnetLossAction = 'hold' | 'release' | 'blackout';

export interface ArtnetSettings {
  enabled: boolean;
  /** 'colour' = 5-channel colour/dimmer fixture, 'full' = 16-channel full control fixture */
  mode: ArtnetMode;
  /** 15-bit Art-Net port address (net << 8 | subnet << 4 | universe) */
  universe: number;
  /** DMX start address 1..512 */
  address: number;
  /** one fixture per enabled projector (consecutive addresses) instead of one global fixture */
  perProjector: boolean;
  lossTimeoutMs: number;
  lossAction: ArtnetLossAction;
  /** allow control channel 250-255 to trigger an emergency stop */
  allowEstop: boolean;
  /** local interface to bind (0.0.0.0 = all) */
  bindAddress: string;
}

export interface DmxFader { id: string; name: string; channel: number; value: number }

export interface DmxOutSettings {
  enabled: boolean;
  /** destination IP (unicast node) or broadcast address */
  host: string;
  /** 15-bit Art-Net port address */
  universe: number;
  faders: DmxFader[];
}

export interface OscSettings { enabled: boolean; port: number }

export interface BeatSettings {
  /** where tempo comes from */
  source: 'manual' | 'tap' | 'midi' | 'audio';
  bpm: number;
  /** fire GO every N beats (0 = off) */
  autoGoBeats: number;
  /** audio analysis input for audio-reactive effects and beat detection */
  analyse: 'off' | 'show' | 'input';
  inputDevice: string;
  inputChannel: number;
  /** onset detection sensitivity 0.5 (fewer beats) … 2 (more beats) */
  sensitivity: number;
}

export interface AppSettings {
  firstRunComplete: boolean;
  safetyAcknowledged: boolean;
  simulatorCount: number;
  /** discover IDN network DACs (UDP 7255) */
  idnEnabled: boolean;
  /** extra IDN hosts to probe by unicast, comma separated */
  idnHosts: string;
  /** generate SMPTE LTC from the show clock on an audio output */
  ltcOutEnabled: boolean;
  ltcOutDevice: string;
  ltcOutLevel: number;
  artnet: ArtnetSettings;
  /** large touch-friendly live layout */
  touchMode: boolean;
  /** in touch mode, prevent editing (long-press edit disabled) */
  touchLocked: boolean;
  beat: BeatSettings;
  osc: OscSettings;
  dmxOut: DmxOutSettings;
  requireArmConfirm: boolean;
  blackoutOnUiDisconnect: boolean;
  masterIntensityLimit: number;
  defaultFadeOutMs: number;
  apiEnabled: boolean;
  apiPort: number;
  /** listen on the network for phones / tablets (requires apiPin) */
  apiLan: boolean;
  apiPin: string;
  hotkeys: Hotkeys;
  midiEnabled: boolean;
  midiInput: string;
  midiGlobal: Partial<Record<keyof Hotkeys, MidiBinding>>;
  /** MIDI faders / knobs mapped to playback level, FX amount and colour */
  midiControls: MidiControl[];
  timecode: TimecodeConfig;
  ltcInputDevice: string;
  /** 0-based channel of the LTC input device that carries timecode */
  ltcInputChannel: number;
  audioOutputDevice: string;
  previewGlow: boolean;
  previewShowBlanking: boolean;
  previewPointSize: number;
  liveGridCols: number;
  liveButtonSize: number;
  autoBackupOnExit: boolean;
  backupsToKeep: number;
}

// ---------------------------------------------------------------- library

export type AssetKind = 'graphic' | 'animation' | 'beam' | 'text' | 'logo' | 'ilda' | 'effect' | 'audio';

export interface AssetMeta {
  id: string;
  name: string;
  kind: AssetKind;
  category: string;
  tags: string[];
  favourite: boolean;
  lastUsed: number;
  created: number;
  thumbnail?: string;
  file: string;
  frameCount: number;
  pointCount: number;
}

export interface Preset {
  id: string;
  kind: 'effect' | 'generator';
  name: string;
  data: EffectInstance[] | { generator: string; params: Params };
}
