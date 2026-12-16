// Laser output engine core. Runs in its own process, isolated from the UI.
//
// Safety model (see docs/SAFETY.md):
//  * The engine ALWAYS starts DISARMED. Nothing is emitted until an operator arms output.
//  * Emergency stop latches: stops every DAC, closes shutters, kills all cues and disarms.
//    Resetting the E-stop does not re-arm; the operator must arm again.
//  * A DAC that disconnects and reconnects comes back LOCKED (blank) until re-enabled.
//  * Frames always end blanked; Helios single-frame mode makes the DAC go idle if the
//    engine stops feeding it (crash / hang watchdog at hardware level).
//  * Engine restarts (crash recovery) start disarmed.

import type { AppSettings, DacConfig, DacInfo, LaserPoint, Projector } from '../shared/types';
import type { EngineStatus, EngineToUi, PreviewFrame, ProjectorStatus, UiToEngine } from '../shared/protocol';
import { packPoints } from '../shared/protocol';
import { blankFrame, fitPointBudget, runPipeline } from '../shared/pipeline';
import { defaultSettings } from '../shared/defaults';
import type { DacDevice, DacDriver } from './dac/types';
import { HeliosDriver } from './dac/helios';
import { SimulatorDriver } from './dac/simulator';
import { IdnDriver } from './dac/idn';
import { MidiManager } from './midi';
import { BeatClock, setMusicProvider } from '../shared/beat';
import { ArtnetReceiver } from './artnet';
import { OscInput, oscToCommands } from './osc';
import { DmxOutput, mergeDmx } from './dmxOut';
import { applyEffects } from '../shared/effects';
import { AIM_MAX_POWER, aimFrame } from '../shared/aim';
import type { SafetyZone } from '../shared/types';
import { applyDmx, decodeFixture, dmxControl, dmxPlaybackSpeed, dmxRotSpeed, footprint, rawChannels, type DmxControlAction, type DmxRuntime } from '../shared/dmx';
import type { Preset, EffectInstance } from '../shared/types';
import { bindingMatches, type MidiEvent } from '../shared/midi';
import { midiToFader, type PlaybackOverlay } from '../shared/overlay';
import { ShowClock } from './clock';
import { Scene } from './scene';
import { EngineAssets } from './assets';
import { log, recentLog } from './log';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface DacRuntime {
  dev: DacDevice;
  running: boolean;
  outputPermitted: boolean;
  shutterOpen: boolean | null;
  state: DacInfo['state'];
  lastError: string | null;
  framesSent: number;
  pointsSent: number;
  usbErrors: number;
  fpsCounter: number;
  ppsCounter: number;
  fps: number;
  pps: number;
  lastWrite: number;
  wasSeenBefore: boolean;
  loop: Promise<void> | null;
  forceStop: boolean;
}

interface ProjRuntime {
  last: LaserPoint[];
  emitting: boolean;
  fps: number;
  frames: number;
  pps: number;
  beamBlocked: boolean;
  safetyEvents: string[];
  lastRender: number;
}

export class EngineCore {
  settings: AppSettings = defaultSettings();
  projectors: Projector[] = [];
  dacConfigs = new Map<string, DacConfig>();
  assets = new EngineAssets();
  scene = new Scene(this.assets);
  clock = new ShowClock();
  private drivers: DacDriver[];
  private sim = new SimulatorDriver();
  idn = new IdnDriver();
  midi = new MidiManager();
  artnet = new ArtnetReceiver();
  osc = new OscInput();
  dmxOut = new DmxOutput();
  private faderValues: Record<string, number> = {};
  private faderSaved: Record<string, number> = {};
  beat = new BeatClock();
  private lastBeatInt = 0;
  private autoGoBeats = 0;
  presets: Preset[] = [];
  private dmxRt = new Map<string, DmxRuntime>();
  private dmxPrev = new Map<string, { slot: number; bank: number; control: DmxControlAction; speed: number }>();
  private dmxCues = new Map<string, string>(); // fixture key → cue id started by DMX
  private dmxBlackout = false;
  private dmxLostHandled = false;
  private dacs = new Map<string, DacRuntime>();
  private seenKeys = new Set<string>();
  private proj = new Map<string, ProjRuntime>();

  // safety state
  armed = false;
  estop = false;
  estopReason: string | null = null;
  blackout = false;
  master = 1;
  testPatternFor: string | null | undefined = undefined; // undefined = off, null = all
  /** power cap for the test pattern (commissioning), 1 = master only */
  testPower = 1;
  /** low-power aiming while editing safety zones (live draft geometry from the editor) */
  aim: { projectorId: string; power: number; content: boolean; zones: SafetyZone[]; area: { x1: number; y1: number; x2: number; y2: number } } | null = null;
  faults = new Set<string>();
  private safetyEvents: string[] = [];

  private uiSend: ((m: EngineToUi, transfer?: ArrayBuffer[]) => void) | null = null;
  private previewOn = false;
  private previewInterval = 33;
  private lastUiBeat = Date.now();
  private lastMainPing = Date.now();
  private tickStats = { last: 0, max: 0, render: 0 };
  private startTime = Date.now();
  private lastTick = performance.now();
  private timers: NodeJS.Timeout[] = [];
  apiClients = 0;
  apiStatus: () => { enabled: boolean; port: number; lan: boolean; urls: string[]; failedAuth: number } = () => ({ enabled: false, port: 0, lan: false, urls: [], failedAuth: 0 });
  onExternalCommand: ((m: UiToEngine) => void) | null = null;

