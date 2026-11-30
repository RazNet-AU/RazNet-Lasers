import { describe, expect, it } from 'vitest';
import dgram from 'node:dgram';
import { LtcDecoder, LtcGenerator } from '../src/shared/ltc';
import { MtcDecoder, parseMidi, bindingMatches } from '../src/shared/midi';
import { framesToTc, formatTc } from '../src/shared/timecode';
import { parseIlda, writeIlda } from '../src/shared/ilda';
import { frameToPoints, pointsToFrame } from '../src/shared/frames';
import { buildWavePacket, buildClosePacket, parseScanResponse, parseServiceMap, IdnDriver, CMD, XYRGB_TAGS } from '../src/engine/dac/idn';
import { EngineCore } from '../src/engine/core';
import { SimulatedDac } from '../src/engine/dac/simulator';
import { defaultCue, defaultProjector, defaultShow, defaultSettings } from '../src/shared/defaults';

function roundTrip(fps: number, start: number, seconds = 1.2, Gen: typeof LtcGenerator = LtcGenerator) {
  const sr = 48000;
  const gen = new Gen(sr, fps, 0.5);
  const dec = new LtcDecoder(sr);
  const got: string[] = [];
  dec.onFrame = (tc, df) => got.push(`${formatTc(tc, df ? 29.97 : 30)}`);
  const block = new Float32Array(128);
  let t = start;
  for (let i = 0; i < (seconds * sr) / 128; i++) {
    gen.render(block, t);
    dec.process(block);
    t += 128 / sr;
  }
  return got;
}

describe('LTC generator ⇄ decoder', () => {
  it('round-trips 25 fps from 01:00:00:00', () => {
    const got = roundTrip(25, 3600);
    expect(got.length).toBeGreaterThan(20);
    expect(got).toContain('01:00:00:10');
    expect(got).toContain('01:00:00:20');
  });
  it('round-trips 30 fps across a minute boundary', () => {
    const got = roundTrip(30, 59.5);
    expect(got).toContain('00:00:59:20');
    expect(got).toContain('00:01:00:10');
  });
  it('round-trips 29.97 drop-frame and sets the DF flag', () => {
    const got = roundTrip(29.97, 1800 / 29.97 - 0.5);
    expect(got.some((s) => s.includes(';'))).toBe(true);
    expect(got).toContain('00:01:00;02'); // frames 00 and 01 are dropped
    expect(got).not.toContain('00:01:00;00');
  });
  it('works when injected as source text (AudioWorklet path)', () => {
    // eslint-disable-next-line no-new-func
    const Injected = new Function(`return (${LtcGenerator.toString()});`)() as typeof LtcGenerator;
    const got = roundTrip(25, 10, 1, Injected);
    expect(got).toContain('00:00:10:12');
  });
  it('phase-correction bit makes the zero count even', () => {
    for (const f of [0, 1, 17, 12345, 90000]) {
      for (const fps of [24, 25, 29.97, 30]) {
        const bits = LtcGenerator.frameBits(f, fps);
        expect(bits.filter((b) => b === 0).length % 2).toBe(0);
      }
    }
    expect(formatTc(framesToTc(1800, 29.97), 29.97)).toBe('00:01:00;02');
  });
});

describe('MIDI', () => {
  it('decodes a full MTC quarter-frame sequence', () => {
    const d = new MtcDecoder();
    // 01:02:03:04 @ 25 fps (rate code 1)
    const h = 1 | (1 << 5), m = 2, s = 3, f = 4;
    const qf = [f & 15, f >> 4, s & 15, s >> 4, m & 15, m >> 4, h & 15, h >> 4];
    let r: unknown = null;
    qf.forEach((v, i) => { r = d.feed([0xf1, (i << 4) | v]); });
    const res = r as { tc: { h: number; m: number; s: number; f: number }; fps: number; seconds: number; running: boolean };
    expect(res.tc).toEqual({ h: 1, m: 2, s: 3, f: 4 });
    expect(res.fps).toBe(25);
    expect(res.seconds).toBeCloseTo(3723 + 4 / 25 + 2 / 25, 5);
    expect(res.running).toBe(true);
  });
  it('decodes full-frame SysEx locate messages', () => {
    const r = new MtcDecoder().feed([0xf0, 0x7f, 0x7f, 0x01, 0x01, (3 << 5) | 10, 20, 30, 15, 0xf7]) as { fps: number; running: boolean; tc: unknown };
    expect(r.fps).toBe(30);
    expect(r.running).toBe(false);
    expect(r.tc).toEqual({ h: 10, m: 20, s: 30, f: 15 });
  });
  it('parses note/CC and matches bindings', () => {
    const on = parseMidi([0x91, 60, 100])!;
    expect(on).toMatchObject({ type: 'note', channel: 1, number: 60, on: true });
    expect(parseMidi([0x91, 60, 0])!.on).toBe(false);
    expect(parseMidi([0xb0, 7, 127])!.type).toBe('cc');
    expect(bindingMatches({ type: 'note', channel: -1, number: 60 }, on)).toBe(true);
    expect(bindingMatches({ type: 'note', channel: 0, number: 60 }, on)).toBe(false);
  });
});

