# RazNet Laser Studio

RazNet Laser Studio is a desktop ILDA laser show controller for the **Helios Laser DAC**. It provides:

* a live show mode with cue banks;
* timecode-synchronised shows (internal clock, audio, MIDI timecode and SMPTE LTC);
* a timeline editor;
* an ILDA frame editor with drawing tools;
* a real-time effects engine;
* a safety-first output engine.

> ⚠️ **Laser safety:** read [docs/SAFETY.md](docs/SAFETY.md) before connecting a projector. Software controls supplement, and never replace, hardware interlocks, a hardware E-stop, safe projector placement and compliance with local laser regulations.

## Quick start (development)

Requirements: Windows 10/11, Node.js 22 or newer. No C++ compiler is needed, because all native parts use prebuilt binaries.

```bash
npm install          # also downloads Electron and the prebuilt libusb bindings
npm start            # build and launch
npm test             # unit tests (run from a path that starts with C:\, see TROUBLESHOOTING)
npm run typecheck
npm run dist         # Windows NSIS installer → release/
```

On first launch, a setup wizard walks you through the safety acknowledgement, DAC detection and projector setup. It also creates an example project:

* an example live cue bank;
* an example timecode show with audio;
* an example playlist.

Without hardware, everything runs on the built-in **DAC simulator**. Simulator output is always labelled *SIMULATED*.

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | Installation, Helios driver requirements, first run |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | Configuration and how to use every part of the application |
| [docs/SAFETY.md](docs/SAFETY.md) | How the safety system works |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Common problems and how to fix them |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Process model, data flow, file formats, Helios protocol |
| [docs/RELEASE.md](docs/RELEASE.md) | Building, code signing, the Stream Deck plugin package |
| [CHECKLIST.md](CHECKLIST.md) | Development checklist and known limitations |

## Architecture in one picture

```
┌──────────────── Electron main process ─────────────────┐
│ window · SQLite (sql.js) · files · backups · IPC        │
│ engine supervisor (watchdog, auto-restart) · relays     │
└───┬──────────────────────┬───────────────────────┬─────┘
    │ parentPort           │ IPC                   │ IPC
┌───▼──────────────────┐ ┌─▼────────────────────┐ ┌▼─────────────────────────┐
│ Laser engine         │ │ Operator UI (React)  │ │ Media host (hidden)      │
│ (utilityProcess)     │◄┤ pages, editors,      │ │ show audio (master/slave)│
│ scene · clock ·      │ │ previews             │ │ LTC input decoder        │
│ safety · pipeline ·  │◄┼──────────────────────┼─┤ LTC output generator     │
│ DAC loops: Helios USB│ MessagePorts (commands, status 20 Hz, preview 30 Hz)    │
│ IDN network · sim    │                          └──────────────────────────┘
│ native MIDI + MTC    │◄── localhost HTTP/WS remote API ◄── Stream Deck plugin
└──────────────────────┘
```

The laser engine, the UI and the media host are separate OS processes. A UI freeze or crash cannot stall frame output, MIDI triggers, MTC, audio playback or LTC.

## Licence

RazNet Laser Studio is **free and open-source software**, licensed under the [GNU General Public License v3.0 or later](LICENSE).

* You can use, study, change and share it, for any purpose.
* If you distribute it, or a modified version, you must do so under the same GPL licence and make the full source code available. Nobody can turn it into a closed, proprietary product.
* It comes with no warranty. See the licence and [docs/SAFETY.md](docs/SAFETY.md).

```
RazNet Laser Studio – ILDA laser show control software
Copyright (C) 2026 RazNet

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
```