  constructor() {
    this.drivers = [new HeliosDriver(), this.idn, this.sim];
    const h = this.drivers[0];
    if (h.unavailableReason) { log('error', 'helios', h.unavailableReason); this.faults.add('USB library unavailable – Helios support disabled'); }
    this.clock.onLoss = (action) => {
      log('warn', 'timecode', `Timecode lost (> ${this.clock.config.freewheelMs} ms) – action: ${action}`);
      if (action === 'blackout') this.blackout = true;
      this.emit({ t: 'event', name: 'fault', data: { message: `Timecode lost – ${action}` } });
    };
    this.scene.onEvent = (name, data) => {
      this.emit({ t: 'event', name, data });
      if (name === 'timelineEnded') this.clock.command('pause');
    };
    this.scene.onMarkerAction = (action, cueId) => {
      if (action === 'goCue' && cueId) this.scene.go(cueId, this.projectors, 'timecode');
      else if (action === 'stopAll') this.scene.stopAll(this.settings.defaultFadeOutMs);
      else if (action === 'blackoutOn') this.blackout = true;
      else if (action === 'blackoutOff') this.blackout = false;
      else if (action === 'pause') this.clock.command('pause');
    };
  }

  start() {
    log('info', 'engine', 'Laser engine started – output DISARMED (safe startup)');
    this.timers.push(setInterval(() => this.tick(), 10));
    this.timers.push(setInterval(() => void this.scanDacs(), 1500));
    this.timers.push(setInterval(() => this.sendStatus(), 50));
    this.timers.push(setInterval(() => this.renderUnconnected(), 33));
    this.schedulePreview();
    void this.scanDacs();
    this.midi.onEvent = (e, port) => this.onMidi(e, port);
    this.midi.onMtc = (r) => this.clock.sync('mtc', r.seconds, r.running);
    this.midi.onRealtime = (status) => { if (this.beat.source === 'midi') this.beat.midi(status, performance.now() / 1000); };
    setMusicProvider(() => this.beat.context(performance.now() / 1000));
    this.osc.onMessage = (m) => {
      for (const cmd of oscToCommands(m, { cues: this.scene.cues, show: this.scene.show, blackout: this.blackout, defaultFadeMs: this.settings.defaultFadeOutMs })) this.handle(cmd, 'api');
    };
    this.timers.push(setInterval(() => this.sendDmx(), 33));
    this.midi.start();
  }

  private sendDmx() {
    const dx = this.settings.dmxOut;
    if (!dx?.enabled) return;
    const faders = (dx.faders ?? []).map((f) => ({ channel: f.channel, value: this.faderValues[f.id] ?? f.value }));
    const cues = this.scene.activeCueLevels({ enabled: this.clock.timelineEnabled, T: this.clock.now() })
      .filter((x) => x.cue.dmx?.length).map((x) => ({ levels: x.cue.dmx!, intensity: x.level }));
    this.dmxOut.send(mergeDmx(faders, cues));
  }

  /** fires beat-synchronised actions (auto-GO) when the music clock crosses a beat */
  private beatTick() {
    const b = Math.floor(this.beat.beatAt(performance.now() / 1000));
    if (b === this.lastBeatInt) return;
    const crossed = b > this.lastBeatInt && b - this.lastBeatInt < 4;
    this.lastBeatInt = b;
    if (!crossed || this.autoGoBeats <= 0 || this.scene.paused) return;
    if (b % this.autoGoBeats === 0) this.scene.step(1, this.projectors, 'beat');
  }

  /** MIDI note/CC from any open input: forwarded to the UI (learn / indicators) and executed here. */
  private onMidi(e: MidiEvent, port: string) {
    this.emit({ t: 'event', name: 'midi', data: { ...e, port } });
    if (!this.settings.midiEnabled) return;
    if (e.on) {
      for (const [action, b] of Object.entries(this.settings.midiGlobal)) {
        if (!bindingMatches(b, e)) continue;
        this.runGlobalAction(action, 'midi');
        return;
      }
    }
    // faders / knobs: CC value (or note velocity, 0 on release) drives level, FX amount or colour
    for (const mc of this.settings.midiControls ?? []) {
      if (!bindingMatches(mc.binding, e)) continue;
      this.setOverlay(mc.cueId, { [mc.param]: e.on || e.type === 'cc' ? midiToFader(e.value) : 0 });
    }
    for (const c of this.scene.cues.values()) {
      if (!bindingMatches(c.midi, e)) continue;
      if (e.on) this.scene.go(c.id, this.projectors, 'midi'); else this.scene.release(c.id);
    }
  }

  /** playback overlay or (cueId null) master: level → master intensity, FX amount / colour → live FX */
  setOverlay(cueId: string | null, patch: Partial<PlaybackOverlay>) {
    if (cueId) { this.scene.setOverlay(cueId, patch, this.projectors); return; }
    // master level and master brightness are the same thing: the master intensity
    const lv = patch.brightness ?? patch.level;
    if (lv !== undefined) this.master = Math.max(0, Math.min(this.settings.masterIntensityLimit, lv));
    if (patch.zoom !== undefined) this.scene.masterOverlay.zoom = Math.max(0, Math.min(1, patch.zoom));
    const m = this.scene.masterOverlay;
    if (patch.fxAmount !== undefined) m.fxAmount = Math.max(0, Math.min(1, patch.fxAmount));
    if (patch.colour !== undefined) m.colour = Math.max(0, Math.min(1, patch.colour));
  }

  runGlobalAction(action: string, origin: string) {
    switch (action) {
      case 'estop': this.emergencyStop(`E-STOP (${origin})`); break;
      case 'blackout': this.blackout = !this.blackout; log('info', 'safety', `Blackout ${this.blackout ? 'ON' : 'OFF'} (${origin})`); break;
      case 'go': case 'next': this.scene.step(1, this.projectors, origin); break;
      case 'prev': this.scene.step(-1, this.projectors, origin); break;
      case 'pause': this.scene.paused = !this.scene.paused; break;
      case 'stopAll': this.scene.stopAll(0); break;
      case 'fadeOut': this.scene.stopAll(this.settings.defaultFadeOutMs); break;
      case 'tap': this.beat.tap(performance.now() / 1000); break;
    }
  }

