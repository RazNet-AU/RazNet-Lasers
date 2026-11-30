import { useApp, useActiveShow } from '../lib/store';
import { engine, useEngineStatus } from '../lib/engine';
import { runAction } from '../lib/control';
import { formatSecondsTc } from '../../shared/timecode';
import { OutputMonitor } from '../components/LaserView';

export function Dashboard() {
  const { shows, activeShowId, setActiveShow, projectors, cues, setPage } = useApp();
  const show = useActiveShow();
  const st = useEngineStatus();
  const cur = cues.find((c) => c.id === st?.currentCueId);
  return (
    <div className="page">
      <div className="page-head">
        <h1>Dashboard</h1>
        <span className="muted">Active show</span>
        <select value={activeShowId ?? ''} onChange={(e) => setActiveShow(e.target.value)}>
          {shows.map((s) => <option key={s.id} value={s.id}>{s.folder ? `${s.folder} / ` : ''}{s.name}</option>)}
        </select>
        <button className="btn right primary" onClick={() => setPage('live')}>Open Live Show ▶</button>
      </div>
      <div className="grid" style={{ gridTemplateColumns: '1.4fr 1fr' }}>
        <div className="col">
          <div className="panel">
            <h3>Output monitor <span className="grow" /><span className="small dim">stage view of all projectors</span></h3>
            <OutputMonitor height={340} mode="stage" />
          </div>
          <div className="panel">
            <h3>Quick live controls</h3>
            <div className="transport">
              <button className="btn big primary" onClick={() => runAction('go')}>GO ▶</button>
              <button className="btn big" onClick={() => runAction('prev')}>◀ Prev</button>
              <button className="btn big" onClick={() => runAction('next')}>Next ▶</button>
              <button className="btn big" onClick={() => runAction('pause')}>{st?.paused ? 'Resume' : 'Pause'}</button>
              <button className="btn big" onClick={() => runAction('fadeOut')}>Fade out</button>
              <button className="btn big" onClick={() => runAction('stopAll')}>Stop all</button>
              <button className={`btn big ${st?.safety.blackout ? 'warn' : ''}`} onClick={() => runAction('blackout')}>Blackout</button>
              <button className="btn big danger" onClick={() => engine.estop('Dashboard E-STOP')}>E-STOP</button>
            </div>
          </div>
        </div>
        <div className="col">
          <div className="panel">
            <h3>Laser output status</h3>
            <div className="kv">
              <span>Safety state</span><b>{!st ? 'Engine offline' : st.safety.estop ? 'EMERGENCY STOP' : st.safety.emitting ? 'EMITTING' : st.safety.armed ? 'Armed' : 'Disarmed'}</b>
              <span>Blackout</span><span>{st?.safety.blackout ? 'ON' : 'off'}</span>
              <span>Master intensity</span><span>{Math.round((st?.master ?? 0) * 100)}%</span>
              <span>Active show</span><span>{show?.name ?? '–'}</span>
              <span>Current cue</span><span>{cur ? <><span className="swatch" style={{ background: cur.color, display: 'inline-block', marginRight: 6 }} />{cur.name}</> : '–'}</span>
              <span>Playback position</span><span className="mono">{st ? `${formatSecondsTc(st.clock.time, st.clock.fps)} ${st.clock.running ? '▶' : '❚❚'} (${st.clock.source})` : '–'}</span>
              <span>Timecode sync</span><span>{st?.clock.sync ?? '–'}</span>
              <span>Active cues</span><span>{st?.live.length ? st.live.map((l) => l.name).join(', ') : 'none'}</span>
            </div>
          </div>
          <div className="panel">
            <h3>DACs <span className="grow" /><button className="btn sm" onClick={() => setPage('dacs')}>Manage</button></h3>
            {!st?.dacs.length && <div className="dim">No DACs detected</div>}
            {st?.dacs.map((d) => (
              <div key={d.key} className="row" style={{ padding: '3px 0' }}>
                <span className={`dot ${d.state === 'streaming' ? 'danger' : d.state === 'error' || d.state === 'locked' ? 'warn' : d.simulated ? 'sim' : 'ok'}`} />
                <b>{d.name}</b>{d.simulated ? <span className="badge sim">sim</span> : <span className="badge ok">Helios</span>}
                <span className="muted small">{d.state}{!d.outputPermitted ? ' · locked' : ''}</span>
                <span className="right mono small">{d.fps} fps · {(d.pps / 1000).toFixed(1)}k pps</span>
              </div>
            ))}
          </div>
          <div className="panel">
            <h3>Projectors <span className="grow" /><button className="btn sm" onClick={() => setPage('setup')}>Laser Setup</button></h3>
            {projectors.map((p) => {
              const ps = st?.projectors.find((x) => x.id === p.id);
              return (
                <div key={p.id} className="row" style={{ padding: '3px 0' }}>
                  <span className={`dot ${ps?.emitting ? 'danger' : ps?.connected ? 'ok' : ''}`} />
                  <b>{p.name}</b><span className="muted small">{p.dacKey ?? 'no DAC'}</span>
                  {!p.enabled && <span className="badge">disabled</span>}
                  {p.safety.allowBeams && <span className="badge warn">beams</span>}
                  <span className="right mono small">{ps?.points ?? 0} pts</span>
                </div>
              );
            })}
          </div>
          <div className="panel">
            <h3>System status</h3>
            <div className="kv">
              <span>Engine</span><span>{st ? `online · up ${st.stats.uptimeSec}s · ${st.stats.memMb} MB` : 'OFFLINE'}</span>
              <span>Tick / render</span><span>{st ? `${st.stats.tickMs} ms (max ${st.stats.maxTickMs}) / ${st.stats.renderMs} ms` : '–'}</span>
              <span>Remote API clients</span><span>{st?.stats.apiClients ?? 0}</span>
              <span>Art-Net</span><span>{!st?.artnet.enabled ? 'disabled' : st.artnet.error ? `error: ${st.artnet.error}` : st.artnet.lastPacketAgoMs >= 0 && st.artnet.lastPacketAgoMs < 1000 ? `receiving universe ${st.artnet.universe} from ${st.artnet.sources.join(', ')} (${st.artnet.mode})` : st.artnet.packets ? 'signal lost' : `listening on universe ${st.artnet.universe}`}</span>
              <span>Faults</span><span className={st?.safety.faults.length ? 'danger-text' : ''}>{st?.safety.faults.join('; ') || 'none'}</span>
              <span>Safety events</span><span className="small">{st?.safety.events.join('; ') || 'none'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
