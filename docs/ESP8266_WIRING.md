# ESP8266 robot: wiring and setup

The 4-wheel robot with a **NodeMCU V3 (ESP8266)**, an **L298N** motor driver, 4 yellow TT gear motors and an **11.1 V 3S Li-ion pack (1200 mAh)**. It is driven by the same STEMBOT Control app as the micro:bit cars, over Wi-Fi instead of Bluetooth.

Firmware: [`esp8266/stembot_esp8266/stembot_esp8266.ino`](../esp8266/stembot_esp8266/stembot_esp8266.ino)

> Not sure it's an L298N? An L298N is the red or black board with a big black heatsink, a blue 3-screw power terminal, 2 green motor terminals, pins IN1 to IN4 and two jumpers marked ENA and ENB. If yours looks different (an L9110S or a TB6612), stop here and ask: the wiring is different.

## 1. Pin table (NodeMCU → L298N)

Using two drivers? Read this section and section 2, then section 2b.

| NodeMCU pin | GPIO | Goes to | Does |
|---|---|---|---|
| **D1** | GPIO5 | L298N **IN1** | left motors forward |
| **D2** | GPIO4 | L298N **IN2** | left motors backward |
| **D5** | GPIO14 | L298N **IN3** | right motors forward |
| **D6** | GPIO12 | L298N **IN4** | right motors backward |
| **VIN** | | L298N **+5V** terminal | powers the NodeMCU from the driver |
| **GND** | | L298N **GND** terminal | common ground (required) |

ENA and ENB: **leave both jumpers on.** The speed comes from PWM on IN1 to IN4.

### Why not D0, D3, D4 or D8

You had wires on D0, D1 and D2. D1 and D2 stay where they are. Move the other two to **D5 and D6**:

- **D0 (GPIO16)**: its PWM is unreliable on the ESP8266, and with ENA/ENB jumpered every IN pin needs PWM for speed control.
- **D3 (GPIO0), D4 (GPIO2)**: must be HIGH when the chip starts. A motor driver on them can make the robot twitch at power-on, or stop the board from booting.
- **D8 (GPIO15)**: must be LOW at start-up. Same problem.
- **D4** is also the blue LED, which the firmware uses to show "phone connected".

If you really want other pins, change `PIN_IN1` to `PIN_IN4` at the top of the firmware.

## 2. Motors (L298N → 4 TT motors)

The two motors on each side are wired **in parallel** (both red wires together, both black wires together):

| L298N terminal | Motors |
|---|---|
| **OUT1, OUT2** | left front + left rear |
| **OUT3, OUT4** | right front + right rear |

If one wheel turns the opposite way from its partner on the same side, swap **that motor's** two wires. If a whole side goes the wrong way, swap that side's wires on OUT1/OUT2 or OUT3/OUT4, or set `FLIP_LEFT` / `FLIP_RIGHT` to `true` in the firmware. If "spin left" spins right, set `SWAP_SIDES = true`.

## 2b. Using two L298N drivers (one motor per channel)

One L298N is enough for 4 TT motors (each motor draws well under the 2 A a channel can give), so the simple build above uses one and keeps the second as a spare. If you want to use both, give every motor its own channel. The NodeMCU still only needs **4 pins**: the second driver's inputs are wired to the **same** pins as the first, and the firmware doesn't change.

| | Driver A (front) | Driver B (rear) |
|---|---|---|
| IN1 | D1 | D1 (same wire, joined) |
| IN2 | D2 | D2 |
| IN3 | D5 | D5 |
| IN4 | D6 | D6 |
| OUT1, OUT2 | left **front** motor | left **rear** motor |
| OUT3, OUT4 | right **front** motor | right **rear** motor |
| ENA, ENB jumpers | on | on |
| +12V | battery + (after the switch) | battery + (after the switch) |
| GND | battery −, NodeMCU GND | battery −, joined to driver A GND |
| +5V | **NodeMCU VIN** | **leave unconnected** |

- Join each NodeMCU pin to both drivers with a short jumper from driver A's pin to driver B's pin (or a Y split).
- **All grounds must be joined:** battery −, driver A GND, driver B GND, NodeMCU GND.
- Only **one** driver's +5V goes to the NodeMCU. Never connect the two drivers' +5V terminals to each other.
- If a single wheel turns the wrong way, swap that motor's two wires on its driver.

## 3. Power

```
Battery +  ──[switch]──►  L298N  +12V terminal
Battery −  ─────────────►  L298N  GND terminal  ◄── NodeMCU GND
                           L298N  +5V terminal  ──► NodeMCU VIN
```

