# User guide

## Interface overview

* **Safety bar (top, always visible):**
  * output state (DISARMED / ARMED / EMITTING / E-STOP);
  * Arm / Disarm and Blackout;
  * master intensity;
  * connected DACs, show clock and active show;
  * fault count;
  * the **E-STOP** button.
* **Navigation (left):**
  * Dashboard, Live Show, Timecode, Timeline Editor;
  * Frame Editor, Effects, Cue Library, Asset Library, Playlists;
  * Laser Setup, DAC Management, Settings, Diagnostics.
* **Two kinds of laser views:**
  * **Output monitor:** what the engine is actually sending to each DAC, after geometry, safety, optimisation and colour. It's labelled *EMITTING* / *not emitting*, *SIMULATED DAC* or *Helios hardware*.
  * **Preview · not output:** local editor and library previews. These never reach a DAC.

## Dashboard

The Dashboard shows:

* connected DACs and their stream state;
* laser output status and system status;
* the active show, current cue and playback position;
* projectors;
* a stage view of all projector outputs;
* quick controls: GO, Prev, Next, Pause, Fade out, Stop all, Blackout, E-STOP.

You can switch the active show here.

## Live Show

* **Cue banks:** tabs at the top. Use **＋** to add a bank.
* **Edit layout:**
  * set the number of rows and columns;
  * drag cues from the list onto slots;
  * drag slot to slot to swap;
  * click a slot to assign or clear it;
  * rename or delete the bank.
* **Cue buttons:**
  * Click or touch fires a cue. A button shows its thumbnail, key, trigger mode, a *stack* badge and a live intensity bar.
  * Right-click opens the cue editor.
  * Flash cues stay on only while held.
* **Transport:**
  * **GO** fires the next cue in the GO list. The GO list is set in Cue Library; if it's empty, GO uses the visible bank order.
  * **Prev / Next** step through the same list.
  * **Pause / Resume** freezes and continues all animations.
  * **Fade out** uses the default fade time; **Stop** cuts everything.
  * **Blackout** and **E-STOP**.
  * The **Speed** slider sets the master speed.
* **Transitions:** a non-stacked cue replaces the cues on the projectors it shares with them, using the cue's transition:
  * *Cut*;
  * *Crossfade* over the transition time;
  * *Fade through black*: out over half the time, then in.
  Stacked cues layer on top instead.
* **Quick access:**
  * graphics, animations, beams and imported ILDA files, fired instantly as temporary cues;
  * **Text:** type, then Enter to project;
  * **FX:** live effects layered over everything that's playing, with master *Zoom*, *FX amount* and *Colour* faders.
* **Playbacks panel** (right side): click a running cue to open its controls.
  * **Level:** that playback's own fader. Raising it starts the cue if it isn't running, and pulling it to zero stops it, like a lighting console playback. Firing the cue another way brings it back at full level.
  * **Brightness:** a dimmer that never starts or stops the cue.
  * **Zoom:** the centre of the fader is 100 %, the bottom 0 % and the top 200 %, scaled about the centre of the output. Double-click to reset. Safety size limits, zones and the output area still apply.
  * **Overlay FX:** effects added on top of just that playback, on top of the cue's own effects. They stay with the cue until you press *Reset playback*.
  * **FX amount:** dry/wet for the overlay FX. 0 % = no effect, 100 % = full effect.
  * **Colour:** bottom of the fader = the cue's own colours; then red → yellow → green → cyan → blue → magenta; the top tenth = white.
  * A playback with overlay FX, a colour or a lowered fader shows an **FX** badge.
  * **MIDI:** every fader has a *MIDI* button. Click it and move a fader or knob on your controller. Right-click it to clear the mapping.
* **Triggers:**
  * keyboard keys per cue, plus global hotkeys;
  * MIDI note or CC per cue (MIDI learn), plus MIDI faders for each cue's level, brightness, zoom, FX amount and colour;
  * touch or mouse;
  * Stream Deck, through hotkeys or the remote API;
  * timecode markers.

## Cue Library