  setUiSender(fn: ((m: EngineToUi, transfer?: ArrayBuffer[]) => void) | null) {
    this.uiSend = fn;
    this.lastUiBeat = Date.now();
  }

  private emit(m: EngineToUi, transfer?: ArrayBuffer[]) {
    try { this.uiSend?.(m, transfer); } catch { /* UI gone */ }
  }

  // ---------------------------------------------------------------- configuration

  configure(projectors: Projector[], dacConfigs: DacConfig[], settings: AppSettings, presets?: Preset[]) {
    if (presets) this.presets = presets.filter((p) => p.kind === 'effect').sort((a, b) => a.name.localeCompare(b.name));
    this.projectors = projectors;
    this.dacConfigs = new Map(dacConfigs.map((d) => [d.key, d]));
    this.settings = { ...defaultSettings(), ...settings };
    this.master = Math.min(this.master, this.settings.masterIntensityLimit);
    this.idn.enabled = !!this.settings.idnEnabled;
    this.idn.hosts = (this.settings.idnHosts || '').split(/[,\s]+/).map((h) => h.trim()).filter(Boolean);
    this.midi.setInput(this.settings.midiInput || '');
    const bs = this.settings.beat;
    if (bs) {
      const now = performance.now() / 1000;
      if (bs.source !== this.beat.source) { this.beat.source = bs.source; if (bs.source === 'manual') this.beat.setBpm(bs.bpm, now); }
      else if (bs.source === 'manual' && Math.abs(bs.bpm - this.beat.bpm) > 0.01) this.beat.setBpm(bs.bpm, now);
      this.autoGoBeats = Math.max(0, Math.round(bs.autoGoBeats || 0));
    }
    const an = this.settings.artnet;
    this.artnet.configure(!!an?.enabled, an?.universe ?? 0, an?.bindAddress || '0.0.0.0');
    const osc = this.settings.osc;
    this.osc.configure(!!osc?.enabled, osc?.port ?? 8000);
    const dx = this.settings.dmxOut;
    this.dmxOut.configure(!!dx?.enabled, dx?.host ?? '255.255.255.255', dx?.universe ?? 1);
    this.artnet.ignoreOwnUniverse = dx?.enabled ? (dx.universe & 0x7fff) : -1;
    // a changed saved value (settings, or a fader released in the UI) becomes the live value;
    // unchanged saved values leave live moves (dmxFader messages) alone
    for (const f of dx?.faders ?? []) {
      if (this.faderSaved[f.id] !== f.value) this.faderValues[f.id] = f.value;
      this.faderSaved[f.id] = f.value;
    }
    if (this.sim.count !== this.settings.simulatorCount) { this.sim.count = Math.max(0, Math.min(8, this.settings.simulatorCount)); void this.scanDacs(); }
    for (const p of projectors) if (!this.proj.has(p.id)) this.proj.set(p.id, { last: [], emitting: false, fps: 0, frames: 0, pps: 0, beamBlocked: false, safetyEvents: [], lastRender: 0 });
    for (const id of [...this.proj.keys()]) if (!projectors.find((p) => p.id === id)) this.proj.delete(id);
  }

  // ---------------------------------------------------------------- safety

  arm(): { ok: boolean; reason?: string } {
    if (this.estop) return { ok: false, reason: 'Emergency stop is latched – reset it first' };
    const critical = [...this.faults].filter((f) => f.startsWith('CRITICAL'));
    if (critical.length) return { ok: false, reason: critical.join('; ') };
    this.armed = true;
    log('warn', 'safety', 'Output ARMED by operator');
    return { ok: true };
  }

  disarm(reason = 'operator') {
    if (this.armed) log('info', 'safety', `Output disarmed (${reason})`);
    this.armed = false;
    this.testPatternFor = undefined;
    this.aim = null;
  }

  emergencyStop(reason: string) {
    const first = !this.estop;
    this.estop = true;
    this.estopReason = reason;
    this.armed = false;
    this.testPatternFor = undefined;
    this.aim = null;
    this.scene.killAll();
    this.clock.command('pause');
    // stop every device immediately, out of band of the output loops
    for (const rt of this.dacs.values()) {
      rt.forceStop = true;
      rt.shutterOpen = null;
      void rt.dev.stop().catch(() => undefined);
      void rt.dev.setShutter(false).catch(() => undefined);
    }
    if (first) {
      log('error', 'safety', `EMERGENCY STOP: ${reason}`);
      this.emit({ t: 'event', name: 'estop', data: { reason } });
    }
  }

  resetEstop() {
    if (!this.estop) return;
    this.estop = false;
    this.estopReason = null;
    log('warn', 'safety', 'Emergency stop reset by operator – output remains DISARMED');
  }

  private dacEmissionAllowed(rt: DacRuntime): boolean {
    return this.armed && !this.estop && rt.outputPermitted && rt.dev.alive;
  }

  // ---------------------------------------------------------------- DAC management

