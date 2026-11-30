import type { ArtnetSettings } from '../../shared/types';
import { DMX_COLOUR_CHANNELS, DMX_FULL_CHANNELS, footprint } from '../../shared/dmx';
import { useApp } from '../lib/store';
import { useEngineStatus } from '../lib/engine';
import { Check, Field, NumberInput, Select } from './ui';

export function ArtnetPanel() {
  const { settings, saveSettings, projectors } = useApp();
  const st = useEngineStatus();
  const an = settings.artnet;
  const a = st?.artnet;
  const set = (p: Partial<ArtnetSettings>) => saveSettings({ artnet: { ...an, ...p } });
  const net = (an.universe >> 8) & 0x7f, sub = (an.universe >> 4) & 0x0f, uni = an.universe & 0x0f;
  const setPA = (n: number, s: number, u: number) => set({ universe: ((n & 0x7f) << 8) | ((s & 0x0f) << 4) | (u & 0x0f) });
  const chans = an.mode === 'full' ? DMX_FULL_CHANNELS : DMX_COLOUR_CHANNELS;
  const fp = footprint(an.mode);
  const nFix = an.perProjector ? projectors.filter((p) => p.enabled).length : 1;
  const overflow = an.address + nFix * fp - 1 > 512;
  return (
    <div className="col">
      <Check label={<b>Enable Art-Net input (UDP 6454)</b>} checked={an.enabled} onChange={(enabled) => set({ enabled })} />
      <div className="fields">
        <Field label="Mode">
          <Select value={an.mode} onChange={(mode) => set({ mode })} options={[{ value: 'colour', label: 'Colour pull – 5 ch' }, { value: 'full', label: 'Full control – 16 ch' }]} />
        </Field>
        <Field label="Net (0-127)"><NumberInput value={net} min={0} max={127} step={1} onChange={(v) => setPA(v, sub, uni)} /></Field>
        <Field label="Subnet (0-15)"><NumberInput value={sub} min={0} max={15} step={1} onChange={(v) => setPA(net, v, uni)} /></Field>
        <Field label="Universe (0-15)"><NumberInput value={uni} min={0} max={15} step={1} onChange={(v) => setPA(net, sub, v)} /></Field>
        <Field label="DMX start address"><NumberInput value={an.address} min={1} max={512} step={1} onChange={(address) => set({ address: Math.round(address) })} /></Field>
        <Field label="Signal-loss timeout (ms)"><NumberInput value={an.lossTimeoutMs} min={200} max={60000} step={100} onChange={(lossTimeoutMs) => set({ lossTimeoutMs })} /></Field>
        <Field label="On signal loss">
          <Select value={an.lossAction} onChange={(lossAction) => set({ lossAction })} options={[{ value: 'hold', label: 'Hold last values' }, { value: 'release', label: 'Release (ignore DMX, stop DMX cues)' }, { value: 'blackout', label: 'Blackout' }]} />
        </Field>
        <Field label="Bind address"><input type="text" value={an.bindAddress} onChange={(e) => set({ bindAddress: e.target.value || '0.0.0.0' })} /></Field>
      </div>
      <div className="row">
        <Check label="One fixture per projector (consecutive addresses)" checked={an.perProjector} onChange={(perProjector) => set({ perProjector })} />
        <Check label="Allow E-STOP from the control channel (250-255)" checked={an.allowEstop} onChange={(allowEstop) => set({ allowEstop })} />
      </div>
      <div className="muted small">Universe {an.universe} (15-bit port address {net}:{sub}:{uni}) · {fp} channels per fixture · {nFix} fixture(s) · patch {an.address}–{an.address + nFix * fp - 1}{overflow && <span className="danger-text"> – exceeds 512, some projectors are not patched</span>}</div>
      <div className="banner info small"><span>Art-Net can control colour, intensity, cues and movement, but it can <b>never arm laser output</b>. Output still needs the operator to arm it, and all projector safety limits apply after DMX. Dimmer (ch 1) at 0 means dark, as on any fixture.</span></div>

      <div className="panel" style={{ background: 'var(--panel2)' }}>
        <h3>Status <span className="grow" />
          {!an.enabled ? <span className="badge">disabled</span> : a?.error ? <span className="badge danger">error</span> : a?.state === 'active' && a.lastPacketAgoMs >= 0 && a.lastPacketAgoMs < an.lossTimeoutMs ? <span className="badge ok">receiving</span> : a?.state === 'blackout' ? <span className="badge danger">signal lost – blackout</span> : a?.packets ? <span className="badge warn">signal lost</span> : <span className="badge warn">waiting for data</span>}
        </h3>
        <div className="kv small">
          <span>Socket</span><span>{a?.error ?? (a?.listening ? 'listening on UDP 6454' : 'not listening')}</span>
          <span>Packets (this universe)</span><span>{a?.packets ?? 0}{a && a.lastPacketAgoMs >= 0 ? ` · last ${a.lastPacketAgoMs} ms ago` : ''}</span>
          <span>Sources</span><span>{a?.sources.join(', ') || '–'}</span>
          <span>ArtPoll replies</span><span>{a?.polls ?? 0} (console discovery)</span>
          <span>DMX blackout (ch 16)</span><span>{a?.dmxBlackout ? 'ON' : 'off'}</span>
        </div>
        {a?.fixtures.map((f) => (
          <div key={f.projector + f.address} style={{ marginTop: 10 }}>
            <div className="small"><b>{f.projector}</b> <span className="muted">@ {f.address}</span></div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${f.values.length}, 1fr)`, gap: 3, marginTop: 4 }}>
              {f.values.map((v, i) => (
                <div key={i} title={`${chans[i]?.name}: ${v}`} style={{ textAlign: 'center' }}>
                  <div style={{ height: 50, background: '#0e1118', borderRadius: 3, position: 'relative', overflow: 'hidden' }}>
                    <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${(v / 255) * 100}%`, background: i === 1 ? '#e33' : i === 2 ? '#3d3' : i === 3 ? '#38f' : 'var(--accent)' }} />
                  </div>
                  <div className="mono" style={{ fontSize: 10 }}>{v}</div>
                  <div className="dim" style={{ fontSize: 9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{chans[i]?.name}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="panel" style={{ background: 'var(--panel2)' }}>
        <h3>DMX personality – {an.mode === 'full' ? 'full control (16 ch)' : 'colour pull (5 ch)'}</h3>
        <table className="tbl"><thead><tr><th>Ch</th><th>Function</th><th>Values</th></tr></thead><tbody>
          {chans.map((c) => <tr key={c.ch}><td className="mono">{c.ch}</td><td>{c.name}</td><td className="small">{c.ranges}</td></tr>)}
        </tbody></table>
      </div>
    </div>
  );
}
