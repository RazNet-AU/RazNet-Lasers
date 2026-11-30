import { describe, expect, it } from 'vitest';
import dgram from 'node:dgram';
import { buildArtDmx, buildArtPollReply, parseArtDmx, opCode, ArtnetReceiver, OP_POLL_REPLY } from '../src/engine/artnet';
import { applyDmx, decodeFixture, dmxControl, dmxPos, dmxRotSpeed, dmxSize, footprint } from '../src/shared/dmx';
import { EngineCore } from '../src/engine/core';
import { SimulatedDac } from '../src/engine/dac/simulator';
import { defaultBank, defaultCue, defaultProjector, defaultSettings, defaultShow } from '../src/shared/defaults';
import { renderGenerator } from '../src/shared/generators';

describe('Art-Net packets', () => {
  it('round-trips ArtDmx with a 15-bit port address', () => {
    const data = Array.from({ length: 24 }, (_, i) => i * 10);
    const pkt = buildArtDmx((3 << 8) | (2 << 4) | 5, data, 7);
    const d = parseArtDmx(pkt)!;
    expect(d.portAddress).toBe(0x325);
    expect(d.sequence).toBe(7);
    expect(Array.from(d.data.slice(0, 24))).toEqual(data);
    expect(parseArtDmx(Buffer.from('nope'))).toBeNull();
  });
  it('builds a spec-sized ArtPollReply', () => {
    const r = buildArtPollReply({ ip: '10.0.0.5', portAddress: 0x123, shortName: 'RazNet', longName: 'RazNet Laser Studio', report: 'ok' });
    expect(r.length).toBe(239);
    expect(opCode(r)).toBe(OP_POLL_REPLY);
    expect([...r.subarray(10, 14)]).toEqual([10, 0, 0, 5]);
    expect(r.readUInt16LE(14)).toBe(6454);
    expect(r[18]).toBe(1); // net
    expect(r[19]).toBe(2); // subnet
    expect(r[190]).toBe(3); // universe
    expect(r.subarray(26, 32).toString()).toBe('RazNet');
  });
});

describe('DMX personality', () => {
  it('decodes a fixture at an address and honours the mode footprint', () => {
    const u = new Uint8Array(512);
    u.set([255, 10, 20, 30, 128, 2, 3], 99); // address 100
    const f = decodeFixture(u, 100, 'full');
    expect(f).toMatchObject({ dimmer: 255, r: 10, g: 20, b: 30, mix: 128, bank: 2, slot: 3 });
    expect(decodeFixture(u, 100, 'colour').slot).toBe(0);
    expect(footprint('colour')).toBe(5);
    expect(footprint('full')).toBe(16);
  });
  it('uses 0 = no change for modifiers', () => {
    expect(dmxSize(0)).toBe(1);
    expect(dmxPos(0)).toBe(0);
    expect(dmxPos(128)).toBe(0);
    expect(dmxPos(255)).toBe(1);
    expect(dmxRotSpeed(5)).toBe(0);
    expect(dmxRotSpeed(132)).toBeGreaterThan(1.9);
    expect(dmxRotSpeed(255)).toBeLessThan(-1.9);
    expect(dmxControl(0)).toBe('none');
    expect(dmxControl(60)).toBe('pause');
    expect(dmxControl(255)).toBe('estop');
  });
  it('pulls colour and dimmer from the console', () => {
    const pts = renderGenerator('circle', 0, { color: '#00ff00' });
    const f = decodeFixture([128, 255, 0, 0, 255], 1, 'colour');
    const out = applyDmx(pts, f, 'colour', 0, { rotAccum: 0 }, null).filter((p) => !p.blank);
    expect(out[0].r).toBeCloseTo(128 / 255, 2);
    expect(out[0].g).toBeCloseTo(0, 3);
    // mix 0 keeps cue colours
    const keep = applyDmx(pts, decodeFixture([255, 255, 0, 0, 0], 1, 'colour'), 'colour', 0, { rotAccum: 0 }, null).filter((p) => !p.blank);
    expect(keep[0].g).toBeCloseTo(1, 3);
  });
  it('applies size and position in full mode', () => {
    const pts = renderGenerator('circle', 0, { size: 0.5 });
    const data = new Array(16).fill(0); data[0] = 255; data[8] = 64; data[9] = 255;
    const out = applyDmx(pts, decodeFixture(data, 1, 'full'), 'full', 0, { rotAccum: 0 }, null).filter((p) => !p.blank);
    const maxX = Math.max(...out.map((p) => p.x)), minX = Math.min(...out.map((p) => p.x));
    expect(maxX - minX).toBeCloseTo(0.5 * 2 * (64 / 255) * 2, 1);
    expect((maxX + minX) / 2).toBeCloseTo(1, 1);
  });
});