  async scanDacs() {
    const found: DacDevice[] = [];
    for (const d of this.drivers) {
      try { found.push(...(await d.scan())); } catch (e) { log('error', 'dac', `${d.name} scan failed: ${(e as Error).message}`); }
    }
    const keys = new Set(found.map((d) => d.key));
    for (const dev of found) {
      const rt = this.dacs.get(dev.key);
      if (rt && rt.dev === dev) continue;
      if (rt && rt.dev !== dev) { rt.running = false; }
      const reconnect = this.seenKeys.has(dev.key);
      this.seenKeys.add(dev.key);
      const nrt: DacRuntime = {
        dev, running: true,
        // simulators may emit freely after arming; real DACs reconnecting stay locked until re-enabled
        outputPermitted: !reconnect || dev.simulated,
        shutterOpen: null, state: reconnect && !dev.simulated ? 'locked' : 'idle', lastError: null,
        framesSent: 0, pointsSent: 0, usbErrors: 0, fpsCounter: 0, ppsCounter: 0, fps: 0, pps: 0,
        lastWrite: performance.now(), wasSeenBefore: reconnect, loop: null, forceStop: false,
      };
      this.dacs.set(dev.key, nrt);
      if (reconnect && !dev.simulated) {
        log('warn', 'dac', `DAC "${dev.name}" reconnected – output LOCKED until operator re-enables it`);
        this.emit({ t: 'event', name: 'fault', data: { message: `DAC ${dev.name} reconnected – re-enable required` } });
      } else log('info', 'dac', `DAC available: ${dev.name} (${dev.driver}${dev.simulated ? ', SIMULATED' : ''})`);
      nrt.loop = this.outputLoop(nrt);
    }
    for (const [key, rt] of this.dacs) {
      if (!keys.has(key) || !rt.dev.alive) {
        rt.running = false;
        rt.state = 'disconnected';
        this.dacs.delete(key);
        if (!rt.dev.simulated) {
          log('error', 'dac', `DAC "${rt.dev.name}" DISCONNECTED`);
          this.emit({ t: 'event', name: 'fault', data: { message: `DAC ${rt.dev.name} disconnected` } });
        }
      }
    }
  }

  enableDac(key: string, enabled: boolean) {
    const rt = this.dacs.get(key);
    if (!rt) return;
    rt.outputPermitted = enabled;
    rt.state = enabled ? 'idle' : 'locked';
    log('info', 'dac', `DAC ${rt.dev.name} output ${enabled ? 'enabled' : 'locked'} by operator`);
  }

  async renameDac(key: string, name: string) {
    const rt = this.dacs.get(key);
    if (!rt?.dev.setName) return;
    try { await rt.dev.setName(name); log('info', 'dac', `DAC renamed to "${name}" (reconnect to apply new key)`); } catch (e) { log('error', 'dac', `Rename failed: ${(e as Error).message}`); }
  }

  private projectorsFor(key: string): Projector[] {
    return this.projectors.filter((p) => p.dacKey === key);
  }

  /** Builds the next frame for a DAC. Never throws. */
  private buildFrame(rt: DacRuntime): { points: LaserPoint[]; pps: number; emitting: boolean } {
    const t0 = performance.now();
    // Several projectors on one DAC act as output zones: each is rendered with its own
    // geometry / colour / safety settings and the results are merged into one frame.
    const projs = this.projectorsFor(rt.dev.key).filter((p) => p.enabled);
    const proj = projs[0];
    const allowed = this.dacEmissionAllowed(rt);
    // idle frames still respect the frame-rate cap so the DAC is not flooded with tiny transfers
    if (!proj) return { points: blankFrame(200), pps: 20000, emitting: false };
    const pps = Math.max(rt.dev.minPps, Math.min(rt.dev.maxPps, this.scene.scanRateFor(proj.id, this.projectors) || proj.scanRate || 30000));
    const minPoints = Math.max(20, Math.ceil(pps / Math.max(10, proj.maxFps)));
    const idle = blankFrame(minPoints);
    try {
      const share = Math.floor(rt.dev.maxPoints / projs.length);
      let merged: LaserPoint[] = [];
      let emitting = false;
      for (const pj of projs) {
        const composed = this.composeProjector(pj, share);
        const pr = this.proj.get(pj.id);
        const lit = allowed && !this.blackout && composed.points.some((p) => !p.blank);
        if (pr) { pr.last = composed.points; pr.lastRender = performance.now(); pr.beamBlocked = composed.beamBlocked; pr.safetyEvents = composed.safetyEvents; pr.emitting = lit; }
        emitting ||= lit;
        merged = merged.length ? merged.concat(composed.points) : composed.points;
      }
      if (projs.length > 1) merged = fitPointBudget(merged, rt.dev.maxPoints, minPoints);
      this.tickStats.render = performance.now() - t0;
      if (!allowed || this.blackout) return { points: idle, pps, emitting: false };
      return { points: merged, pps, emitting };
    } catch (e) {
      this.faults.add(`Render error: ${(e as Error).message}`);
      log('error', 'engine', `Frame render failed: ${(e as Error).stack}`);
      return { points: idle, pps, emitting: false };
    }
  }

  // ---------------------------------------------------------------- Art-Net / DMX control

  /** fixtures patched on the Art-Net universe: one global, or one per enabled projector */
  private dmxFixtures(): { key: string; projectorId: string | null; address: number }[] {
    const an = this.settings.artnet;
    if (!an?.enabled) return [];
    const fp = footprint(an.mode);
    if (!an.perProjector) return [{ key: 'global', projectorId: null, address: an.address }];
    return this.projectors.filter((p) => p.enabled).map((p, i) => ({ key: p.id, projectorId: p.id, address: an.address + i * fp })).filter((f) => f.address + fp - 1 <= 512);
  }

  /** 'active' = apply DMX, 'blackout' = output dark, 'off' = ignore DMX */
  private dmxState(): 'active' | 'blackout' | 'off' {
    const an = this.settings.artnet;
    if (!an?.enabled || !this.artnet.lastPacketAt) return 'off';
    const lost = Date.now() - this.artnet.lastPacketAt > an.lossTimeoutMs;
    if (!lost) return 'active';
    return an.lossAction === 'hold' ? 'active' : an.lossAction === 'blackout' ? 'blackout' : 'off';
  }

