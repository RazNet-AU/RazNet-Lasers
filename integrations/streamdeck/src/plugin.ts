// RazNet Laser Studio – Elgato Stream Deck plugin (SDK v2, Node.js runtime).
//
// Talks to the Stream Deck application over its WebSocket (registration protocol) and to
// RazNet Laser Studio over the local remote-control API (HTTP + status WebSocket on
// 127.0.0.1). Buttons show live state: active cues light up, blackout / pause / E-STOP
// reflect the engine state. For safety the API cannot arm output – neither can this plugin.

import WebSocket from 'ws';

type Settings = Record<string, string | number | undefined>;
interface Ctx { action: string; settings: Settings }

const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, '')] = process.argv[i + 1];

const PREFIX = 'net.raznet.laserstudio.';
const contexts = new Map<string, Ctx>();
let global: { host: string; port: number } = { host: '127.0.0.1', port: 7920 };
let sd: WebSocket | null = null;
let status: { safety?: { blackout: boolean; estop: boolean }; paused?: boolean; live?: { cueId: string; source: string; state: string }[]; showName?: string } | null = null;
let apiWs: WebSocket | null = null;
let apiConnected = false;

const send = (o: unknown) => { if (sd?.readyState === WebSocket.OPEN) sd.send(JSON.stringify(o)); };
const base = () => `http://${global.host}:${global.port}/api`;

async function api(path: string): Promise<boolean> {
  try {
    const r = await fetch(base() + path, { method: 'POST' });
    return r.ok;
  } catch {
    return false;
  }
}

function setState(ctx: string, state: 0 | 1) { send({ event: 'setState', context: ctx, payload: { state } }); }
function setTitle(ctx: string, title: string) { send({ event: 'setTitle', context: ctx, payload: { title, target: 0 } }); }

function refreshButtons() {
  for (const [ctx, c] of contexts) {
    const kind = c.action.slice(PREFIX.length);
    if (kind === 'cue') {
      const id = String(c.settings.cueId ?? '');
      const on = !!status?.live?.some((l) => l.cueId === id && l.source === 'live' && l.state !== 'out');
      setState(ctx, on ? 1 : 0);
    } else if (kind === 'blackout') setState(ctx, status?.safety?.blackout ? 1 : 0);
    else if (kind === 'pause') setState(ctx, status?.paused ? 1 : 0);
    else if (kind === 'estop') setState(ctx, status?.safety?.estop ? 1 : 0);
  }
}

function connectApi() {
  try { apiWs?.terminate(); } catch { /* ignore */ }
  const ws = new WebSocket(`ws://${global.host}:${global.port}/ws`);
  apiWs = ws;
  ws.on('open', () => { apiConnected = true; });
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(String(raw));
      if (m.t === 'status') { status = m; refreshButtons(); }
    } catch { /* ignore */ }
  });
  ws.on('close', () => { apiConnected = false; if (apiWs === ws) setTimeout(connectApi, 2000); });
  ws.on('error', () => undefined);
}

async function onKeyDown(ctx: string, c: Ctx) {
  const kind = c.action.slice(PREFIX.length);
  const s = c.settings;
  let ok = true;
  switch (kind) {
    case 'cue': {
      const id = String(s.cueId ?? '');
      if (!id) { send({ event: 'showAlert', context: ctx }); return; }
      const mode = String(s.mode ?? 'go');
      const active = !!status?.live?.some((l) => l.cueId === id && l.source === 'live' && l.state !== 'out');
      ok = await api(`/cue/${encodeURIComponent(id)}/${mode === 'toggle' && active ? 'stop' : mode === 'stop' ? 'stop' : 'go'}`);
      break;
    }
    case 'bank': ok = await api(`/bank/${Number(s.bank ?? 1)}/${Number(s.slot ?? 1)}/go`); break;
    case 'go': ok = await api('/next'); break;
    case 'prev': ok = await api('/prev'); break;
    case 'blackout': ok = await api(`/blackout/${status?.safety?.blackout ? 'off' : 'on'}`); break;
    case 'pause': ok = await api(status?.paused ? '/resume' : '/pause'); break;
    case 'stopall': ok = await api(`/stopall?fade=${Number(s.fade ?? 0)}`); break;
    case 'estop': ok = await api('/estop'); break;
    case 'timeline': ok = await api(`/timeline/${String(s.cmd ?? 'play')}`); break;
  }
  if (!ok) send({ event: 'showAlert', context: ctx });
}

async function onKeyUp(c: Ctx) {
  if (c.action === PREFIX + 'cue' && String(c.settings.mode ?? 'go') === 'flash' && c.settings.cueId) {
    await api(`/cue/${encodeURIComponent(String(c.settings.cueId))}/release`);
  }
}

function start() {
  sd = new WebSocket(`ws://127.0.0.1:${args.port}`);
  sd.on('open', () => {
    send({ event: args.registerEvent, uuid: args.pluginUUID });
    send({ event: 'getGlobalSettings', context: args.pluginUUID });
  });
  sd.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    const ctx: string = m.context;
    switch (m.event) {
      case 'didReceiveGlobalSettings': {
        const g = m.payload?.settings ?? {};
        global = { host: g.host || '127.0.0.1', port: Number(g.port) || 7920 };
        connectApi();
        break;
      }
      case 'willAppear':
      case 'didReceiveSettings':
        contexts.set(ctx, { action: m.action, settings: m.payload?.settings ?? {} });
        if (m.action === PREFIX + 'cue' && m.payload?.settings?.label) setTitle(ctx, String(m.payload.settings.label));
        refreshButtons();
        break;
      case 'willDisappear': contexts.delete(ctx); break;
      case 'keyDown': { const c = contexts.get(ctx) ?? { action: m.action, settings: m.payload?.settings ?? {} }; void onKeyDown(ctx, c); break; }
      case 'keyUp': { const c = contexts.get(ctx); if (c) void onKeyUp(c); break; }
      case 'sendToPlugin':
        if (m.payload?.request === 'status') send({ event: 'sendToPropertyInspector', action: m.action, context: ctx, payload: { apiConnected, show: status?.showName ?? null, base: base() } });
        break;
    }
  });
  sd.on('close', () => process.exit(0));
}

start();