* Search, filter by category, and group by category or group.
* Create, duplicate, delete, import and export (`.rzcues` includes the referenced animations).
* Preview the selected cue. **GO** sends it to the output.
* The **GO cue list** for the active show: drag cues in and reorder them.
* **Cue editor tabs:**
  * **General:** name, category, group, colour, description, tags.
  * **Content:** a generator (graphic, pattern, text or beam) with parameters, or an animation / ILDA asset.
  * **Effects:** an ordered effect stack, with presets.
  * **Playback:** speed, duration (0 = until stopped), intensity, fade in/out, transition and its time, loop, stack.
  * **Triggers:** mode (GO / Toggle / Flash), keyboard shortcut, MIDI learn.
  * **Output:** projectors (none = all), restrict to a DAC, scan-rate override.

## Timecode

* A large HH:MM:SS:FF display at 24, 25, 29.97 drop-frame or 30 fps.
* **Sources:**
  * **Internal:** the engine's own clock. Start, Pause, Stop and Seek control it.
  * **Audio track:** the show's audio is the master clock.
  * **MTC:** quarter-frame and full-frame SysEx from a MIDI input.
  * **LTC:** an audio input decoded in real time.
    * Choose the **audio interface**. ↻ refreshes the list; device names appear once Windows has granted audio access, which RazNet requests automatically.
    * Choose the **input channel** carrying LTC, for example input 3 of a multi-channel interface.
    * Press *Start LTC input*. A meter per input shows where the signal is: click the meter with signal to select that channel.
    * The decoded timecode and its status appear below.
* **Sync status:**
  * *LOCKED*;
  * *FREEWHEEL* – timecode dropped, and the engine is continuing on its own clock;
  * *LOST*;
  * *WAITING*.
* **Offset:** show time = incoming timecode − offset. For example, use 3600 for timecode that starts at 01:00:00:00.
* **On loss:** after the freewheel time, the show stops, stops and blacks out, or keeps running, as configured.
* **Timecode triggers:** actions at specific times – trigger a cue, stop all, blackout on/off, pause. They appear as ⚡ markers on the timeline.

## Timeline Editor

* **Tracks:**
  * Timecode (reference);
  * Audio (waveform);
  * any number of laser tracks, each with mute / solo / lock and projector assignment.
* **Blocks:**
  * *cue* – references a library cue;
  * *animation* / *text* – inline content;
  * *effect* / *colour fx* – applies effects to everything on that track's projectors while it's active.
* **Editing:**
  * Drag cues or block types from the right-hand panel onto a lane, or double-click a lane.
  * Drag to move, including between tracks. Drag edges to resize.
  * Shift-click to multi-select.
  * Delete, Ctrl+C / X / V, Ctrl+D (duplicate), Ctrl+Z / Ctrl+Y (undo / redo).
  * Snap to seconds or beats (set the BPM).
  * Zoom, scroll and set the timeline length.
* **Inspector:** start, end, duration, fade in/out, transition, speed, cue, content and effects.
* **Markers:** add one at the playhead and drag it. Give it a colour, label and action.
* **Audio:** select the Audio track, then *Import / assign audio*. Set the audio start offset, the volume, and *Set timeline length to audio*. Click the ruler to scrub.
* **Preview:** a local timeline preview (not output) plus the real output monitor. The engine renders the timeline when transport is playing, or when *Timeline ON* is set on the Timecode page.

## Frame Editor (ILDA editor and drawing tools)

* **Tools:**
  * Select (move, Shift to add to the selection);
  * Points (drag; double-click a segment to insert a point; Delete removes it);
  * Pencil (click points; double-click, Enter or right-click finishes);
  * Freehand;
  * Line, Rectangle, Circle, Ellipse;
  * Polygon / Star (set the number of sides);
  * Bézier (press for an anchor, drag for its handle);
  * Text (click to place).
* **Colour:**
  * new strokes;
  * the selected paths;
  * the selected point (Points tool).
* **Transform:** the selection, or the whole frame – move, rotate, scale, flip, open / close a path.
* **Point spacing:** resample paths with even point spacing.
* **Frames:**
  * add, duplicate, delete, reorder (drag or ◀ ▶);
  * per-frame duration, or the animation fps;
  * onion skin; play.
* **Files:**
  * Save (to the library);
  * New, Duplicate;
  * **Import ILDA** (formats 0, 1, 2, 4, 5);
  * **Export ILDA** (format 5 by default; Asset Library offers 0, 1, 4 and 5);
  * **Convert to cue**.

## Effects

* **Effects engine:** pick source content, build an effect stack and preview it. Then:
  * save it as a cue;
  * add it to an existing cue;
  * apply it as live FX;
  * save it as a preset.
