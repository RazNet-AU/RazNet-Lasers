# Architecture

## Processes

| Process | Code | Responsibilities |
|---|---|---|
| Main | `src/main/` | Window, SQLite store (`db.ts`), file storage, ILDA import/export, show packages and backups (`storage.ts`), seeding the example project (`examples.ts`), IPC, **engine supervisor** (spawn, ping/pong watchdog, auto-restart), global E-STOP key, safe shutdown |
| Laser engine | `src/engine/` | Runs in an Electron `utilityProcess`. DAC drivers, output loops, safety state machine, show runtime (`scene.ts`), show clock (`clock.ts`), asset cache, remote API (`api.ts`) |
| UI renderer | `src/renderer/` | React UI (sandboxed, context-isolated): editors, previews, operator controls |
| Media host | `src/renderer/media/` | Hidden renderer with its own engine port: show audio (Web Audio; the audio-master clock or slaved to the show clock), LTC input decoding, LTC output generation (AudioWorklet) |
| Engine – MIDI | `src/engine/midi.ts` | Native RtMidi input (`@julusian/midi`): cue and global-action triggers and MTC, handled inside the engine |
| Shared | `src/shared/` | Pure TypeScript used by both the engine and the UI: types, ILDA codec, frames, generators, effects, output pipeline, timecode, LTC decoder, protocol |

The UI talks to the engine over a dedicated **MessagePort**, which the main process creates with `MessageChannelMain`. Main only relays configuration, the watchdog ping and the redundant E-stop. The UI sends commands. The engine sends back:

* status at 20 Hz;
* output preview frames at 30 Hz, only while a monitor is visible;
* log entries and events.

## Output path (per DAC)

```
loop while DAC alive:
  apply shutter / forced stop (E-stop, disarm, blackout)
  await DAC ready (Helios: status poll 0x03, about 1 ms over USB)
  frame = buildFrame():
      scene.compose(projector)  → live cue instances (fades, transitions) + timeline blocks + FX blocks + live FX
      runPipeline()             → geometry → safety (size clamp, zones, static-beam) → optimise
                                  (blank jumps with eased moves and dwell, lit interpolation, corner dwell,
                                  colour shift) → colour calibration (gain, gamma, threshold, ceiling × master)
                                  → point budget (decimate ≤ 4095 / repeat to the min size) → ends blanked
      not armed / blackout / locked → blank frame (scanners centred)
  writeFrame(points, pps, SINGLE_MODE)
```

The engine's 10 ms tick advances the live clock, fades and durations, timecode loss detection, marker triggers and the watchdogs. It runs independently of the output loops.

## Helios USB protocol (as implemented in `src/engine/dac/helios.ts`)

This matches `HeliosDac.cpp` in the official SDK (github.com/Grix/helios_dac):

* Device: VID `0x1209`, PID `0xE500`. Claim interface 0, alternate setting 1.
* Endpoints: `0x02` bulk OUT (frames), `0x06` interrupt OUT (control), `0x83` interrupt IN (responses).
* Frame layout, 7 bytes per point, 12-bit X/Y:

  ```
  [x>>4] [(x&0xF)<<4 | y>>8] [y&0xFF] [r] [g] [b] [i]
  ```

  followed by `[pps lo][pps hi][n lo][n hi][flags]`.
* Flags: `1` = start immediately, `2` = single mode (play once).
* SDK workaround: if `(n − 45) % 64 == 0`, drop one point and scale pps, because the MCU can't receive transfers that are a multiple of 64 bytes.
* Control commands:

  | Command | Bytes | Response |
  |---|---|---|
  | stop | `01 00` | – |
  | shutter | `02 lvl` | – |
  | status | `03 00` | `83 ready` |
  | firmware | `04 00` | `84 u32 LE` |
  | name | `05 00` | `85 name…` |
  | set name | `06 name…` | – |
  | SDK version | `07 ver` | – |