  private processDmx(dt: number) {
    const an = this.settings.artnet;
    const state = this.dmxState();
    const lost = !!an?.enabled && !!this.artnet.lastPacketAt && Date.now() - this.artnet.lastPacketAt > an.lossTimeoutMs;
    if (lost && !this.dmxLostHandled) {
      this.dmxLostHandled = true;
      log('warn', 'artnet', `Art-Net signal lost (> ${an.lossTimeoutMs} ms) – action: ${an.lossAction}`);
      this.emit({ t: 'event', name: 'fault', data: { message: `Art-Net signal lost – ${an.lossAction}` } });
      if (an.lossAction === 'release') { for (const id of this.dmxCues.values()) this.scene.stopCue(id); this.dmxCues.clear(); this.dmxBlackout = false; }
    }
    if (!lost) this.dmxLostHandled = false;
    if (state !== 'active') return;
    const data = this.artnet.data;
    const fixtures = this.dmxFixtures();
    fixtures.forEach((fx, idx) => {
      const f = decodeFixture(data, fx.address, an.mode);
      const rt = this.dmxRt.get(fx.key) ?? { rotAccum: 0 };
      rt.rotAccum = (rt.rotAccum + dmxRotSpeed(f.rotSpeed) * dt) % 1;
      this.dmxRt.set(fx.key, rt);
      if (an.mode !== 'full' || lost) return;
      const prev = this.dmxPrev.get(fx.key) ?? { slot: 0, bank: 0, control: 'none' as DmxControlAction, speed: -1 };
      // cue slot: fire on change, release on 0
      if (f.slot !== prev.slot || (f.slot > 0 && f.bank !== prev.bank)) {
        const old = this.dmxCues.get(fx.key);
        if (f.slot === 0) { if (old) this.scene.stopCue(old); this.dmxCues.delete(fx.key); }
        else {
          const bank = this.scene.show?.banks[Math.max(1, f.bank) - 1];
          const cueId = bank?.slots[f.slot - 1];
          const cue = cueId ? this.scene.cues.get(cueId) : undefined;
          if (cue) {
            let id = cue.id;
            if (fx.projectorId) {
              // per-projector fixture: run a copy of the cue restricted to that projector
              id = `dmx:${fx.projectorId}:${cue.id}`;
              this.scene.updateCues([{ ...cue, id, projectors: [fx.projectorId], dacKey: null }]);
            }
            this.scene.go(id, this.projectors, 'artnet');
            this.dmxCues.set(fx.key, id);
          }
        }
      }
      // control channel
      const action = dmxControl(f.control);
      if (action !== prev.control) {
        if (prev.control === 'pause') this.scene.paused = false;
        if (prev.control === 'blackout') this.dmxBlackout = false;
        if (action === 'pause') this.scene.paused = true;
        else if (action === 'blackout') this.dmxBlackout = true;
        else if (action === 'stopAll') this.scene.stopAll(this.settings.defaultFadeOutMs);
        else if (action === 'next') this.scene.step(1, this.projectors, 'artnet');
        else if (action === 'prev') this.scene.step(-1, this.projectors, 'artnet');
        else if (action === 'estop' && an.allowEstop) this.emergencyStop('Art-Net control channel E-STOP');
      }
      // playback speed (global / first fixture only), applied on change so the UI can still adjust it
      if (idx === 0 && f.speed !== prev.speed) this.scene.masterSpeed = dmxPlaybackSpeed(f.speed);
      this.dmxPrev.set(fx.key, { slot: f.slot, bank: f.bank, control: action, speed: f.speed });
    });
  }

  private applyDmxTo(proj: Projector, points: LaserPoint[]): LaserPoint[] {
    const state = this.dmxState();
    if (state === 'off') return points;
    if (state === 'blackout' || this.dmxBlackout) return [];
    const an = this.settings.artnet;
    const fx = this.dmxFixtures().find((f) => f.projectorId === null || f.projectorId === proj.id);
    if (!fx) return points;
    const f = decodeFixture(this.artnet.data, fx.address, an.mode);
    const preset: EffectInstance[] | null = f.fx > 0 ? ((this.presets[f.fx - 1]?.data as EffectInstance[]) ?? null) : null;
    return applyDmx(points, f, an.mode, this.scene.liveTime, this.dmxRt.get(fx.key) ?? { rotAccum: 0 }, preset);
  }

  artnetStatus() {
    const an = this.settings.artnet;
    const st = this.artnet.status();
    const state = this.dmxState();
    return {
      ...st,
      enabled: !!an?.enabled,
      mode: an?.mode ?? 'colour',
      universe: an?.universe ?? 0,
      state,
      dmxBlackout: this.dmxBlackout,
      fixtures: this.dmxFixtures().map((f) => ({
        projector: f.projectorId ? this.projectors.find((p) => p.id === f.projectorId)?.name ?? f.projectorId : 'All projectors',
        address: f.address,
        values: rawChannels(this.artnet.data, f.address, an.mode),
      })),
    };
  }

  /** Aiming frame: outlines (output space) + optional masked content, all at capped low power. */
  private composeAim(proj: Projector, maxPoints: number) {
    const a = this.aim!;
    const power = Math.min(this.master, a.power, AIM_MAX_POWER);
    const draftSafety = { ...proj.safety, zones: a.zones, outputArea: a.area };
    const parts: LaserPoint[] = [];
    if (a.content) {
      const c = this.scene.compose(proj, this.projectors, { enabled: this.clock.timelineEnabled, T: this.clock.now() }, false);
      parts.push(...runPipeline(this.applyDmxTo(proj, c.points), { ...proj, safety: draftSafety }, { containsBeams: false, master: power, maxPoints: Math.floor(maxPoints / 2), pps: proj.scanRate || 30000 }).points);
    }
    // outlines are already in output space: identity geometry, no masking (they trace the zone edges)
    const ident = { ...proj, geometry: { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, rotation: 0, invertX: false, invertY: false, swapXY: false, keystoneX: 0, keystoneY: 0, pincushionX: 0, pincushionY: 0 }, safety: { ...draftSafety, zones: [], minLitExtent: 0 } };
    parts.push(...runPipeline(aimFrame(a.area, a.zones), ident, { containsBeams: false, master: power, maxPoints: Math.floor(maxPoints / (a.content ? 2 : 1)), pps: proj.scanRate || 30000 }).points);
    return { points: parts, beamBlocked: false, safetyEvents: [`Aiming mode – ${Math.round(power * 100)} % power`] };
  }

