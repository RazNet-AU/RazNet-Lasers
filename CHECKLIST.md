# Development checklist

Legend:

* ✅ implemented and exercised (unit tests and/or an automated end-to-end run)
* 🟡 implemented, but only verifiable with real hardware or external devices that weren't available during development
* ⛔ not implemented

## Stage 1 – Architecture, DAC, preview, safety

* ✅ Electron + React + TypeScript. There are four isolated processes:
  * main (supervisor and storage);
  * **laser engine** (`utilityProcess`);
  * operator UI;
  * hidden **media host** (audio and LTC).
* ✅ DAC abstraction (`DacDriver` / `DacDevice`) with three drivers: Helios USB, IDN network and simulator.
* 🟡 Helios USB driver: the SDK protocol, hot-plug, multiple DACs, name and firmware, stop and shutter, rename, disconnect and reconnect. *Packet encoding is unit-tested; no physical Helios was available.*
* 🟡 IDN network DAC driver:
  * IDN-Hello scan and service map, IDN-Stream wave mode with channel configuration, close on stop, unicast hosts.
  * *Discovery and streaming are tested against a simulated IDN device over UDP; it hasn't been tried with a physical IDN DAC.*
* ✅ DAC simulator, labelled SIMULATED everywhere.
* ✅ Laser preview: the output monitor (real engine output), local previews, and a multi-projector stage view.
* ✅ Safety system. See SAFETY.md. Network DACs follow the same rules: locked after reconnecting, and the stream is closed when disarmed.

## Stage 2 – ILDA

* ✅ Import of formats 0, 1, 2, 4 and 5; export of 0, 1, 4 and 5. **3D Z is preserved** through import, the editor model and export (output itself is 2D).
* ✅ Frame and animation playback; the frame editor with all of its drawing tools.

## Stage 3 – Cues and live

* ✅ The full cue model, cue library, live show, banks, transitions, stacking, toggle and flash modes, quick access, keyboard hotkeys.

## Stage 4 – Timeline, timecode, audio

* ✅ Timeline editor with undo and redo; markers and timecode triggers.
* ✅ Internal timecode, audio-master timecode, and 24 / 25 / 29.97 DF / 30 fps.
* ✅ **Audio playback in the separate media host process.** It keeps playing when the UI reloads; this is verified end-to-end.
* 🟡 MTC input, decoded **natively in the engine** (RtMidi). The decoder is unit-tested; it hasn't been tried with a real MTC source.
* 🟡 SMPTE LTC input in the media host. The decoder is tested with generated LTC; it hasn't been tried with a real LTC source.
* ✅ **SMPTE LTC output.** The generator (in an AudioWorklet) follows the show clock at 24 / 25 / 29.97 DF / 30 fps, with device and level selection. The generator → decoder round-trip is unit-tested.

## Stage 5 – Effects and library

* ✅ 25 effects, 42 generators (22 of them beam / sheet effects with safety restrictions), presets, the beam & live library, the asset library.

## Stage 6 – Multi-projector, MIDI, integrations

* ✅ Multiple projectors, each with independent configuration. **Several projectors on one DAC are output as merged zones.**
* 🟡 **MIDI controllers handled natively in the engine** (`@julusian/midi`, prebuilt N-API):
  * cue triggers, global actions, MIDI learn, port selection with a fallback to all inputs;
  * keeps working if the UI crashes.
  * *No physical controller was available.*
* ✅ The local HTTP / WebSocket remote API (it cannot arm output).
* 🟡 **Native Stream Deck plugin** (SDK v2, Node), `release/net.raznet.laserstudio.streamDeckPlugin`. It has actions for cue (go / toggle / flash / stop), bank slot, GO, previous, blackout, pause, stop all, timeline transport and E-STOP, with live button feedback and a property inspector with the cue list. *It's verified end-to-end against the real API using an emulated Stream Deck host. It hasn't been loaded into the Elgato Stream Deck app.*

## Additions

* 🟡 **Art-Net input**:
  * ArtDmx on any 15-bit universe; ArtPoll reply for console discovery;
  * a 5-channel colour-pull or 16-channel full-control personality, global or one fixture per projector;
  * signal-loss handling (hold / release / blackout);
  * a control channel with an optional E-STOP;
  * never arms output.
  * *Unit-tested, and tested end-to-end with a simulated console over UDP. No physical lighting console was available.*
