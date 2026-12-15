# Safety system

Safety is part of the core design, not an add-on. This document describes what the software does and what it can't do.

## What the software cannot do

Software can't guarantee safe laser operation. A USB cable fault, a frozen operating system or a DAC firmware fault can leave a projector emitting. Every installation **must** have:

* a hardware emergency stop or interlock that cuts laser emission independently of the computer;
* a key switch and a competent operator present whenever the lasers are powered;
* projector placement and termination so that beams can't reach the audience above MPE (no audience scanning unless a professional assessment allows it);
* compliance with local regulations, such as IEC 60825-1, national laser show rules, venue requirements and variances.

## Output states

| State | Meaning |
|---|---|
| **DISARMED** | Default after start-up. DACs receive blanked frames with the scanners centred and the shutter closed. The output monitor still shows what *would* be emitted (safe preview). |
| **ARMED** | The operator confirmed the safety checklist. Content is emitted on DACs that are enabled. |
| **EMITTING** | Armed and at least one projector currently has lit points. The pill pulses red. |
| **BLACKOUT** | Software blackout: everything keeps running, but the DACs get blank frames and the shutter is closed. |
| **EMERGENCY STOP** | Latched. Everything is stopped and output is disarmed. |

## Emergency stop

You can trigger it from:

* the red **E-STOP** button, which is always visible;
* the `Escape` key in the app (configurable, and works even while typing);
* the **Pause/Break** key system-wide, even when RazNet doesn't have focus;
* the Dashboard or Live page E-STOP buttons, a MIDI mapping, or the remote API (`POST /api/estop`).

The E-stop request is sent **twice**: directly to the engine over its MessagePort, and through the main process. Either path is enough.

When the engine receives it, it:

1. latches the E-stop and disarms output;
2. kills every live cue and pauses the timeline;
3. immediately sends **Stop** (`0x01`) and **Shutter closed** (`0x02 0`) to every DAC, outside the normal frame loop;
4. keeps the DACs fed with blanked frames afterwards.

Resetting the E-stop does **not** re-arm. The operator has to arm again, with the checklist.

## Never automatic re-emission

| Event | Behaviour |
|---|---|
| Application start or crash recovery | The engine always starts disarmed. Opening a Helios immediately sends Stop and Shutter closed. |
| Engine crash or hang | The main process watchdog (ping every 500 ms, 3 s timeout) kills and restarts the engine, which comes back **disarmed**. The UI shows a banner. |
| Main process hang | The engine's supervisor watchdog triggers an E-stop if it isn't pinged for 4 s. |
| DAC disconnect | Logged and shown as a fault. Its output loop stops. |
| DAC reconnect | The DAC comes back **LOCKED** (blank) until an operator re-enables it in DAC Management, even if the system is armed. |
| Power loss | Equivalent to a fresh start, so disarmed. |
| Timecode loss | Freewheel for the configured time, then *pause*, *pause + blackout* or *continue*, as configured. |
| UI freeze (optional) | Settings → Safety → *Blackout if the UI stops responding*. |

## Hardware-level watchdog: single-frame mode

With *single-frame mode* on (the default, per DAC), every frame is sent with the Helios `SINGLE_MODE` flag. The DAC plays each frame **once** instead of repeating it. If the engine stops sending frames for any reason, the DAC stops by itself instead of looping the last frame.

The engine also makes every frame **end on blanked points**, so a DAC that stops always parks with the laser off.

## Output restrictions (per projector)

* **Max output size:** clamps the scan angle; points outside are blanked.
* **Masking zones:** rectangles where points are always blanked (audience, balconies, cameras). Draw them by dragging in Laser Setup → Safety.
* **Output area:** a rectangle (it can be off-centre) outside which output is blanked, with the scanner position clamped inside it.
* **Low-power aiming:** draws the zone and output-area outlines on the real laser at no more than 20 % power, so zones can be aligned with the room. It needs armed output, can only be started from the operator UI, and ends on disarm, E-STOP or leaving the editor.
* **Beam permission:** beam generators (fans, cones, sheets, rotating and pulsing beams) are only rendered on projectors with *Allow beams* enabled, which needs a confirmation. Otherwise the content is dropped and flagged as "beams blocked".
* **Static-beam protection:** if the beam permission is off, any frame whose lit area is smaller than the *minimum lit extent* is blanked. This also catches a graphic that's been zoomed down to a point.
* **Max brightness** per projector and a global **master intensity limit**.
* The **remote API can never arm**, reset an E-stop or enable DACs.
* **OSC and the phone remote can never arm** either. The phone remote needs a PIN from any other device, and a new PIN disconnects every remote.
* **The commissioning test pattern** is power-capped (1–30 %). It can only be started from the operator UI and stops when the wizard closes.
* **Updates** are never installed while output is armed, and only ever through the safe shutdown.
* **Art-Net can never arm** either. It controls content, colour and intensity only, and its E-STOP on control channel 250–255 is off unless enabled. Art-Net signal loss can be set to black out. Projector limits apply after DMX, and the operator's live FX apply after the console.

## Health monitoring and fault detection

* Output stall watchdog: an armed DAC that hasn't been written to for 1 s raises a fault.
* USB error counters and the last error are tracked per DAC.
* Engine tick and render time are shown on the Dashboard and Diagnostics pages.
* Render errors are caught per frame. A failing frame is replaced with a blank frame and logged.
* Every safety event is written to `Logs\engine.log`.

## Safe shutdown

Closing the window sends a shutdown to the engine. The engine disarms, kills all cues, sends Stop and Shutter closed to each DAC and releases USB. Only then does the application exit (with a 2.5 s hard limit).

## Safe recovery procedure

1. Press E-STOP, and use the hardware E-stop as well if anything is unexpected.
2. Find the cause using Diagnostics: the log, faults, DAC states and safety events.
3. Fix it: projector position, zones, the cue, the cabling.
4. Press **Reset E-Stop**. Output stays disarmed.
5. If a DAC reconnected, re-enable it in DAC Management.
6. Check the output monitor while disarmed.
7. Arm, confirming the checklist, and resume.