  private composeProjector(proj: Projector, maxPoints = 4095) {
    if (this.aim && this.aim.projectorId === proj.id) return this.composeAim(proj, maxPoints);
    const T = this.clock.now();
    const test = this.testPatternFor !== undefined && (this.testPatternFor === null || this.testPatternFor === proj.id);
    // order: cues/timeline → console (Art-Net) → operator live FX, so the laser operator has the last word
    const c = this.scene.compose(proj, this.projectors, { enabled: this.clock.timelineEnabled, T }, test, false);
    if (!test) {
      c.points = this.applyDmxTo(proj, c.points);
      c.points = this.scene.applyLive(c.points);
    }
    const res = runPipeline(c.points, proj, { containsBeams: false, master: test ? Math.min(this.master, this.testPower) : this.master, maxPoints, pps: proj.scanRate || 30000 });
    const events = res.safetyEvents.slice();
    if (c.beamBlocked) events.push('Beam content blocked (beams not permitted on this projector)');
    for (const e of events) if (!this.safetyEvents.includes(e)) { this.safetyEvents.push(e); if (this.safetyEvents.length > 20) this.safetyEvents.shift(); }
    return { points: res.points, beamBlocked: c.beamBlocked, safetyEvents: events };
  }

  private async outputLoop(rt: DacRuntime) {
    const dev = rt.dev;
    const cfg = () => this.dacConfigs.get(dev.key);
    let lastStat = performance.now();
    while (rt.running && dev.alive) {
      try {
        // E-stop / disarm: make sure the device is stopped and shutter closed
        const allowed = this.dacEmissionAllowed(rt) && !this.blackout;
        const wantShutter = allowed && (cfg()?.useShutter ?? true);
        if (rt.forceStop) { rt.forceStop = false; await dev.stop().catch(() => undefined); }
        if (rt.shutterOpen !== wantShutter) {
          await dev.setShutter(wantShutter).catch((e) => { rt.lastError = `shutter: ${(e as Error).message}`; });
          rt.shutterOpen = wantShutter;
        }
        const ready = await dev.isReady();
        if (!ready) { if (!dev.simulated) await sleep(1); continue; }
        const frame = this.buildFrame(rt);
        await dev.writeFrame(frame.points, frame.pps, { singleFrame: cfg()?.singleFrameMode ?? true });
        rt.framesSent++;
        rt.pointsSent += frame.points.length;
        rt.fpsCounter++;
        rt.ppsCounter += frame.points.length;
        rt.lastWrite = performance.now();
        rt.state = !rt.outputPermitted ? 'locked' : frame.emitting ? 'streaming' : 'blanked';
        rt.lastError = null;
        const now = performance.now();
        if (now - lastStat >= 1000) {
          rt.fps = Math.round((rt.fpsCounter * 1000) / (now - lastStat));
          rt.pps = Math.round((rt.ppsCounter * 1000) / (now - lastStat));
          rt.fpsCounter = 0; rt.ppsCounter = 0; lastStat = now;
          for (const p of this.projectorsFor(dev.key)) { const pr = this.proj.get(p.id); if (pr) { pr.fps = rt.fps; pr.pps = rt.pps; } }
        }
      } catch (e) {
        rt.usbErrors++;
        rt.lastError = (e as Error).message;
        rt.state = 'error';
        if (rt.usbErrors % 20 === 1) log('warn', 'dac', `${dev.name}: output error: ${rt.lastError}`);
        await sleep(5);
      }
    }
    rt.state = 'disconnected';
  }

  /** Preview for projectors without a connected DAC (render-only, never output). */
  private renderUnconnected() {
    const now = performance.now();
    for (const p of this.projectors) {
      if (p.dacKey && this.dacs.has(p.dacKey)) continue;
      const pr = this.proj.get(p.id);
      if (!pr) continue;
      try {
        const c = this.composeProjector(p);
        pr.last = c.points; pr.beamBlocked = c.beamBlocked; pr.safetyEvents = c.safetyEvents; pr.lastRender = now; pr.emitting = false; pr.fps = 0; pr.pps = 0;
      } catch { pr.last = []; }
    }
  }

  // ---------------------------------------------------------------- tick, watchdog, status