* Limits: 4095 points per frame, 7–65535 pps.

To add another DAC family, implement `DacDriver` / `DacDevice` (`src/engine/dac/types.ts`) and register the driver in `EngineCore`.

## Data model and storage

* SQLite (sql.js / WASM) in `Config/raznet.db`. Tables:
  * `settings`, `projectors`, `dacs`, `cues`, `shows`, `assets` (asset index), `presets`, `playlists`, `meta`;
  * rows are JSON documents plus indexed columns (name, category, folder, kind, favourite, last used).
* Animations are stored as JSON vector frames (`Graphics/<id>.json`): paths of coloured vertices, with an optional duration per frame. They are converted to ILDA points on demand, and point conversion is cached.
* **Show package** `.rzshow` (zip):
  * `manifest.json`, `show.json`, `cues.json`;
  * `assets/<id>.json` and `assets/<id>.meta.json`;
  * `audio/<file>`.

  `manifest.missing` lists any external references that couldn't be included.
* **Cue package** `.rzcues`: the same layout without the show or audio.
* **Backup** `.rzbak` (zip): the whole data folder except Backups and Logs, plus a manifest.

## Timecode

`ShowClock` is the single show time used by the timeline:

* **internal** – the engine's high-resolution timer;
* **audio** – the UI audio player streams its position at 20 Hz;
* **mtc** – quarter frames, compensated by 2 frames;
* **ltc** – decoded frames, compensated by 1 frame.

External samples relock hard when the error exceeds 120 ms and are slewed otherwise. Loss detection uses the freewheel time, then the configured loss action. The audio player is slaved to the engine clock for every non-audio source.


## IDN network DACs (`src/engine/dac/idn.ts`)

* **Discovery (IDN-Hello):**
  * `SCAN_REQUEST 0x08` is broadcast to UDP 7255 on every interface, plus any configured unicast hosts.
  * `SCAN_RESPONSE 0x09` carries the unit ID, which becomes the stable key `idn:<unitId hex>`, and the host name.
  * `SERVICEMAP_REQUEST 0x10` → `0x11` lists the device's services; the first laser projector service (type `0x80`) is used.
* **Streaming (IDN-Stream), continuous wave mode:**
  * Each datagram is an `RT_CNLMSG 0x40` with a channel message header:

    ```
    [totalSize u16] [contentID u16 = 0x8000 | CCLF? 0x4000 | channel<<8 | chunkType 0x01] [timestamp u32 µs]
    ```

  * Every 200 ms, and after a restart, the message includes a channel configuration:

    ```
    [wordCount] [flags: routing] [serviceID] [serviceMode: continuous]
    ```

    plus the descriptors X 16-bit, Y 16-bit, R 638 nm, G 532 nm, B 460 nm.
  * The sample chunk header is `[flags][duration u24 µs]`, followed by 7-byte samples (X, Y as int16 BE, then R, G, B).
* **Pacing:** each frame is split into chunks of at most 180 samples with contiguous timestamps. `isReady()` holds the stream about 40 ms ahead of real time.
* **Stop:** stop and disarm send a channel close (config flag `0x02`).

## Projector zones

`EngineCore.buildFrame` renders every enabled projector assigned to a DAC through its own pipeline (geometry, safety, optimisation, colour), with a share of the DAC's point budget. The outputs are concatenated, and each part already ends blanked. The engine then fits the result into the DAC's point limit.

## Media host and LTC output

* The UI talks to the media host through main (`media-cmd` / `media-state` IPC); main replays the last configuration if the host reloads.
* The host owns:
  * `AudioContext` playback and the master / slave sync loop;
  * the LTC input `AudioWorklet` tap feeding `LtcDecoder`;
  * the LTC output `AudioWorklet`.
* The worklet runs the **same `LtcGenerator` source** as the unit tests, injected as text. It is fed the show clock every 40 ms, compensated for output latency. It keeps its own phase and only re-syncs on jumps larger than one frame.