describe('ILDA 3D', () => {
  it('preserves Z through import → edit model → export (format 4)', () => {
    const pts = [
      { x: 0, y: 0, z: 0.5, r: 0, g: 0, b: 0, blank: true },
      { x: 0.1, y: 0.1, z: 0.5, r: 1, g: 0, b: 0, blank: false },
      { x: 0.2, y: 0.3, z: -0.25, r: 1, g: 0, b: 0, blank: false },
    ];
    const parsed = parseIlda(writeIlda([pts], { format: 4 })).frames[0].points;
    expect(parsed[2].z).toBeCloseTo(-0.25, 3);
    const again = parseIlda(writeIlda([frameToPoints(pointsToFrame(parsed))], { format: 0 })).frames[0].points;
    expect(again.some((p) => Math.abs((p.z ?? 0) + 0.25) < 0.001)).toBe(true);
  });
});

describe('IDN', () => {
  it('builds IDN-Stream wave packets with channel configuration', () => {
    const pts = [{ x: 1, y: -1, r: 1, g: 0.5, b: 0, blank: false }, { x: 0, y: 0, r: 1, g: 1, b: 1, blank: true }];
    const b = buildWavePacket({ seq: 7, channel: 0, serviceId: 3, timestampUs: 1000, durationUs: 500, points: pts, withConfig: true });
    expect(b[0]).toBe(CMD.RT_CNLMSG);
    expect(b.readUInt16BE(2)).toBe(7);
    expect(b.readUInt16BE(4)).toBe(b.length - 4); // total size of channel message
    expect(b.readUInt16BE(6)).toBe(0x8000 | 0x4000 | 0x01); // channel msg + config + wave chunk
    expect(b.readUInt32BE(8)).toBe(1000);
    expect(b[12]).toBe(XYRGB_TAGS.length / 2); // word count
    expect(b[14]).toBe(3); // service id
    const chunk = 12 + 4 + XYRGB_TAGS.length * 2;
    expect((b[chunk + 1] << 16) | (b[chunk + 2] << 8) | b[chunk + 3]).toBe(500);
    const s0 = chunk + 4;
    expect(b.readInt16BE(s0)).toBe(32767);
    expect(b.readInt16BE(s0 + 2)).toBe(-32767);
    expect([b[s0 + 4], b[s0 + 5], b[s0 + 6]]).toEqual([255, 128, 0]);
    expect([b[s0 + 11], b[s0 + 12], b[s0 + 13]]).toEqual([0, 0, 0]); // blank point
    const noCfg = buildWavePacket({ seq: 8, channel: 0, serviceId: 3, timestampUs: 1500, durationUs: 500, points: pts, withConfig: false });
    expect(noCfg.readUInt16BE(6) & 0x4000).toBe(0);
    const close = buildClosePacket(9, 0, 3, 2000);
    expect(close[13] & 0x02).toBe(0x02);
  });

  it('discovers a device, looks up the laser service and streams frames', async () => {
    const server = dgram.createSocket('udp4');
    const received: Buffer[] = [];
    await new Promise<void>((r) => server.bind(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    server.on('message', (msg, rinfo) => {
      const seq = msg.readUInt16BE(2);
      if (msg[0] === CMD.SCAN_REQUEST) {
        const res = Buffer.alloc(44);
        res[0] = CMD.SCAN_RESPONSE; res.writeUInt16BE(seq, 2);
        res[4] = 40; res[5] = 0x10; res[8] = 6; Buffer.from([0x01, 0xaa, 0xbb, 0xcc, 0xdd, 0xee]).copy(res, 9);
        Buffer.from('TestIDN').copy(res, 24);
        server.send(res, rinfo.port, rinfo.address);
      } else if (msg[0] === CMD.SERVICEMAP_REQUEST) {
        const res = Buffer.alloc(4 + 4 + 24);
        res[0] = CMD.SERVICEMAP_RESPONSE; res.writeUInt16BE(seq, 2);
        res[4] = 4; res[5] = 24; res[6] = 0; res[7] = 1;
        res[8] = 5; res[9] = 0x80; Buffer.from('Laser').copy(res, 12);
        server.send(res, rinfo.port, rinfo.address);
      } else received.push(msg);
    });
    const drv = new IdnDriver();
    drv.enabled = true;
    drv.port = port;
    drv.hosts = ['127.0.0.1'];
    const devs = await drv.scan();
    const dev = devs.find((d) => d.key === 'idn:01aabbccddee');
    expect(dev).toBeTruthy();
    expect(dev!.name).toContain('TestIDN');
    expect(await dev!.isReady()).toBe(true);
    const frame = Array.from({ length: 400 }, (_, i) => ({ x: Math.cos(i / 60), y: Math.sin(i / 60), r: 1, g: 0, b: 0, blank: false }));
    await dev!.writeFrame(frame, 30000, { singleFrame: false });
    await dev!.stop();
    await new Promise((r) => setTimeout(r, 150));
    const stream = received.filter((m) => m[0] === CMD.RT_CNLMSG);
    expect(stream.length).toBe(4); // 400 points in 180-sample chunks = 3, + close
    expect(stream[0].readUInt16BE(6) & 0x4000).toBe(0x4000); // first carries config
    expect(stream[0][14]).toBe(5); // laser service id from the service map
    const ts = stream.slice(0, 3).map((m) => m.readUInt32BE(8));
    expect(ts[1] - ts[0]).toBe(Math.round((180 / 30000) * 1e6)); // contiguous timestamps
    expect(parseScanResponse(Buffer.alloc(10))).toBeNull();
    expect(parseServiceMap(Buffer.alloc(3))).toEqual([]);
    drv.close();
    server.close();
  });
});

describe('Projector zones on one DAC', () => {
  it('merges the output of every enabled projector assigned to the DAC', () => {
    const core = new EngineCore();
    const a = { ...defaultProjector('Left', 'sim:1'), id: 'pa' };
    const b = { ...defaultProjector('Right', 'sim:1'), id: 'pb' };
    a.geometry = { ...a.geometry, offsetX: -0.5, scaleX: 0.4, scaleY: 0.4 };
    b.geometry = { ...b.geometry, offsetX: 0.5, scaleX: 0.4, scaleY: 0.4 };
    core.configure([a, b], [], { ...defaultSettings(), simulatorCount: 0 });
    core.scene.loadShow(defaultShow(), [defaultCue({ id: 'c', fadeInMs: 0, transitionMs: 0, content: { kind: 'generator', generator: 'circle', params: { size: 0.8 } } })]);
    core.scene.go('c', core.projectors);
    core.scene.advance(0.1);
    core.armed = true;
    const dev = new SimulatedDac('sim:1', 'Sim');
    const rt = { dev, outputPermitted: true };
    const frame = (core as unknown as { buildFrame(r: unknown): { points: { x: number; blank: boolean }[]; emitting: boolean } }).buildFrame(rt);
    const lit = frame.points.filter((p) => !p.blank);
    expect(frame.emitting).toBe(true);
    expect(lit.some((p) => p.x < -0.2)).toBe(true); // left zone
    expect(lit.some((p) => p.x > 0.2)).toBe(true); // right zone
    expect(frame.points.length).toBeLessThanOrEqual(4095);
    b.enabled = false;
    core.configure([a, b], [], { ...defaultSettings(), simulatorCount: 0 });
    const f2 = (core as unknown as { buildFrame(r: unknown): { points: { x: number; blank: boolean }[] } }).buildFrame(rt);
    expect(f2.points.filter((p) => !p.blank).some((p) => p.x > 0.2)).toBe(false);
  });
});