* **Available effects:**
  * rotation, zoom, position, scaling, 3D spin;
  * oscillation, horizontal / vertical movement, circular movement, bounce;
  * wave distortion, morph;
  * mirror, flip, multiple copies, tunnel, kaleidoscope;
  * colour cycling, colour fade, colour gradient, colour override, hue shift;
  * pulsing, strobe, path chase.
* **Beam & live effects library:** beam fan, beam wave, rotating beams, pulsing beams, cone, light sheet and tunnel cone, plus patterns, geometric shapes and text.
  * Every one has sliders for speed, rotation, width, height, position, colour, intensity and duration.
  * **Run live** keeps the effect running while you adjust it.
  * Beam effects only output on projectors with beams permitted.

## Asset Library

* Graphics, animations, logos, text and imported ILDA files.
* Thumbnails; search, type, category, tags, favourites, *recently used* and sort.
* Drag `.ild` files onto the page to import them.
* Per asset: edit, make cue, GO, export ILDA (choose the format), delete, metadata.
* Tabs for **Beam effects**, **Custom effects** (presets) and **Cues**.

## Pattern packs, import & export

**Built-in packs** (Asset Library → *Pattern packs*):

* **Beam Pack (50):** fans, waves, rotating rings, cones, light sheets, tunnel cones, scanners, beam crosses, beam matrices (chase / checker / random / rows), spiral beams, twinkles, zigzags and ring chases.
  * These only output on projectors with beams permitted.
* **Light Sheet Pack (50):** stacked and scrolling layers, liquid-sky ripples, V and roof sheets, rotating blades and propellers, sheet fans, segment chases, scanning sheets and scissors.
  * Like all beam content, they only output on projectors with beams permitted.
  * Use masking zones and the output area to keep sheets above the audience.
* **Animated Pattern Pack (50):** shapes, tunnels, Lissajous figures, spirals, flowers, spirographs, DNA helixes, radar, equalisers, wave grids, sunbursts, a beating heart, infinity chases, morphs, kaleidoscopes and text.

Click a pattern to preview it, or send it to the output with **GO**.

**Install pack** adds the patterns to the Cue Library and lays them out as 5×5 cue banks (*Beams A/B*, *Patterns A/B*) in a **Pattern Library** show. Installing again updates the pack without duplicating it.

**Export as .rzpack** writes the pack to a file you can share.

**Import…** works in the Asset Library, Cue Library and Pattern packs tab:

* It accepts ILDA files (`.ild`), pattern packs (`.rzpack`), cue packages (`.rzcues`) and shows (`.rzshow`). You can select several files, or drop them onto the Asset Library.
* If an item already exists, choose:
  * **Replace** – update it to the imported version;
  * **Keep both** – import it under a new id; references between cues and animations are remapped automatically.

**Export:**

* **Cue Library → Export pack:** the selected cues or patterns, plus the animations they use, as a `.rzpack`.
* **Asset Library** (Ctrl-click to select several):
  * **Export pack** – the animations as a `.rzpack`;
  * **Export ILDA files** – one `.ild` per animation into a folder.
* **Bake / ILDA** (Cue Library):
  * Renders a cue (generator plus effects) into real frames, with your choice of length, frame rate and ILDA format.
  * **Save as animation** puts it in the Frame Editor for hand-editing. **Export ILDA** writes an `.ild` for other laser software.
  * Pick a length that covers one full cycle for a seamless loop.

## Playlists & shows

* **Shows:**
  * create, rename, organise into folders, duplicate, delete;
  * **Export** a portable `.rzshow` package – the show, its cues, animations and audio. Missing external assets are listed;
  * **Import** a `.rzshow` or `.rzcues` package.
* **Playlists:**
  * an ordered list of shows (drag to reorder);
  * auto-advance with a gap between shows;
  * play from any entry.

## Laser Setup (projectors)

Each projector has its own:

* **General:** name, enabled, DAC, channel, scan rate, max fps.
* **Geometry:** scale, offset, rotation, keystone, pincushion (bowed edges), invert X/Y, swap X/Y. If the test pattern's colour bars read blue–green–red from left to right, the output is mirrored: tick *Invert X*.
* **Colour:** RGB gains, gamma, minimum diode level, max brightness.
* **Scan optimisation (blanking behaviour):**
  * maximum lit and blank step;
  * blank dwell before and after jumps;
  * corner dwell and its angle;
  * colour shift.
