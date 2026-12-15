import { useMemo } from 'react';
import qrcode from 'qrcode-generator';
import { useApp } from '../lib/store';
import { useEngineStatus } from '../lib/engine';
import { Check, Field, NumberInput, confirmDialog } from './ui';

function newPin(): string {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, '0');
}

function Qr(props: { text: string; size?: number }) {
  const src = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(props.text);
    qr.make();
    return qr.createDataURL(6, 2);
  }, [props.text]);
  return <img src={src} width={props.size ?? 170} height={props.size ?? 170} style={{ imageRendering: 'pixelated', background: '#fff', borderRadius: 6 }} alt="" />;
}

export function RemoteSettings() {
  const { settings, saveSettings } = useApp();
  const st = useEngineStatus();
  const api = st?.api;
  const lanUrls = api?.lan ? api.urls : [];
  return (
    <div className="col">
      <Check label="Enable remote control (HTTP + WebSocket API, Stream Deck plugin, phone remote)" checked={settings.apiEnabled} onChange={(apiEnabled) => saveSettings({ apiEnabled })} />
      <Field label="Port"><NumberInput value={settings.apiPort} min={1024} max={65535} step={1} onChange={(apiPort) => saveSettings({ apiPort: Math.round(apiPort) })} /></Field>
      <Check label={<b>Allow phones & tablets on the network (PIN protected)</b>} checked={settings.apiLan} onChange={async (apiLan) => {
        if (apiLan && !(await confirmDialog('Allow network access?', <div>Devices on your network can open the RazNet remote after entering the PIN. They can fire cues, change master / speed, blackout and E-STOP – never arm output. Use a private show network, not public Wi-Fi.</div>, { okLabel: 'Allow' }))) return;
        saveSettings({ apiLan, apiPin: settings.apiPin || newPin(), apiEnabled: apiLan ? true : settings.apiEnabled });
      }} />
      {settings.apiLan && (
        <div className="panel" style={{ background: 'var(--panel2)' }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 18 }}>
            {lanUrls[0] && <Qr text={`${lanUrls[0]}?pin=${settings.apiPin}`} />}
            <div className="col">
              <div className="muted small">PIN</div>
              <div className="tc-mid" style={{ letterSpacing: 6 }}>{settings.apiPin}</div>
              <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => saveSettings({ apiPin: newPin() })}>New PIN (disconnects remotes)</button>
              <div className="muted small" style={{ marginTop: 8 }}>Open on a phone or tablet on the same network:</div>
              {lanUrls.length ? lanUrls.map((u) => <span key={u} className="mono">{u}</span>) : <span className="warn-text small">{settings.apiEnabled ? 'Starting… (no network address found yet)' : 'Remote control is disabled.'}</span>}
              <div className="muted small" style={{ marginTop: 6 }}>Scan the QR code to open the remote with the PIN filled in. Allow RazNet through the Windows firewall (private networks) when asked. {api && api.failedAuth > 0 ? `${api.failedAuth} rejected attempt(s) with a wrong PIN.` : ''}</div>
            </div>
          </div>
        </div>
      )}
      <div className="banner info small"><span>Remote clients can trigger cues, transport, master / speed, tempo, blackout and E-STOP. They can <b>never arm output</b>, reset an E-stop or enable DACs. Requests from this computer need no PIN.</span></div>
      <pre className="log" style={{ maxHeight: 240 }}>{`Phone / tablet remote:  http://<this computer>:${settings.apiPort}/
GET  /api/status   /api/show   /api/cues
POST /api/cue/<cueId>/go      (also /stop, /release)
POST /api/bank/<bank#>/<slot#>/go
POST /api/next   /api/prev   /api/pause   /api/resume   /api/tap
POST /api/stopall?fade=1000
POST /api/blackout/on        /api/blackout/off
POST /api/estop
POST /api/timeline/play|pause|stop
WS   ws://<host>:${settings.apiPort}/ws   (status stream; send {"t":"cueGo","cueId":"…"})
From another device add ?pin=<PIN> (or the x-raznet-pin header).

Stream Deck: install release/net.raznet.laserstudio.streamDeckPlugin, or use
Bitfocus Companion's "Generic HTTP" module with the URLs above.`}</pre>
    </div>
  );
}
