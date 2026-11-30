// UI view of external timecode inputs. MTC is decoded natively in the engine; LTC input
// (and LTC output) run in the media host. This module only exposes their state.

import type { TimecodeFps } from '../../shared/types';
import type { Tc } from '../../shared/timecode';
import { engine } from './engine';
import { mediaState, onMediaState, setLtcInput } from './audio';

export interface TcInputView { tc: Tc | null; fps: TimecodeFps | number | null; receiving: boolean; level: number; error: string | null; detail: string }

export function onTcInput(fn: () => void) {
  const a = onMediaState(fn);
  const b = engine.subscribeStatus(fn);
  return () => { a(); b(); };
}

export function mtcView(): TcInputView {
  const m = engine.status?.midi;
  const mtc = m?.mtc;
  return {
    tc: mtc?.tc ?? null,
    fps: mtc?.fps ?? null,
    receiving: !!mtc && mtc.ageMs < 300,
    level: 0,
    error: m && !m.available ? m.error : null,
    detail: mtc ? `from ${mtc.port}` : m?.open.length ? `listening on ${m.open.length} input(s)` : 'no MIDI inputs',
  };
}

export function ltcView(): TcInputView & { running: boolean; out: { running: boolean; error: string | null }; channels: number; levels: number[]; device: string } {
  const s = mediaState();
  const l = s?.ltcIn;
  return {
    tc: l?.tc ?? null,
    fps: l?.fps ?? null,
    receiving: !!l && l.ageMs >= 0 && l.ageMs < 300,
    level: l?.level ?? 0,
    error: l?.error ?? null,
    detail: s ? '' : 'media host not running',
    running: !!l?.running,
    out: { running: !!s?.ltcOut.running, error: s?.ltcOut.error ?? null },
    channels: l?.channels ?? 0,
    levels: l?.levels ?? [],
    device: l?.device ?? '',
  };
}

export function startLtc() { setLtcInput(true); }
export function stopLtc() { setLtcInput(false); }

let labelsUnlocked = false;

/** Lists audio devices. Windows only reveals device names after audio permission was granted
 * once, so if names are blank we open (and immediately close) an input to unlock them. */
export async function listAudioDevices(kind: 'audioinput' | 'audiooutput', unlockLabels = true): Promise<MediaDeviceInfo[]> {
  try {
    let devs = await navigator.mediaDevices.enumerateDevices();
    if (unlockLabels && !labelsUnlocked && devs.some((d) => d.kind === kind && !d.label)) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
        labelsUnlocked = true;
        devs = await navigator.mediaDevices.enumerateDevices();
      } catch { /* permission refused – keep generic names */ }
    }
    // drop the virtual "default"/"communications" aliases; they duplicate a real device
    return devs.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications');
  } catch { return []; }
}