* ✅ **Touch screen mode:**
  * a full-screen live surface with large cue buttons and finger-friendly vertical faders;
  * a colour palette, large stop targets and transport;
  * long-press edit behind an edit lock; full screen; pinch-zoom disabled.

* ✅ **Visual safety-zone editor:**
  * draw, move and resize masking zones by dragging, over the real post-geometry output;
  * an off-centre **output area** box with **cut / scale-to-fit / stretch** modes (scanners clamped inside);
  * lines are subdivided before masking, so they're cut exactly at zone and area edges (previously, a long line with one end in a zone was dropped entirely);
  * **low-power aiming mode** (≤ 20 %, live outline updates while dragging, needs armed output, ends on disarm or E-STOP).

* ✅ **Pattern import / export:**
  * `.rzpack` pattern packs (cues + animations + effect presets) with *replace* or *keep both* conflict handling (references remapped);
  * a unified import for ILDA / `.rzpack` / `.rzcues` / `.rzshow` (multi-select, drag-and-drop);
  * bulk ILDA export to a folder;
  * **bake** any cue to an animation or ILDA.
* ✅ **Light Sheet Pack (50):** 8 new sheet generators (multi-sheet, liquid sky, V sheet, rotating blades, sheet fan, sheet chase, scanning sheet, scissors), installed as *Sheets A/B* banks.
* ✅ **100 built-in patterns:**
  * the Beam Pack (50) and Animated Pattern Pack (50), built on 15 new generators (7 beam, 8 animated);
  * one-click install into the Cue Library and *Pattern Library* banks; export as `.rzpack`.
* ✅ **LTC input interface selection:** device picker with readable names and refresh, input-channel selection, per-input level meters (click to select).

* ✅ **Beat sync:**
  * tap / manual / MIDI clock / audio onset detection (an AudioWorklet running the tested detector);
  * Auto-GO on beats;
  * 7 music effects;
  * previews follow the engine beat clock.
* ✅ **Phone / tablet remote:** a self-contained page served by the engine, PIN-protected on the LAN (constant-time check, WebSocket refused without the PIN, a new PIN revokes clients), QR code, wake lock, cannot arm.
* 🟡 **OSC input:** message and bundle parser plus address map; tested end-to-end with UDP from the same PC.
* 🟡 **DMX output (Art-Net):**
  * live faders and cue-linked levels faded by intensity, highest-wins merge, feedback guard;
  * tested end-to-end on 127.0.0.1;
  * *no physical node tested.*
* ✅ **Commissioning wizard:** power-capped test patterns (scanner test with an orientation "R", colour bars) and a saved Markdown report.
* ✅ **Auto-update** (electron-updater, operator-confirmed, blocked while armed) and **GitHub Actions CI / release**.
  * 🟡 *The first automated release still needs to be run by pushing a tag.*

## Stage 7 – Release

* ✅ NSIS installer, safety notice, icon, documentation, example project, first-run wizard.
* ✅ **Undo / redo** for cues, projectors, shows (including live bank layout) and settings: Ctrl+Z / Ctrl+Y or the nav buttons. The timeline and frame editor have their own history.
* ✅ **Code-signing pipeline:** SHA-256 signing and timestamping configuration, and `npm run dist:signed` with a pre-flight check (see docs/RELEASE.md). 🟡 *Producing a signed build needs your code-signing certificate.*
* ✅ 81 unit tests, plus automated end-to-end UI runs.

## Remaining limitations

These depend on hardware or external products, not on missing code:

* **Physical verification:** the Helios USB DAC, IDN DACs, MIDI controllers, MTC / LTC sources, Art-Net consoles and the Stream Deck app should be tested on site before a show. Use the simulator first, then the test pattern.
* **Signed installer:** requires purchasing a code-signing certificate (OV or EV), or Azure Trusted Signing.
* **The Helios hardware has one output channel per DAC.** Several projectors on one DAC share its point budget as zones.
* **Output is 2D.** ILDA Z is preserved in files but not used for projection, which is standard for laser output.