* **Safety:** max size, static-beam protection, beam permission, and a visual **zone editor**:
  * The editor shows this projector's real output after geometry. *Show what is cut* dims the content that is removed.
  * **Masking zones:** drag on an empty area to draw a zone. Drag a zone to move it, and drag its edges or corners to resize it. Delete removes the selected zone. *Snap* uses a 0.05 grid.
  * **Output area:** the green box marks where this projector is allowed to draw. It doesn't have to be centred. Choose how the show relates to the box:
    * **Cut:** content keeps its size, and anything outside the box is blanked.
    * **Scale to fit:** the whole show is scaled uniformly into the box and centred.
    * **Stretch:** the whole show is stretched to fill the box.

    In every mode the scanners stay inside the box. Masking zones still apply at their absolute positions afterwards, so an audience zone stays put whatever mode you choose. Lines crossing a zone or area edge are cut exactly at that edge.
  * **Aim on laser (low-power aiming):** while armed, the real projector draws the output-area outline (green), the zone outlines (red) and a centre cross at 1–20 % power. Optionally it also draws the content, already masked. The outlines follow your edits live, so you can line the boxes up with the stage, balcony edges or cameras.
    * Power is hard-capped at 20 %.
    * Aiming switches off on disarm or E-STOP, and when you leave the editor.
    * The remote API and Art-Net cannot enable it.
  * The numeric list below the editor lets you fine-tune and rename zones.
* **Preview placement:** where the projector sits in the stage view.

The calibration preview runs the real output pipeline on a test pattern, a grid or any cue. **Output test pattern** sends a test pattern to the DAC; output must be armed.

## DAC Management

**Network DACs (IDN):** enable *Discover IDN network DACs* at the top of the page. RazNet then:

* broadcasts IDN-Hello scans on UDP 7255;
* finds the device's laser projector service;
* streams to it with IDN-Stream.

Add unicast IP addresses if your network blocks broadcasts. IDN DACs appear alongside Helios DACs and follow the same safety rules.

**Zones:** when several enabled projectors are assigned to one DAC, each one is rendered with its own geometry, colour, zones and beam permission, and the results are merged into that DAC's frame.


* Detected DACs, with hot-plug, Rescan, and the number of simulators.
* Per DAC:
  * driver, firmware, USB address and limits;
  * live fps / pps, frames and points sent, USB errors, last error;
  * **Lock / Enable output** (re-enabling is needed after a reconnect);
  * **Rename** (the name is stored in the Helios);
  * single-frame mode and shutter options;
  * projector assignment;
  * test output.

## Settings

Settings are grouped into:

* **Safety:** arm checklist, UI-freeze blackout, master limit, default fade.
* **Output & DAC**
* **Keyboard shortcuts:** global actions.
* **MIDI:** enable, input, MIDI learn for global actions, and **MIDI faders & knobs**: a list of every fader mapping (master or per cue: level, brightness, zoom, FX amount, colour), where you can add or remove them, even for cues that aren't playing. MIDI is read natively by the laser engine, so MIDI triggers and MTC keep working if the UI reloads.
* **Timecode:** defaults.
* **Audio:** output device.
* **Interface & preview:** glow, blanking preview, line width, button size, the setup wizard.
* **Remote control:** the local HTTP/WebSocket API.
* **Database & backup:** location, compact, automatic backup on exit, create / restore.

## Art-Net / DMX input

*Settings → Art-Net / DMX* lets a lighting console control the laser system as one DMX fixture, or as one fixture per projector.

* **Listening:** RazNet listens on UDP 6454 and answers ArtPoll, so consoles discover it as the node **"RazNet Laser"**.
* **Universe:** set it as Net / Subnet / Universe (a 15-bit port address) together with the DMX start address.
* **Colour pull (5 channels):** dimmer, red, green, blue, colour mix.
  * Mix 0 keeps the cue colours; mix 255 recolours everything with the console colour, keeping each point's brightness.
  * Use this when the lighting desk runs the colour and the laser operator runs the content.
* **Full control (16 channels):** everything in colour pull, plus:
  * bank and cue slot (a new value fires that slot; 0 releases it);
  * strobe, size, X / Y position, rotation angle and speed;
  * playback speed;
  * effect preset (from the Effects page, numbered alphabetically);
  * a control channel: pause, blackout, stop all, GO next, previous and an optional E-STOP.

  On modifier channels, 0 means "no change", so a console sending zeros doesn't distort the show.