- **Put a switch on the battery + wire.** It's the only way to turn the robot off.
- **Common ground:** the battery −, the L298N GND and the NodeMCU GND must all be joined, or the motors won't respond.
- **5 V jumper (next to the power terminal): keep it ON.** The L298N's own 5 V regulator then makes 5 V for the NodeMCU. It's meant for up to about 12 V, and a full 3S pack is 12.6 V, so it's at the edge. It works, but if that small regulator gets too hot to touch, take the NodeMCU's power from a small 5 V buck converter (MP1584 or LM2596 set to 5 V) instead.
- **Never** connect the battery or the L298N +5V to the NodeMCU's **3V3** pin. Only to **VIN**.
- **USB and battery together:** while the USB cable is plugged in to upload code, switch the battery off (or unplug the VIN wire). Test the wheels on battery power with the USB unplugged and the wheels off the ground.

### Battery care (3S Li-ion)

- Full is 12.6 V, empty is about 9.9 V (3.3 V per cell). Don't run it below that: over-discharged Li-ion cells get damaged and can become unsafe. The app can't see the battery voltage yet.
- Charge it only with a proper 3S balance charger, never unattended.

### Motor voltage

TT motors are made for 3 to 6 V. The L298N drops about 2 V, so full speed on a full pack would still put about 10.5 V on them. The firmware limits the motor PWM to `MAX_DUTY = 650` (about 6.5 V average). If the robot is too slow, raise it a little at a time. If it barely moves at the lowest app speed, raise `MIN_DUTY`.

## 4. Upload the firmware (Arduino IDE)

1. **Board package:** File → Preferences → Additional boards manager URLs: `https://arduino.esp8266.com/stable/package_esp8266com_index.json`. Then Tools → Board → Boards Manager → install **esp8266** (3.x). Already installed on this PC (3.1.2).
2. **Library:** Tools → Manage Libraries → search **WebSockets** → install **WebSockets by Markus Sattler** (2.4 or newer; built and checked with 2.7.2).
3. Open `esp8266/stembot_esp8266/stembot_esp8266.ino`.
4. Tools → Board → **NodeMCU 1.0 (ESP-12E Module)**. Tools → Port → the COM port of the CH340 (install the CH340 driver if no port shows up).
5. Optional: change `AP_PASSWORD` (8+ characters) so nobody nearby can drive your robot.
6. Upload. Open the Serial Monitor at **115200** baud: it prints the robot's Wi-Fi name and the address `192.168.4.1`.

## 5. Drive it from STEMBOT Control

1. Switch the robot on. The robot makes a Wi-Fi network called **STEMBOT-ESP-xxxx** (password `stembot123` unless you changed it).
2. On the phone, join that Wi-Fi. Android will say it has **no internet**: choose **Stay connected** (or turn mobile data off), otherwise the phone may not talk to the robot.
3. In the app: **Add car → Add a Wi-Fi robot (ESP8266)** → leave the address as `192.168.4.1` → **Connect** → name it.
4. Drive it like a micro:bit car. In **Group drive** the robot drives together with the micro:bit cars that are connected over Bluetooth.

Where it works:

| App | ESP robot |
|---|---|
| Android app (APK) | should work, **not tested on a phone yet**. Rebuild it with `npm run cap:android` (or `npx cap sync android` before Gradle) so the new settings get in |
| `npm run dev` on a computer, open http://localhost:5173 | yes (the computer must be on the robot's Wi-Fi) |
| Hosted web app on an `https://` address | **no**: browsers block `ws://` from `https://` pages |
| iPhone app | not tested (local-network permission added, but iOS may still block `ws://`) |

The blue LED on the NodeMCU is on while a phone is connected.

## 6. What the robot does with each command

The robot speaks the same text commands as the micro:bit cars ([PROTOCOL.md](PROTOCOL.md)), over a WebSocket on port 81.

| Command | Robot |
|---|---|
| `w<speed>` / `s<speed>` | both sides forward / backward |
| `a<speed>` / `d<speed>` | spin left / right on the spot |
| `w<speed>,l` etc. | curve: the wheels on that side run at 40 % |
| `x` | stop |
| `?` | answers `C:esp1.0,0,0,0,0` (no distance sensor, horn, compass or mic, so the app hides those options) |
| anything else | ignored |

Safety: the motors stop if no drive command arrives for **250 ms** (the app repeats it every 80 ms while you hold a button), when the phone disconnects or goes silent (ping every 2 s), and at power-on.

## 7. First test checklist

1. Wheels off the ground (robot on a box).
2. Battery on, USB unplugged. The Wi-Fi `STEMBOT-ESP-…` appears on the phone.
3. Connect in the app. The blue LED turns on.
4. Hold forward: all 4 wheels turn forward. Let go: they stop at once.
5. Hold left: left wheels back, right wheels forward.
6. Hold forward, then switch the phone's Wi-Fi off: the wheels stop within about a quarter of a second.
7. Fix any wrong-way wheel (section 2), then put it on the floor.
