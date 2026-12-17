# STEMBOT car protocol (app side)

Source of truth: firmware v2.0 silent (`stembot_fw_boardA.ts`, `stembot_fw_boardB.ts` in the repo root; reverted from v2.3 on Dec 4 2026, so the v2.1 to v2.3 sections below describe commit `dcd17e8`) and the GATT log from the real car (Nov 2026). Code: `src/protocol/`.

## Link

| Item | Value | Status |
|---|---|---|
| Board | BBC micro:bit V2, MakeCode, official Bluetooth extension, "No Pairing Required" | OBSERVED |
| Name filter | prefix `BBC micro:bit` | OBSERVED |
| Service | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` (UART) | OBSERVED |
| App → car | `6e400003-…` write / write-without-response | OBSERVED (docs label it the other way) |
| Car → app | `6e400002-…` indicate | OBSERVED |
| Max write | 20 bytes | per brief |

## Commands (app → car)

One command per write, ending in `\n`, at most 20 bytes.

| Text | Meaning | Sent by the app when |
|---|---|---|
| `w<speed>` | forward | holding forward (keep-alive every 80 ms) |
| `s<speed>` | backward | holding back |
| `a<speed>` | spin left | holding left / spin pulse |
| `d<speed>` | spin right | holding right / spin pulse |
| `w<speed>,l` / `,r`, `s<speed>,l` / `,r` | diagonal: curve to that side (the wheel on that side runs at 40%). Added to silent v2.0 on Dec 4 2026; older firmware should drive straight | two keys, a joystick corner or a corner arrow |
| `x` | stop | release, STOP, blur, tab hidden, app pause, lock, disconnect, and on lift only for cars with "Stop when lifted" on |
| `?` | capability query; car replies `C:<version>,<hasUltrasonic>,<hasHorn>` | once after connecting |
| `h`, `l` | honk, locate | only if the car answered `?` with `hasHorn=1` |
| `i1` / `i0` | lift-off stop on / off. **Car default off** (a lifted car keeps driving). Resets to off on disconnect | ~300 ms after the first `x` of every (re)connect, and when the user flips the car's "Stop when lifted" |
| `o<cm>` / `o0` | forward obstacle stop at 10–100 cm / off. Resets on disconnect | after (re)connect only if the user set it; `o0` when the user turns it off |
| `m1` / `m0` | car sounds on / off (v2.1, car default on, resets on disconnect) | after every (re)connect, and when Settings → Car sounds changes |
| `k1` / `k0` | clap commands on / off (v2.1, default off, resets on disconnect) | after (re)connect if the car's Clap commands switch is on, and when it changes |
| `f<cm>,<speed>` / `b<cm>,<speed>` | step about `cm` (1–100) forward / back holding the compass heading (v2.2) | Step forward / Step back quick commands and voice ("step forward"), 10 cm at the car's speed |
| `r1` / `r0` | wheels reversed at runtime (v2.2, resets on disconnect; combined with compiled `FLIP`) | after (re)connect and when "Reverse wheels" changes, **only once this session's `C:` reply says 2.2+** |

Unknown letters are ignored by the car and do not refresh its watchdog (firmware v2, verified in source).

- Speed is always sent inline (`w700`), clamped to 200..1023. The app never uses `q`/`e`, so the app is the single source of truth for speed. Keys Q/E change the per-car speed stored in the app by 100.
- Per-car effective speed = car speed × mode (Slow 0.6, Normal 1.0, Turbo 1.4), clamped.
- Reverse wheels (per car, in the app): `w↔s`, `a↔d`. Firmware also has a `FLIP` constant; use one or the other, not both.

## Timing and the command layer (`src/control/CarLink.ts`)

- The car stops itself if no drive letter arrives for 250 ms. While a control is held the app resends every 80 ms.
- One write in flight per car. While it is in flight only the newest command waits; older ones are dropped and counted ("Replaced (newest wins)" in dev options).
- A write that takes longer than 600 ms is abandoned so a later `x` is not stuck behind it. A failed `x` is retried once.
- Each car has its own link, so a slow car never delays a fast one (unit-tested with 200 ms vs 5 ms fake links).

## Telemetry (car → app)

`D:<cm>,<irL>,<irR>,<air>\n` about every 150 ms (OBSERVED: `D:12,0,0,0`).

| Field | Meaning | App handling |
|---|---|---|
| `cm` | ultrasonic distance | `0` → "No echo" (never "0 cm"); > 500 → line rejected |
| `irL`, `irR` | bottom IR, 1 = no floor | shown in dev options |
| `air` | 1 = lifted. Reported whether or not the car stops | if that car's "Stop when lifted" is on: app sends `x`, blocks drive, shows "Lifted: stopped". If off (default): car stays drivable, calm "Lifted (still drivable)" |

Parsing (`src/protocol/telemetry.ts`): lines are reassembled across BLE chunks, buffer capped at 64 chars, non-printable bytes rejected, strict regex per line type, unknown lines only logged. The firmware v2 handshake reply `C:<version>,<hasUltrasonic>,<hasHorn>` is parsed, stored per car, and shown raw in dev options.

## Firmware v2 settings and reconnects (`src/control/fleet.ts`)

1. Connect → `x` (known state) → `?`.
2. 300 ms later → `i1` or `i0` (always) and `o<cm>` (only if set). Both reset on the car whenever the link drops, so this runs after every reconnect.
3. Dev options → Live data → "Sent to each car" shows the last `i`/`o` sent per car and the raw `C:` reply.

Per board (from the firmware files): Board A `FLIP = false`, `HAS_ULTRASONIC = 1`; Board B `FLIP = true`, `HAS_ULTRASONIC = 0`. With firmware `FLIP` set, keep the app's "Reverse wheels" off for that car, or they cancel out. Obstacle stop is hidden in the app for cars that report `hasUltrasonic = 0`.

## Firmware v2.1 additions

| Line (car → app) | Meaning | App handling |
|---|---|---|
| `C:<ver>,<us>,<horn>,<compass>` | 4th field = has compass (v2.1). 3-field replies still accepted | compass and clap options appear only for cars that report a compass |
| `M:<heading>,<pitch>,<roll>,<bump>` | ~6.7 Hz. heading 0–359 or `-1` (not calibrated: press A on the car); pitch/roll −180..180; bump 1 = jolt since the last line | compass dial on Drive (per-car "north" offset), heading per car in Group, bump = haptic + radar flash |
| `K:<claps>` | a clap command started on the car (1 = forward 1 s, 2 = turn right 90°, 3 = turn around) | "heard N claps" chip on Drive, screen-reader announcement |

Command queue rule (`CarLink`): drive and stop lines are newest-wins; settings lines (`i o m k ? h l` and dev raw) queue in order and are never dropped; a waiting stop is always written first. (Before v2.1 a burst like `i1 o20 m1` could lose `o20`; caught by a unit test.)

Car buttons: **A** = calibrate compass (motors held off; the firmware never reads the heading before this, because MakeCode's `compassHeading()` starts the calibration game by itself). **B** = emergency stop.

Sound: firmware v2.1 calls `pins.setAudioPinEnabled(false)` and `music.setBuiltInSpeakerEnabled(true)` (verified in the pxt-microbit source) so tones play on the built-in speaker only and never on P0 (a wheel pin) or P1/P2 (ultrasonic).

## Firmware v2.2 additions

**Heading-hold steps** (`f`/`b`): the car locks its compass heading and every 20 ms speeds one wheel and slows the other in proportion to the error (`STEP_KP` 12 speed units per degree, capped at 300). Turning rate follows (left − right) in both directions of travel, so the same correction works forward and back. Distance: the ultrasonic gap to whatever is ahead shrinks (forward) or grows (back) by the step length; with nothing within 300 cm the step is timed from `STEP_CM_PER_S` (25 cm/s at speed 700, TO VALIDATE per car). Ends: done, obstacle (never closer than 10 cm or the set obstacle stop), lifted, time cap, or cancelled by any drive letter / STOP / button / link loss. Result: `S:<cm>,<d|o|l|t|x>`.

**Runtime wheel flip** (`r`): before v2.2 the app's "Reverse wheels" swapped letters on the phone, so the firmware never knew and its forward-only logic (obstacle stop, steps) looked the wrong way on such cars. From v2.2 the app sends `r1` instead and stops swapping, so every sensor rule works in the car's real directions. The app decides from the live `C:` reply only, never from saved data, so an older car can never end up unswapped. Board B already has `FLIP = true` compiled; leave its Reverse wheels off.

Both boards now have `HAS_ULTRASONIC = 1` (owner, Nov 22 2026).

## Firmware v2.3: microphone off, panic 070

On the cars, v2.1/v2.2 showed a sad face, a long beep and **070** at boot. CODAL panic 70 is `DEVICE_CPU_SDK`, raised only by the Bluetooth manager: a **SoftDevice assert** (the Nordic Bluetooth radio firmware missed its timing). Known cause: the micro:bit runtime's audio output code disables interrupts while Bluetooth advertises (open or paired), tracked in CODAL issue #506 / pxt-microbit #6629. The fix is in runtime v0.3.5, which current MakeCode (v9.x) builds with, but the CODAL team noted other code paths may need the same fix.

v2.3 therefore:
- `USE_MIC = 0`: the microphone is never started (`input.setSoundThreshold` / `input.onSound` are not called). `k` is ignored. The `C:` reply gains a 5th field, hasMic (`C:2.3,1,1,1,0`), and the app hides Clap commands for cars that report 0.
- `USE_SOUND = 0` (changed Nov 25 2026): with sound on, Car A still crashed with a loud beep every time it connected (OBSERVED from both the phone app and the Raspberry Pi), so the cars are now silent. The `C:` reply reports hasHorn 0 (`C:2.3,1,0,1,0`), and the app hides honk and car sounds. `pins.setAudioPinEnabled(false)` still runs, so audio can never reach the P0 wheel pin.
- Pairing: a project left on MakeCode's default "JustWorks pairing" only advertises to devices it has paired with. To pair a new device (such as the Pi), hold A+B, press and release reset, keep holding until the pairing pattern shows, then pair from that device.
- Build with the current MakeCode editor (makecode.microbit.org); an old project may be pinned to an older editor/runtime.

## Wi-Fi robots (ESP8266, Dec 2026)

ESP8266 robots have no Bluetooth. They make their own Wi-Fi network (`STEMBOT-ESP-xxxx`) and run a WebSocket server at `ws://192.168.4.1:81`. Over it they speak the same lines as the cars above (`w s a d` with speed and optional `,l`/`,r`, `x`, `?`), with the same 250 ms watchdog, and send `D:0,0,0,0` every 150 ms. They answer `?` with `C:esp1.0,0,0,0,0`: the non-numeric version keeps wheel reversal in the app (no `r1`, no steps), and every option a micro:bit sensor needs is hidden.

App side: `src/transport/WifiTransport.ts`, chosen per car by `transportFor(car.source)` (`source: 'wifi'`, deviceId = the `ws://` address). Added from Add car → "Add a Wi-Fi robot". Blocked by browsers on `https://` pages (mixed content), so it works in the Android app (mixed content + cleartext allowed for this) and on `http://localhost`. CSP `connect-src` allows `ws:`. Wiring and setup: [ESP8266_WIRING.md](ESP8266_WIRING.md).