describe('Engine Art-Net control', () => {
  function setup(perProjector = false) {
    const core = new EngineCore();
    const p1 = { ...defaultProjector('P1', 'sim:1'), id: 'p1' };
    const p2 = { ...defaultProjector('P2', 'sim:2'), id: 'p2' };
    const settings = { ...defaultSettings(), simulatorCount: 0, artnet: { ...defaultSettings().artnet, enabled: true, mode: 'full' as const, address: 1, perProjector, lossTimeoutMs: 100, lossAction: 'blackout' as const } };
    core.settings = settings; // avoid opening the real UDP port in unit tests
    core.projectors = [p1, p2];
    const cue = defaultCue({ id: 'star', fadeInMs: 0, transitionMs: 0, content: { kind: 'generator', generator: 'star', params: {} } });
    const show = defaultShow();
    show.banks = [defaultBank('B1', 2, 2)];
    show.banks[0].slots[1] = 'star';
    core.scene.loadShow(show, [cue]);
    const feed = (vals: Record<number, number>) => { const u = new Uint8Array(512); for (const [k, v] of Object.entries(vals)) u[+k - 1] = v; core.artnet.data = u; core.artnet.lastPacketAt = Date.now(); };
    const tick = () => (core as unknown as { processDmx(dt: number): void }).processDmx(0.02);
    const frame = (pid: string) => { const dev = new SimulatedDac(pid === 'p1' ? 'sim:1' : 'sim:2', 's'); return (core as unknown as { buildFrame(r: unknown): { points: { blank: boolean; r: number; g: number; b: number }[] } }).buildFrame({ dev, outputPermitted: true }); };
    return { core, feed, tick, frame };
  }

  it('fires a bank slot cue on change, releases on 0, and never arms', () => {
    const { core, feed, tick } = setup();
    feed({ 1: 255, 6: 1, 7: 2 });
    tick();
    expect(core.scene.liveStatus().map((l) => l.cueId)).toContain('star');
    expect(core.armed).toBe(false);
    feed({ 1: 255, 6: 1, 7: 0 });
    tick();
    expect(core.scene.liveStatus().every((l) => l.state === 'out')).toBe(true);
  });

  it('applies console colour to output and blacks out on signal loss', async () => {
    const { core, feed, tick, frame } = setup();
    core.armed = true;
    feed({ 1: 255, 2: 0, 3: 0, 4: 255, 5: 255, 7: 2 });
    tick(); core.scene.advance(0.05);
    const lit = frame('p1').points.filter((p) => !p.blank && p.r + p.g + p.b > 0);
    expect(lit.length).toBeGreaterThan(0);
    expect(lit.every((p) => p.b > 0 && p.r < 0.01 && p.g < 0.01)).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    tick();
    expect(frame('p1').points.some((p) => !p.blank && p.r + p.g + p.b > 0)).toBe(false);
  });

  it('per-projector fixtures run cues only on their own projector', () => {
    const { core, feed, tick, frame } = setup(true);
    core.armed = true;
    feed({ 1: 255, 7: 0, 17: 255, 23: 2 }); // fixture 1 idle, fixture 2 (address 17) fires slot 2
    tick(); core.scene.advance(0.05);
    expect(frame('p1').points.some((p) => !p.blank && p.r + p.g + p.b > 0)).toBe(false);
    expect(frame('p2').points.some((p) => !p.blank && p.r + p.g + p.b > 0)).toBe(true);
  });

  it('control channel: blackout while held, E-STOP only when allowed', () => {
    const { core, feed, tick } = setup();
    feed({ 1: 255, 16: 80 }); tick();
    expect(core.artnetStatus().dmxBlackout).toBe(true);
    feed({ 1: 255, 16: 0 }); tick();
    expect(core.artnetStatus().dmxBlackout).toBe(false);
    feed({ 1: 255, 16: 255 }); tick();
    expect(core.estop).toBe(false);
    core.settings.artnet.allowEstop = true;
    feed({ 1: 255, 16: 0 }); tick();
    feed({ 1: 255, 16: 255 }); tick();
    expect(core.estop).toBe(true);
  });
});

describe('Art-Net receiver (UDP)', () => {
  it('receives ArtDmx for its universe and answers ArtPoll', async () => {
    const rx = new ArtnetReceiver();
    const port = 26454;
    rx.configure(true, 1, '127.0.0.1', port);
    await new Promise((r) => setTimeout(r, 100));
    const tx = dgram.createSocket('udp4');
    await new Promise<void>((r) => tx.send(buildArtDmx(0, [9, 9]), port, '127.0.0.1', () => r())); // other universe – ignored
    await new Promise<void>((r) => tx.send(buildArtDmx(1, [200, 100, 50]), port, '127.0.0.1', () => r()));
    await new Promise((r) => setTimeout(r, 100));
    expect(Array.from(rx.data.slice(0, 3))).toEqual([200, 100, 50]);
    expect(rx.status().packets).toBe(1);
    expect(rx.status().sources).toContain('127.0.0.1');
    rx.stop();
    tx.close();
  });
});
