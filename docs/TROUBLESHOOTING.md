# Troubleshooting

Start with **Diagnostics**: the engine status, faults, DAC states and the log (filter it by level and source). Use *Export diagnostics…* to save one file containing the system info, `main.log` and `engine.log`.

## The Helios DAC is not detected

* Check the USB cable and port. Avoid unpowered hubs. Press **Rescan** in DAC Management.
* If the log says *"Cannot open Helios … NOT_SUPPORTED / ACCESS"*:
  * The WinUSB driver isn't bound. Use Zadig to install **WinUSB** for "Helios Laser DAC" (see INSTALL.md).
  * Or another program is using the DAC. Close other laser software.
* *"USB library could not be loaded"*: the installation is damaged. Reinstall. Helios support is disabled, but the simulator still works.
* Two DACs with the same name get keys with `@<usb address>` appended. Rename them so assignments stay stable.

## The DAC is detected but nothing is output

Check each of these:

1. Output is **ARMED**, not in E-STOP and not in BLACKOUT, and the master intensity is above 0.
2. DAC Management shows the DAC as **enabled**. It will show **locked** after a reconnect; press *Enable output*.
3. The projector is **enabled** and assigned to that DAC (Laser Setup → General).
4. The cue targets that projector (Cue editor → Output; none selected = all projectors).
5. Beam cues need *Allow beams* on the projector; look for a "Beams blocked" badge. Small graphics may be blanked by *static-beam protection*.
6. Masking zones or *max output size* may be blanking the content. Check the calibration preview.
7. Check the projector itself: key switch, interlock, ILDA cable, and the projector's own DMX / auto mode settings.

## Flicker, dim lines or bright dots

* Scan rate too high or too low for the galvos: Laser Setup → General.
* Corners overshoot: increase *corner dwell*. Tails at the start or end of lines: adjust *colour shift*.
* Ghost lines between objects: increase *blank dwell before / after jump*, or reduce *max blank step*.
* Dense ILDA files flicker: the frame exceeds the point budget at the chosen scan rate. Use a lower point count, or a higher scan rate where the galvos support it.
* Single-frame mode stutters on some firmware versions. You can turn it off per DAC in DAC Management, but you then lose the hardware "stop when not fed" behaviour.

## IDN network DAC not found

* Discovery has to be enabled (DAC Management → *Discover IDN network DACs*).
* Windows Firewall must allow RazNet Laser Studio on the network you're using; private networks are recommended.
* Broadcasts may be blocked by managed switches or VLANs. Add the DAC's IP under *Extra hosts*.
* The DAC and the computer must be on the same subnet. Check the DAC's own IP configuration.
* Stutter on Wi-Fi: use wired Ethernet. IDN is real-time UDP.

## Art-Net: no data / laser dark

* The Status panel (Settings → Art-Net / DMX) shows the packets and sources received for the configured universe. If the count stays at 0:
  * check the universe: Net / Subnet / Universe must match the console's output, and some consoles number universes from 1;
  * allow RazNet through the Windows firewall (UDP 6454);
  * make sure no other Art-Net program has the port exclusively;
  * check that the console sends to this computer's IP or to the network broadcast address.
* **Laser dark but packets arrive:** channel 1 (Dimmer) is at 0. Raise it on the console.
* **"Address in use":** another application is bound to 6454 without sharing. Set *Bind address* to a specific network card IP.

## Phone remote can't connect

* Settings → Remote control must have both *remote control* and *Allow phones & tablets* enabled. The phone needs to be on the same network; guest Wi-Fi often isolates devices.
* Allow RazNet through the Windows firewall for **private** networks. If the network is set to *Public*, change it to *Private* in Windows settings.
* "Wrong PIN": re-scan the QR code. Pressing *New PIN* disconnects every remote.

## OSC messages are ignored

* Check Settings → OSC & DMX out: the status shows the message count and the last address received.
* Senders must target this computer's IP and the configured port (8000 by default), over UDP.
* Buttons that send `0` on release only trigger on the `1`; that's intended.

## DMX output: the fixture or hazer doesn't respond

* Destination IP: the node's IP, or the broadcast address of the lighting network (for example `2.255.255.255` for 2.x Art-Net networks).
* The Net / Subnet / Universe must match the node's port. Some consoles and nodes count universes from 1.
* Check the channel numbers in the faders or the cue's DMX tab against the fixture's address.

## Beat detection is unstable

* Feed a clean signal: a line-level mix or a kick/bass subgroup works best.
* Adjust *Sensitivity*: lower it if beats are detected on hi-hats, raise it if beats are missed.
* For dependable tempo, use tap tempo or MIDI clock, then **Sync 1** on a downbeat.

## MIDI controller does nothing

* Settings → MIDI: *Enable MIDI control* must be on. The *Last message* field shows what the engine receives.
* If a specific input is selected but unplugged, RazNet falls back to all inputs.
* Close other software that opens the MIDI port exclusively; some Windows drivers allow only one client.

## Stream Deck keys show a warning triangle

The plugin couldn't reach the API. Enable *Settings → Remote control* in RazNet, and check that the port in the key's property inspector matches (7920 by default). An E-STOP key works whenever RazNet and its API are running.

## No audio / "media host not responding"

* Audio and LTC run in a hidden media host process. It restarts automatically if it crashes. Diagnostics → Inputs shows its state.
* LTC output silent:
  * check the device and level on the Timecode page;
  * output is disabled while the timecode source is LTC input;
  * LTC is only generated while the show clock is running.

## Timecode problems

* **MTC:**
  * Select the right MIDI input on the Timecode page and set the source to *MIDI Timecode*. MTC is decoded natively in the engine.
  * Check that the sender is transmitting quarter-frame messages.
  * The `fps` shown comes from the MTC stream.
* **LTC:**
  * Use a line-level input; the level meter should move. With a multi-channel interface, pick the channel whose per-input meter shows signal.
  * Windows / Chromium may only expose the first 2 channels of some drivers. If your LTC is on a higher input, route it to input 1/2 in the interface's mixer, or use its WDM multi-channel mode.
  * Disable Windows "enhancements" and AGC for that input. Mono, unprocessed audio is best.
  * If decoding is intermittent, raise or lower the input gain.
* **Offset:** show time = timecode − offset.
* **Show stops when timecode stops:** that's the loss action ("Stop after freewheel"). To keep running, choose "Keep running".
* **Drifts with audio:** set the source to *Audio track* so the audio is the master clock.

## Audio problems

* Files that won't decode: convert to WAV or MP3. FLAC and OGG are supported through Chromium's decoder.
* The output device can be changed in Settings → Audio.
* Audio jumps while scrubbing are normal: the player re-seeks whenever drift exceeds 80 ms.

## The engine restarted / "Engine offline"

* The supervisor restarts the laser engine if it crashes or stops responding for 3 s. Output is **disarmed** afterwards. Check Diagnostics for the cause.
* *Restart engine* in Diagnostics forces a restart.

## A page shows "This page hit an error"

A UI error was contained on that page; laser output is unaffected. Press *Reload page*, then report the logged stack trace from Diagnostics.

## Unit tests fail with "Cannot read properties of undefined (reading 'config')"

On Windows, vitest needs the current directory to use an upper-case drive letter (`C:\…`, not `c:\…`). Otherwise it loads two copies of itself. Run the tests from PowerShell or cmd after `cd C:\path\to\project`.

## Resetting

* Restore a backup: Settings → Database & backup.
* Full reset: close the app, then rename `Documents\RazNet Laser Studio`. A fresh example project is created on the next start.