* **One fixture per projector:** the fixtures are patched at consecutive addresses. A cue fired from projector *n*'s fixture runs only on projector *n*.
* **Signal loss:** after the timeout, RazNet either holds the last values, releases (ignores DMX and stops the cues DMX started), or blacks out.
* **Order of control:** cues / timeline → console (Art-Net) → operator live FX. The laser operator always has the final say.
* **Safety:** Art-Net **can never arm output**. Projector safety limits (zones, size, beams) are applied after DMX.

The tab shows the full channel chart and live channel values.

## Touch screen mode

Press **☝ Touch** in the top bar, or use *Settings → Interface → Touch screen mode*. The layout switches to one full-screen live surface:

* **Cue grid:** large buttons that fill the screen. Tap fires a cue; flash cues stay on while held.
* **Bank tabs** and a **show selector**.
* **Vertical faders** for master intensity and speed. Double-tap the speed fader to reset it to 1×.
* **Colour palette:** a live colour override over everything. *Cue colours* clears it.
* **Active cues** with large stop buttons, plus the output monitor.
* **Transport:** GO, PREV, NEXT, PAUSE, FADE OUT, STOP, BLACKOUT and a large **E-STOP**.
* **🔒 Locked / 🔓 Editing:** while unlocked, a long press (0.7 s) on a cue opens the cue editor. Lock it during shows.
* **Full screen** hides the window frame. **Desktop mode** returns to the normal interface.

Pinch-zoom is disabled so stray gestures can't rescale the UI.

## Beat sync & audio-reactive effects

The **Beat sync** panel is on the Live page; touch mode has a TAP button.

* **Tempo sources:**
  * **Tap tempo:** the TAP button, the Enter key, a MIDI mapping, OSC `/tap`, or TAP on the phone remote.
  * **Manual BPM.**
  * **MIDI clock:** 24 ppqn, with start / stop.
  * **Detect from audio.**
* **Sync 1** makes "now" the first beat. ◀ ▶ nudge the phase.
* **Auto GO every N beats** steps through the GO list in time with the music.
* **Audio analysis:**
  * Analyse the playing **show audio** or any **audio input** (device and channel).
  * The meters show level and bass, and a dot flashes on each detected beat.
  * *Sensitivity* sets how readily beats are detected.
* **Music effects** (Effects → Music), which follow the beat clock:
  * Beat Pulse, Beat Zoom Kick, Beat Strobe, Beat Colour Step, Beat Rotate Step;
  * Audio Level → Intensity, Audio Level → Size.
* Ableton Link isn't built in. Use a Link-to-MIDI-clock bridge, such as LinkToMIDI or Carabiner, and set the source to **MIDI clock**.

## Phone & tablet remote

1. Settings → Remote control: enable remote control and **Allow phones & tablets on the network**. RazNet creates a 6-digit PIN.
2. Scan the QR code, or open the address shown, on a phone or tablet on the same network.

The remote shows:

* the cue banks;
* GO, PREV, NEXT, PAUSE, FADE, STOP and BLACKOUT;
* master and speed faders;
* TAP with the BPM;
* a large **E-STOP**;
* the output state.

The screen stays awake while the remote is open.

**Security:**

* Every request from another device must carry the PIN.
* **New PIN** disconnects all remotes.
* Remotes can never arm output, reset an E-STOP or enable DACs.
* Use a private show network.

## OSC input

Settings → OSC & DMX out: enable OSC (UDP port, 8000 by default). Addresses (the `/raznet` prefix is optional):

```
/go  /next  /prev  /stopall [fadeMs]  /fadeout  /pause  /resume  /estop
/cue/<id or name>  (1 = GO, 0 = release)   /cue/<id or name>/stop   /bank/<bank#>/<slot#>
/blackout [0|1]  /master <0..1>  /speed <0..4>  /tap  /bpm <n>  /beat/resync
/timeline/play|pause|stop   /timeline/seek <sec>
```

This works with QLab, TouchOSC, Bitfocus Companion, lighting consoles and show control systems. OSC can never arm output.

## DMX output (Art-Net)

