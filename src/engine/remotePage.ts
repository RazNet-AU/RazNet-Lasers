// Phone / tablet remote: a self-contained page served by the engine's remote-control server.
// Talks to /ws (PIN-protected on the network). It can fire cues and transport, set master,
// speed and tempo, blackout and E-STOP – it can never arm output.

export const REMOTE_PAGE = String.raw`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#0b0d12">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>RazNet Remote</title>
<style>
:root{--bg:#0b0d12;--panel:#161a23;--line:#2a3142;--text:#e6e9f0;--muted:#8a93a8;--accent:#2e7dff;--warn:#f5a524;--danger:#ff3b3b;--ok:#1fc16b}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
html,body{margin:0;height:100%;background:var(--bg);color:var(--text);font:15px/1.3 -apple-system,"Segoe UI",Roboto,sans-serif;user-select:none;-webkit-user-select:none}
body{display:flex;flex-direction:column;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
header{display:flex;gap:8px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--line)}
.pill{padding:6px 10px;border-radius:8px;font-weight:800;font-size:12px;letter-spacing:.8px;border:1px solid var(--line);background:var(--panel)}
.pill.armed{background:#5b3a00;border-color:var(--warn)}.pill.emitting{background:#7a0f0f;border-color:var(--danger)}.pill.estop{background:#c81e1e;border-color:#ff8080}.pill.off{background:#3a2a50}
.name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:13px}
button{font:inherit;color:inherit;border:1px solid var(--line);background:var(--panel);border-radius:12px;min-height:48px;padding:6px 10px;font-weight:700}
button:active{transform:scale(.97);filter:brightness(1.3)}
.tap{min-width:84px}
.banks{display:flex;gap:6px;overflow-x:auto;padding:8px 10px;scrollbar-width:none}
.banks button{white-space:nowrap;min-height:40px;font-size:14px}.banks button.on{background:#1a3a6e;border-color:var(--accent)}
.grid{flex:1;display:grid;gap:8px;padding:0 10px 8px;min-height:0;overflow:auto;align-content:start}
.cue{position:relative;min-height:74px;border-width:3px;text-align:left;display:flex;align-items:flex-end;padding:8px;font-size:14px;line-height:1.15;overflow:hidden}
.cue.active{box-shadow:0 0 0 2px #fff,0 0 18px rgba(255,255,255,.35)}
.cue .bar{position:absolute;left:0;bottom:0;height:5px}
.cue .mode{position:absolute;top:4px;right:6px;font-size:10px;opacity:.8;text-transform:uppercase}
.empty{border:2px dashed var(--line);border-radius:12px;min-height:74px;opacity:.4}
.faders{display:grid;grid-template-columns:auto 1fr auto;gap:6px 10px;align-items:center;padding:6px 12px;border-top:1px solid var(--line)}
.faders label{color:var(--muted);font-size:12px;text-transform:uppercase}
input[type=range]{width:100%;height:36px;accent-color:var(--accent)}
.transport{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:8px 10px}
.transport .go{background:var(--accent);border-color:var(--accent);color:#fff}
.transport .warn{background:#3a2a0a;border-color:#8a6213;color:#ffd27a}
.estop{grid-column:span 2;background:radial-gradient(circle at 40% 35%,#ff5a5a,#b10f0f);border:3px solid #ffb3b3;color:#fff;font-weight:900;letter-spacing:2px;font-size:18px;min-height:56px}
#login{position:fixed;inset:0;background:var(--bg);display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px}
#login input{font-size:28px;text-align:center;width:180px;padding:10px;border-radius:10px;border:1px solid var(--line);background:#0e1118;color:var(--text);letter-spacing:6px}
.msg{color:var(--muted);font-size:13px;text-align:center;max-width:320px}
#conn{position:fixed;left:50%;top:60px;transform:translateX(-50%);background:#3a1214;border:1px solid #7a2328;color:#ffb4b4;padding:6px 12px;border-radius:8px;font-size:13px;display:none}
</style></head>
<body>
<header>
  <span id="pill" class="pill off">CONNECTING</span>
  <span id="show" class="name"></span>
  <button id="tap" class="tap">TAP <span id="bpm"></span></button>
</header>
<div id="banks" class="banks"></div>
<div id="grid" class="grid"></div>
<div class="faders">
  <label>Master</label><input id="master" type="range" min="0" max="1" step="0.01"><span id="masterv">–</span>
  <label>Speed</label><input id="speed" type="range" min="0" max="3" step="0.05"><span id="speedv">–</span>
</div>
<div class="transport">
  <button class="go" data-cmd="go">GO ▶</button>
  <button data-cmd="prev">◀ PREV</button>
  <button data-cmd="next">NEXT ▶</button>
  <button id="pause" data-cmd="pause">PAUSE</button>
  <button data-cmd="fade">FADE</button>
  <button data-cmd="stop">STOP</button>
  <button id="blackout" data-cmd="blackout">BLACKOUT</button>
  <button class="estop" data-cmd="estop">E-STOP</button>
</div>
<div id="conn">Reconnecting…</div>
<div id="login">
  <div style="font-size:20px;font-weight:800">RazNet Remote</div>
  <div class="msg">Enter the PIN shown in RazNet Laser Studio under Settings → Remote control.</div>
  <input id="pin" inputmode="numeric" autocomplete="off" maxlength="12">
  <button id="pinok" style="min-width:180px">Connect</button>
  <div id="pinmsg" class="msg"></div>
</div>
<script>
(function(){
  var qs = new URLSearchParams(location.search);
  var pin = qs.get('pin') || localStorage.getItem('raznet_pin') || '';
  if (qs.get('pin')) { localStorage.setItem('raznet_pin', qs.get('pin')); history.replaceState(null, '', location.pathname); }
  var ws = null, status = null, show = null, bank = +(localStorage.getItem('raznet_bank') || 0), retry = 0, failed = false;
  var $ = function(id){ return document.getElementById(id); };
  function send(m){ if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
  function showLogin(text){ $('login').style.display = 'flex'; $('pinmsg').textContent = text || ''; $('pin').focus(); }
  $('pinok').onclick = function(){ pin = $('pin').value.trim(); localStorage.setItem('raznet_pin', pin); $('login').style.display = 'none'; failed = false; connect(); };
  function connect(){
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?pin=' + encodeURIComponent(pin);
    ws = new WebSocket(url);
    var opened = false;
    ws.onopen = function(){ opened = true; retry = 0; $('conn').style.display = 'none'; };
    ws.onmessage = function(e){ var m = JSON.parse(e.data); if (m.t === 'status') { status = m; renderStatus(); } else if (m.t === 'show') { show = m; renderShow(); } };
    ws.onclose = function(){
      if (!opened && !failed) {
        // a refused upgrade means a missing / wrong PIN when the page is not on this computer
        fetch('/api/status' + (pin ? '?pin=' + encodeURIComponent(pin) : '')).then(function(r){ if (r.status === 401) { failed = true; showLogin(pin ? 'Wrong PIN' : ''); } else later(); }).catch(later);
        return;
      }
      later();
    };
  }
  function later(){ if (failed) return; $('conn').style.display = 'block'; setTimeout(connect, Math.min(5000, 500 * ++retry)); }
  function renderShow(){
    $('show').textContent = show && show.name ? show.name : 'No show';
    var b = $('banks'); b.innerHTML = '';
    if (!show || !show.banks.length) { $('grid').innerHTML = ''; return; }
    if (bank >= show.banks.length) bank = 0;
    show.banks.forEach(function(bk, i){ var el = document.createElement('button'); el.textContent = bk.name; if (i === bank) el.className = 'on'; el.onclick = function(){ bank = i; localStorage.setItem('raznet_bank', i); renderShow(); }; b.appendChild(el); });
    var bk = show.banks[bank], g = $('grid');
    var cols = Math.min(bk.cols, window.innerWidth < 500 ? 3 : bk.cols);
    g.style.gridTemplateColumns = 'repeat(' + cols + ',1fr)';
    g.innerHTML = '';
    bk.slots.forEach(function(c){
      if (!c) { var e = document.createElement('div'); e.className = 'empty'; g.appendChild(e); return; }
      var el = document.createElement('button'); el.className = 'cue'; el.dataset.id = c.id;
      el.style.borderColor = c.color; el.style.background = 'linear-gradient(160deg,' + c.color + '66,#10131b 75%)';
      el.innerHTML = '<span></span>' + (c.mode !== 'go' ? '<span class="mode">' + c.mode + '</span>' : '') + '<div class="bar"></div>';
      el.firstChild.textContent = c.name;
      el.onpointerdown = function(ev){ ev.preventDefault(); send({ t: 'cueGo', cueId: c.id, source: 'remote' }); if (navigator.vibrate) navigator.vibrate(15); };
      el.onpointerup = el.onpointercancel = function(){ if (c.mode === 'flash') send({ t: 'cueRelease', cueId: c.id }); };
      g.appendChild(el);
    });
    renderStatus();
  }
  function renderStatus(){
    if (!status) return;
    var s = status.safety, p = $('pill');
    if (s.estop) { p.className = 'pill estop'; p.textContent = 'E-STOP'; }
    else if (s.emitting) { p.className = 'pill emitting'; p.textContent = 'EMITTING'; }
    else if (s.armed) { p.className = 'pill armed'; p.textContent = s.blackout ? 'ARMED · BO' : 'ARMED'; }
    else { p.className = 'pill'; p.textContent = 'DISARMED'; }
    $('bpm').textContent = Math.round(status.beat.bpm);
    if (document.activeElement !== $('master')) $('master').value = status.master;
    if (document.activeElement !== $('speed')) $('speed').value = status.masterSpeed;
    $('masterv').textContent = Math.round(status.master * 100) + '%';
    $('speedv').textContent = status.masterSpeed.toFixed(2) + '×';
    $('pause').textContent = status.paused ? 'RESUME' : 'PAUSE';
    $('pause').className = status.paused ? 'warn' : '';
    $('blackout').className = s.blackout ? 'warn' : '';
    var live = {};
    status.live.forEach(function(l){ if (l.source === 'live') live[l.cueId] = l.intensity; });
    document.querySelectorAll('.cue').forEach(function(el){
      var k = live[el.dataset.id];
      el.classList.toggle('active', k !== undefined);
      var bar = el.querySelector('.bar'); bar.style.width = ((k || 0) * 100) + '%'; bar.style.background = el.style.borderColor;
    });
  }
  document.querySelectorAll('[data-cmd]').forEach(function(el){
    el.onpointerdown = function(ev){
      ev.preventDefault();
      var c = el.dataset.cmd;
      if (c === 'go' || c === 'next') send({ t: 'seqStep', dir: 1 });
      else if (c === 'prev') send({ t: 'seqStep', dir: -1 });
      else if (c === 'pause') send({ t: status && status.paused ? 'resume' : 'pause' });
      else if (c === 'fade') send({ t: 'stopAll', fadeMs: 1500 });
      else if (c === 'stop') send({ t: 'stopAll', fadeMs: 0 });
      else if (c === 'blackout') send({ t: 'blackout', on: !(status && status.safety.blackout) });
      else if (c === 'estop') send({ t: 'estop', reason: 'Phone remote E-STOP' });
      if (navigator.vibrate) navigator.vibrate(c === 'estop' ? 60 : 15);
    };
  });
  $('tap').onpointerdown = function(ev){ ev.preventDefault(); send({ t: 'beatTap' }); };
  $('master').oninput = function(){ send({ t: 'master', intensity: +this.value }); };
  $('speed').oninput = function(){ send({ t: 'masterSpeed', speed: +this.value }); };
  window.addEventListener('resize', renderShow);
  // keep the phone awake while the remote is open
  function wake(){ if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function(){}); }
  document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'visible') wake(); });
  wake();
  connect();
})();
</script>
</body></html>`;
