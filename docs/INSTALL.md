# Installation

## System requirements

* Windows 10 or Windows 11, 64-bit
* A dual-core CPU or better, 4 GB RAM and a GPU with WebGL / Canvas acceleration
* One or more **Helios Laser DACs** (USB). The software also runs without hardware, using the DAC simulator.
* Optional:
  * a MIDI controller (cue triggering, MIDI timecode);
  * an audio interface line input (SMPTE LTC);
  * a Stream Deck, through Bitfocus Companion or hotkeys.

## Installing the application

1. Run `RazNet Laser Studio Setup <version>.exe`.
2. Read and accept the laser safety notice.
3. Choose the install folder. The installer creates Start-menu and desktop shortcuts.
4. Start **RazNet Laser Studio**.

The installer is not code-signed, so Windows SmartScreen may warn on first start. Choose *More info → Run anyway*.

### Building the installer yourself

```bash
npm install
npm run dist          # creates release/RazNet Laser Studio Setup <version>.exe
```

## Helios DAC driver requirements

The Helios Laser DAC is a USB device (VID `0x1209`, PID `0xE500`). RazNet talks to it through **libusb / WinUSB**, using the same protocol as the official Helios SDK, so you don't need a vendor DLL.

* **Current Helios firmware** identifies itself to Windows as a WinUSB (WCID) device. Windows 10/11 installs the right driver automatically when the DAC is plugged in, so nothing needs to be done.
* **If the DAC is not detected** (DAC Management shows no Helios), or the log says *"Cannot open Helios … NOT_SUPPORTED"*:
  1. Download **Zadig** (https://zadig.akeo.ie).
  2. *Options → List All Devices* and select **Helios Laser DAC**. With several DACs, repeat this for each one.
  3. Select the **WinUSB** driver and press *Install / Replace Driver*.
  4. Unplug and replug the DAC.
* Only one program can use a Helios at a time. Close other laser software (for example LSX, LaserOS or QuickShow with Helios support) before starting RazNet.
* Several Helios DACs can be used at once. Each one is identified by the name stored in the DAC; you can rename DACs from DAC Management. Give each DAC a unique name so projector assignments survive reconnecting.

## Network (IDN) DACs

IDN DACs need no driver: enable discovery in *DAC Management*. Allow RazNet through the Windows firewall when Windows asks, because IDN uses UDP port 7255. Keep the laser network separate from venue or public networks.

## MIDI

Class-compliant USB MIDI devices work without drivers. MIDI is opened natively by the laser engine. Select a specific input in *Settings → MIDI*, or leave it on *All inputs*.

## Stream Deck

Double-click `net.raznet.laserstudio.streamDeckPlugin` (it's in the release folder next to the installer). Then enable *Settings → Remote control* in RazNet.

## Data folder

All user data lives in `Documents\RazNet Laser Studio\`:

| Folder | Contents |
|---|---|
| `Config\raznet.db` | SQLite database: settings, projectors, DACs, cues, shows, playlists, presets, asset index |
| `Graphics\` | Animations and graphics (`<id>.json`) |
| `ILDA\` | Copies of imported `.ild` files, and the default ILDA export folder |
| `Audio\` | Audio files used by shows |
| `Shows\` | Exported show packages (`.rzshow`) |
| `Cues\` | Exported cue packages (`.rzcues`) |
| `Presets\`, `Projects\` | Spare locations for your own exported presets and projects |
| `Backups\` | Automatic and manual backups (`.rzbak`) |
| `Logs\` | `main.log` and `engine.log` (rotated at 5 MB) |

Set the environment variable `RAZNET_DATA_DIR` to use a different folder, for example a portable USB stick or a per-show workspace.

## First run

The setup wizard:

1. shows the laser safety acknowledgement;
2. detects DACs (Helios and the simulator);
3. sets up the projector: name, DAC assignment and scan rate;
4. sets the safety limits: maximum size, maximum brightness and beam permission.

It also creates an example project:

* **Example Live Show** – two cue banks (Graphics & Patterns, Beams). The keys `1–6`, `Q–Y`, `A S D G` and `Z X C V` fire the cues.
* **Example Timecode Show** – a 60-second programmed timeline synchronised to a generated 120 BPM audio track, with markers.
* **Example Playlist** containing both shows.

To run the wizard again: *Settings → Interface & preview → Run setup wizard again*.

## Configuration checklist before the first real output

1. **Laser Setup → General:** assign the Helios DAC to the projector and set the scan rate to your galvos' rating.
2. **Laser Setup → Geometry:** use the test pattern to set scale, offsets, rotation and inversion.
3. **Laser Setup → Colour:** set the colour balance, the minimum diode level and the maximum brightness.
4. **Laser Setup → Scan optimisation:** set blank dwell, corner dwell and colour shift until corners are clean.
5. **Laser Setup → Safety:** set the maximum size and masking zones (audience and balconies). Enable beams only where it is safe.
6. **DAC Management:** single-frame mode and shutter use should stay on.
7. Check everything in the output monitor while **DISARMED**. Then arm and output with the projector's hardware key and interlock under your control.