Settings → OSC & DMX out: enable DMX output, then set the destination (a node's IP or a broadcast address) and the universe.

* **Live faders** (for example haze and fan) appear on the Live page. Releasing a fader saves its value.
* **Cue DMX** (Cue editor → DMX): channel levels sent while a cue plays, faded with the cue's intensity. Use it for hazer bursts, fog shots or matching light cues. Timeline cue blocks send their cues' DMX too.
* Levels are merged highest-wins.
* If Art-Net input listens on the same universe, RazNet ignores its own packets.

## Commissioning a projector

Use Laser Setup → **Commission…** for the first power-up of real hardware. The wizard goes through:

1. **Projector & DAC:** choose the DAC and check that it's detected (it warns about simulators).
2. **Safety checks:** E-stop / interlock, key switch, clear area, beam heights, mounting, regulations.
3. **Low-power test:** arm output; RazNet sends a scanner test pattern at **1–30 % power**. A "No" answer gives troubleshooting tips.
4. **Orientation:** mirror, flip, swap and rotate until the **R** reads correctly in the top-left corner.
5. **Size & position:** scale, offset and rotation.
6. **Colour:** red, green, blue and white bars; balance the gains and set the minimum level.
7. **Scanner tuning:** scan rate, corner and blank dwell, and colour shift, with a checklist (sharp corners, no tails, no flicker, invisible blanking).
8. **Zones:** the zone editor with low-power aiming.
9. **Finish:** notes, and a **commissioning report** (Markdown) saved in `Documents\RazNet Laser Studio\Projects\Commissioning`. The projector is marked as commissioned.

The test pattern stops when the wizard closes.

## Updates

The installed app checks GitHub Releases at start-up and every 6 hours.

* A banner offers **Download**, then **Restart & install**. Installing is blocked while output is armed, and runs through the normal safe shutdown.
* Settings → Updates shows the status and lets you check manually.

## Undo / redo

Ctrl+Z / Ctrl+Y, or the **Undo / Redo** buttons at the bottom of the navigation bar, undo changes to:

* cues (create, edit, delete);
* projectors and calibration;
* shows, including the live bank layout and GO lists;
* settings.

Rapid slider changes are merged into one step. The Timeline and Frame Editor have their own undo history, also on Ctrl+Z / Ctrl+Y.

## LTC output

Timecode page → *SMPTE LTC output*:

* Enable *Generate LTC from the show clock*.
* Choose an output device, ideally a dedicated sound-card output, and set the level.

The LTC follows the show clock whatever its source (internal, audio or MTC), so lighting consoles, video servers or other laser systems can chase RazNet. Output is disabled while the source is LTC input, to avoid a loop.

## Stream Deck plugin

1. Install `release/net.raznet.laserstudio.streamDeckPlugin` by double-clicking it.
2. In RazNet, enable *Settings → Remote control*.
3. Drag RazNet actions onto keys:
   * **Cue** – choose the cue from the list; the mode is GO, Toggle, Flash (while held) or Stop;
   * **Bank slot**;
   * **GO**, **Previous**;
   * **Blackout**, **Pause / resume**;
   * **Stop all** (optional fade);
   * **Timeline transport**;
   * **EMERGENCY STOP**.

Keys light up to show live state: active cues, blackout, pause and E-stop. The plugin can never arm output.

## Remote control API (Stream Deck / Companion)

The API is disabled by default (Settings → Remote control). It listens on `127.0.0.1` only.

```
GET  /api/status                     full engine status (JSON)
GET  /api/cues                       cue list
POST /api/cue/<id>/go | stop | release
POST /api/bank/<bank#>/<slot#>/go    1-based bank and slot
POST /api/next | /api/prev | /api/pause | /api/resume
POST /api/stopall?fade=<ms>
POST /api/blackout/on | /api/blackout/off
POST /api/estop
POST /api/timeline/play | pause | stop
WS   /ws   status stream (4 Hz); accepts JSON commands such as {"t":"cueGo","cueId":"..."}
```

For a Stream Deck, use Bitfocus Companion (the *Generic HTTP* module) or a Stream Deck website / API plugin with these URLs. Alternatively, map Stream Deck keys to the keyboard hotkeys.

## Backups

* **Settings → Database & backup:** *Create backup now*, and restore from the list or from a file. Restoring backs up the current data first and then restarts the app.
* With *Automatic backup on exit*, a backup is written on every clean exit. The newest *N* are kept.