  private tick() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    const lag = now - this.lastTick;
    this.lastTick = now;
    this.tickStats.last = lag;
    this.tickStats.max = Math.max(this.tickStats.max * 0.995, lag);
    try {
      this.scene.advance(dt);
      this.processDmx(dt);
      this.beatTick();
      this.clock.tick();
      this.scene.timelineTick(this.clock.now(), this.clock.running);
    } catch (e) {
      log('error', 'engine', `Tick failed: ${(e as Error).message}`);
    }
    // output watchdog: a connected DAC that stops receiving frames while armed is a fault
    for (const rt of this.dacs.values()) {
      if (this.armed && rt.running && now - rt.lastWrite > 1000 && rt.state !== 'error') {
        const msg = `Output stall on ${rt.dev.name}`;
        if (!this.faults.has(msg)) { this.faults.add(msg); log('error', 'watchdog', msg); }
      } else this.faults.delete(`Output stall on ${rt.dev.name}`);
    }
    // main-process watchdog: if the supervisor stops pinging us, fail safe
    if (Date.now() - this.lastMainPing > 4000 && !this.estop) this.emergencyStop('Supervisor (main process) not responding');
    // UI watchdog (optional)
    if (this.settings.blackoutOnUiDisconnect && this.armed && Date.now() - this.lastUiBeat > 3000 && !this.blackout) {
      this.blackout = true;
      log('warn', 'watchdog', 'UI heartbeat lost – blackout engaged');
    }
  }

  mainPing() { this.lastMainPing = Date.now(); }

  private schedulePreview() {
    const run = () => {
      if (this.previewOn && this.uiSend) {
        const frames: PreviewFrame[] = [];
        const transfer: ArrayBuffer[] = [];
        for (const p of this.projectors) {
          const pr = this.proj.get(p.id);
          if (!pr) continue;
          const rt = p.dacKey ? this.dacs.get(p.dacKey) : undefined;
          const data = packPoints(pr.last);
          transfer.push(data.buffer as ArrayBuffer);
          frames.push({ projectorId: p.id, data, emitting: pr.emitting, simulated: !!rt?.dev.simulated, connected: !!rt });
        }
        this.emit({ t: 'preview', frames }, transfer);
      }
      setTimeout(run, this.previewInterval);
    };
    setTimeout(run, this.previewInterval);
  }

  dacInfos(): DacInfo[] {
    return [...this.dacs.values()].map((rt) => ({
      key: rt.dev.key, driver: rt.dev.driver, simulated: rt.dev.simulated, name: rt.dev.name, firmware: rt.dev.firmware,
      connected: rt.dev.alive, state: rt.state, outputPermitted: rt.outputPermitted, lastError: rt.lastError,
      framesSent: rt.framesSent, pointsSent: rt.pointsSent, fps: rt.fps, pps: rt.pps, usbErrors: rt.usbErrors,
      maxPoints: rt.dev.maxPoints, maxPps: rt.dev.maxPps, projectorIds: this.projectorsFor(rt.dev.key).map((p) => p.id), busAddress: rt.dev.busAddress,
    }));
  }

  status(): EngineStatus {
    const T = this.clock.now();
    const projectors: ProjectorStatus[] = this.projectors.map((p) => {
      const pr = this.proj.get(p.id);
      const rt = p.dacKey ? this.dacs.get(p.dacKey) : undefined;
      return {
        id: p.id, name: p.name, dacKey: p.dacKey, connected: !!rt, emitting: !!pr?.emitting,
        points: pr?.last.length ?? 0, fps: pr?.fps ?? 0, pps: pr?.pps ?? 0, beamBlocked: !!pr?.beamBlocked, safetyEvents: pr?.safetyEvents ?? [],
      };
    });
    const live = this.scene.liveStatus();
    if (this.clock.timelineEnabled) live.push(...this.scene.timelineStatus(T));
    return {
      t: 'status',
      ts: Date.now(),
      safety: {
        armed: this.armed, estop: this.estop, estopReason: this.estopReason, blackout: this.blackout,
        faults: [...this.faults], emitting: projectors.some((p) => p.emitting), testPattern: this.testPatternFor !== undefined,
        aim: this.aim ? { projectorId: this.aim.projectorId, power: this.aim.power, content: this.aim.content } : null, events: this.safetyEvents.slice(-8),
      },
      dacs: this.dacInfos(),
      projectors,
      clock: this.clock.status(),
      live,
      paused: this.scene.paused,
      master: this.master,
      overlays: Object.fromEntries(this.scene.overlays),
      masterOverlay: this.scene.masterOverlay,
      masterSpeed: this.scene.masterSpeed,
      showId: this.scene.show?.id ?? null,
      showName: this.scene.show?.name ?? null,
      currentCueId: this.scene.currentCueId,
      midi: this.midi.status(),
      api: this.apiStatus(),
      osc: this.osc.status(),
      dmxOut: { enabled: this.dmxOut.enabled, packets: this.dmxOut.packets, error: this.dmxOut.error, faders: { ...this.faderValues } },
      beat: {
        bpm: Math.round(this.beat.bpm * 10) / 10, beat: this.beat.beatAt(performance.now() / 1000), source: this.beat.source, confidence: this.beat.confidence,
        level: this.beat.level, bass: this.beat.bass, autoGo: this.autoGoBeats,
        lastOnsetAgoMs: this.beat.lastOnsetAt < 0 ? -1 : Math.round(performance.now() - this.beat.lastOnsetAt * 1000),
      },
      artnet: this.artnetStatus(),
      stats: {
        tickMs: +this.tickStats.last.toFixed(2), maxTickMs: +this.tickStats.max.toFixed(2), renderMs: +this.tickStats.render.toFixed(2),
        uptimeSec: Math.round((Date.now() - this.startTime) / 1000), memMb: Math.round(process.memoryUsage().rss / 1048576), apiClients: this.apiClients,
      },
    };
  }

  private sendStatus() {
    if (this.uiSend) this.emit(this.status());
  }

  // ---------------------------------------------------------------- command handling

  handle(m: UiToEngine, origin: 'ui' | 'api' = 'ui') {
    switch (m.t) {
      case 'hello': this.emit({ t: 'log', entries: recentLog() }); this.emit(this.status()); break;
      case 'heartbeat': this.lastUiBeat = Date.now(); break;
      case 'arm': {
        if (origin !== 'ui') return; // remote control may never arm lasers
        const r = this.arm();
        if (!r.ok) this.emit({ t: 'event', name: 'fault', data: { message: `Cannot arm: ${r.reason}` } });
        break;
      }
      case 'disarm': this.disarm(origin); break;
      case 'estop': this.emergencyStop(m.reason || origin); break;
      case 'resetEstop': if (origin === 'ui') this.resetEstop(); break;
      case 'blackout': this.blackout = m.on; log('info', 'safety', `Blackout ${m.on ? 'ON' : 'OFF'} (${origin})`); break;
      case 'master': this.master = Math.max(0, Math.min(this.settings.masterIntensityLimit, m.intensity)); break;
      case 'masterSpeed': this.scene.masterSpeed = Math.max(0, Math.min(4, m.speed)); break;
      case 'enableDac': if (origin === 'ui') this.enableDac(m.key, m.enabled); break;
      case 'loadShow':
        this.scene.loadShow(m.show, m.cues);
        this.clock.setConfig(m.show.timecode);
        break;
      case 'updateCues': this.scene.updateCues(m.cues); break;
      case 'removeCue': this.scene.removeCue(m.id); break;
      case 'cueGo': this.scene.go(m.cueId, this.projectors, m.source ?? origin); break;
      case 'cueStop': this.scene.stopCue(m.cueId, m.fadeMs); break;
      case 'cueRelease': this.scene.release(m.cueId); break;
      case 'seqStep': this.scene.step(m.dir, this.projectors, origin); break;
      case 'beatTap': this.beat.tap(performance.now() / 1000); break;
      case 'dmxFader': this.faderValues[m.id] = Math.max(0, Math.min(255, Math.round(m.value))); break;
      case 'beatSet': this.beat.setBpm(m.bpm, performance.now() / 1000); break;
      case 'beatResync': this.beat.resync(performance.now() / 1000); break;
      case 'beatNudge': this.beat.nudge(m.beats, performance.now() / 1000); break;
      case 'beatAutoGo': this.autoGoBeats = Math.max(0, Math.round(m.every)); break;
      case 'audioOnset': if (this.beat.source === 'audio') this.beat.onset(performance.now() / 1000); break;
      case 'audioLevel': this.beat.level = Math.max(0, Math.min(1, m.level)); this.beat.bass = Math.max(0, Math.min(1, m.bass)); break;
      case 'setSequence': this.scene.sequence = m.ids.slice(); break;
      case 'stopAll': this.scene.stopAll(m.fadeMs ?? 0); break;
      case 'pause': this.scene.paused = true; break;
      case 'resume': this.scene.paused = false; break;
      case 'liveFx': this.scene.liveFx = m.effects; break;
      case 'overlay': this.setOverlay(m.cueId, m.patch); break;
      case 'overlayClear': this.scene.clearOverlay(m.cueId); break;
      case 'testPattern':
        if (origin !== 'ui') return;
        if (m.on && !this.armed) { this.emit({ t: 'event', name: 'fault', data: { message: 'Arm output before using the test pattern' } }); return; }
        this.testPatternFor = m.on ? m.projectorId : undefined;
        this.testPower = m.on ? Math.max(0.005, Math.min(1, m.power ?? 1)) : 1;
        this.scene.testPatternName = m.on && m.pattern ? m.pattern : 'testpattern';
        break;
      case 'aim':
        if (origin !== 'ui') return;
        if (!m.on) { if (this.aim?.projectorId === m.projectorId) { this.aim = null; log('info', 'safety', 'Aiming mode off'); } break; }
        if (!this.armed) { this.emit({ t: 'event', name: 'fault', data: { message: 'Arm output before using aiming mode' } }); return; }
        if (!this.aim) log('warn', 'safety', `Aiming mode on (${Math.round(Math.min(m.power ?? 0.05, AIM_MAX_POWER) * 100)} % power)`);
        this.aim = {
          projectorId: m.projectorId,
          power: Math.max(0.005, Math.min(AIM_MAX_POWER, m.power ?? 0.05)),
          content: !!m.content,
          zones: m.zones ?? this.projectors.find((x) => x.id === m.projectorId)?.safety.zones ?? [],
          area: m.area ?? this.projectors.find((x) => x.id === m.projectorId)?.safety.outputArea ?? { x1: -1, y1: -1, x2: 1, y2: 1 },
        };
        break;
      case 'clock':
        this.clock.command(m.cmd, m.time);
        if (m.cmd === 'seek' || m.cmd === 'stop') this.scene.resetTimelineCursor();
        break;
      case 'clockConfig': this.clock.setConfig(m.config); break;
      case 'clockSync': this.clock.sync(m.source, m.time, m.playing); break;
      case 'timelineEnable': this.clock.timelineEnabled = m.on; break;
      case 'subscribePreview': this.previewOn = m.on; this.previewInterval = Math.round(1000 / Math.max(5, Math.min(60, m.fps ?? 30))); break;
      case 'scanDacs': void this.scanDacs(); break;
      case 'renameDac': if (origin === 'ui') void this.renameDac(m.key, m.name); break;
      case 'assetChanged': this.assets.invalidate(m.id); break;
      case 'getLog': this.emit({ t: 'log', entries: recentLog() }); break;
    }
  }

  async shutdown() {
    log('info', 'engine', 'Safe shutdown: blanking and closing all DACs');
    this.armed = false;
    this.scene.killAll();
    for (const t of this.timers) clearInterval(t);
    this.midi.stop();
    this.artnet.stop();
    this.osc.stop();
    this.dmxOut.stop();
    const devs = [...this.dacs.values()];
    for (const rt of devs) rt.running = false;
    await Promise.all(devs.map(async (rt) => {
      try { await Promise.race([rt.loop, sleep(400)]); } catch { /* ignore */ }
      try { await rt.dev.stop(); await rt.dev.setShutter(false); await rt.dev.close(); } catch { /* ignore */ }
    }));
    this.idn.close();
  }
}
