# Changelog

## v1.2.0

### Downloads

* `RazNet-Laser-Studio-Setup-1.2.0.exe`: the Windows 10/11 x64 installer. It isn't code-signed, so SmartScreen asks for confirmation. Installs from v1.1.0 on are offered this update automatically (Settings → Updates).
* `net.raznet.laserstudio.streamDeckPlugin`: the Stream Deck plugin.

### New

* **Playback overlays:** click a running cue in the Live page's *Playbacks* panel to give just that playback its own level fader, brightness, zoom, overlay effects, FX amount (dry/wet) and colour. A level fader works like a console playback: raise it to start the cue, pull it to zero to stop it.
* **MIDI faders and knobs:** MIDI-learn any playback's level, brightness, zoom, FX amount or colour, and the master level, zoom, FX amount and colour. Learn from the fader itself, the Cue editor (Triggers), or Settings → MIDI. Faders are read in the engine, so they keep working if the UI reloads.
* **Pincushion correction:** Laser Setup → Geometry and the commissioning wizard have *Pincushion X/Y* sliders that straighten edges which bow in or out. The wizard's fit step also has the keystone sliders now.

### Fixed

* **Colour shift** no longer cuts off the end of the last shape in a frame. The colour now wraps around the looping frame, and the frame still starts and ends blanked.
* Clearer hints in Laser Setup and the wizard for keystone, pincushion, colour shift and a mirrored output.

## v1.1.0

### Downloads

* `RazNet-Laser-Studio-Setup-1.1.0.exe`: the Windows 10/11 x64 installer. It isn't code-signed, so SmartScreen asks for confirmation. From this version on, the app updates itself from GitHub Releases.
* `net.raznet.laserstudio.streamDeckPlugin`: the Stream Deck plugin.

### New

* **Beat sync:**
  * tap tempo, manual BPM, MIDI clock, and beat detection from the show audio or an audio input;
  * Auto GO every N beats;
  * 7 music effects (beat pulse, zoom kick, strobe, colour step, rotate step, audio level → intensity / size).
* **Phone & tablet remote:** a PIN-protected touch page with a QR code. It can't arm output.
* **OSC input** (QLab, TouchOSC, Companion, consoles).
* **DMX output over Art-Net:** live faders (haze, fog…) and per-cue DMX levels that fade with the cue.
* **Commissioning wizard:** a guided low-power first power-up with a saved report.
* **Automatic updates** from GitHub Releases (never while armed).
* **CI and release workflows** on GitHub Actions.

### Changed

* RazNet Laser Studio is now **open source** under the **GNU GPL v3.0 or later** (see `LICENSE`). The installer's licence page includes the licence.

## v1.0.0 – first release

First public release of **RazNet Laser Studio**, an ILDA laser show controller for the Helios Laser DAC.

### Downloads

* `RazNet-Laser-Studio-Setup-1.0.0.exe` – Windows 10/11 x64 installer (not code-signed yet, so SmartScreen will ask for confirmation).
* `net.raznet.laserstudio.streamDeckPlugin` – Stream Deck plugin; double-click to install.

### Highlights

* **Output**
  * Helios USB DAC (SDK protocol), IDN network DACs and a built-in simulator.
  * The laser engine runs in its own process.
  * Multiple projectors, with several zones per DAC.
* **Safety**
  * Starts disarmed, with an arm checklist and a latched E-STOP (in-app, the Pause key system-wide, API, MIDI, Art-Net optional).
  * No automatic re-emission after an E-STOP, a reconnect or a restart.
  * Watchdogs; single-frame DAC mode.
  * Masking zones and the output area (cut / fit / stretch) edited by dragging, with low-power aiming.
  * Beam permission and static-beam protection.
* **Live show**
  * Cue banks; GO / Next / Previous; transitions, stacking, toggle and flash cues.
  * Live FX, quick access, and a **touch screen mode**.
* **Timecode**
  * Internal clock, audio-master, MTC (native) and SMPTE LTC input (interface and channel selection).
  * **LTC output.**
  * Freewheel and loss handling; timecode triggers.
* **Timeline editor:** tracks, blocks, fades, markers, an audio waveform, snapping, undo / redo.
* **Content**
  * ILDA import / export (formats 0 / 1 / 2 / 4 / 5, Z preserved) and a frame editor with drawing tools.
  * 25 effects and 42 generators.
  * **150 built-in patterns:** the Beam, Animated and Light Sheet packs.
  * Pattern packs (`.rzpack`) and baking cues to ILDA.
* **Control**
  * Keyboard, native MIDI with learn, **Art-Net input** (5-channel colour pull / 16-channel full control).
  * A local HTTP / WebSocket API and the Stream Deck plugin.
* **Data:** SQLite project storage, portable show packages, backups, and undo / redo for cues, projectors, shows and settings.

### Known limitations

* No physical Helios / IDN DAC, MIDI controller, LTC source, lighting console or Stream Deck was available during development. These paths are unit-tested and tested against simulators. **Verify them on your hardware with the simulator and low-power aiming before a show.**
* The installer is not code-signed (see `docs/RELEASE.md`).

See `CHECKLIST.md` for the full feature checklist, and `docs/` for installation, the user guide, safety and troubleshooting.
