# STEMBOT ESP8266 robot: connection sheet (two L298N drivers)

Your build: **NodeMCU V3 (ESP8266)**, **two L298N drivers** (front and rear), **4 yellow TT motors**, **11.1 V 3S Li-ion pack**.
Firmware: `esp8266/stembot_esp8266/stembot_esp8266.ino` (no changes needed for two drivers).

Both drivers get the **same 4 control signals**, because the front and rear wheels on each side always turn together.

## Diagram

```
  NodeMCU                FRONT L298N                 REAR L298N
  ───────                ───────────                 ──────────
  D1  ───────────────►   IN1  ───── jumper ─────►    IN1
  D2  ───────────────►   IN2  ───── jumper ─────►    IN2
  D5  ───────────────►   IN3  ───── jumper ─────►    IN3
  D6  ───────────────►   IN4  ───── jumper ─────►    IN4

  VIN ◄──────────────    +5V                         +5V   (not connected)
  GND ◄──────────────    GND  ◄──── wire ───────     GND

                         OUT1/OUT2 → LEFT FRONT      OUT1/OUT2 → LEFT REAR
                         OUT3/OUT4 → RIGHT FRONT     OUT3/OUT4 → RIGHT REAR

  Battery + ──► SWITCH ──► FRONT +12V  and  REAR +12V
  Battery − ─────────────► FRONT GND   and  REAR GND
```

## Every wire

### Control (NodeMCU → drivers)

| NodeMCU | Front L298N | Rear L298N |
|---|---|---|
| **D1** | IN1 | IN1 |
| **D2** | IN2 | IN2 |
| **D5** | IN3 | IN3 |
| **D6** | IN4 | IN4 |

For the rear driver, either run a second wire from the same NodeMCU pin, or a short jumper from the front driver's IN pin to the rear driver's same IN pin.

**Leave empty:** D0, D3, D4, D7, D8, RX, TX. Remove the old wires on D0, D7, RX and TX.

### Motors

| Driver | Terminal | Motor |
|---|---|---|
| Front | OUT1 + OUT2 | **Left front** |
| Front | OUT3 + OUT4 | **Right front** |
| Rear | OUT1 + OUT2 | **Left rear** |
| Rear | OUT3 + OUT4 | **Right rear** |

### Power and ground

| From | To |
|---|---|
| Battery **+** | **switch** → Front **+12V** and Rear **+12V** |
| Battery **−** | Front **GND** and Rear **GND** |
| Front **GND** | NodeMCU **GND** |
| Front **+5V** | NodeMCU **VIN** |
| Rear **+5V** | **nothing** |

### Jumpers on the drivers

| Jumper | Front | Rear |
|---|---|---|
| ENA | **on** | **on** |
| ENB | **on** | **on** |
| 5V (regulator, next to the power terminal) | **on** | on or off; its +5V stays unconnected either way |

## Rules

1. **All grounds joined:** battery −, front GND, rear GND, NodeMCU GND. Without that, the motors won't respond.
2. **Only the front driver's +5V goes to the NodeMCU, and only to VIN.** Never to 3V3, and never connect the two drivers' +5V terminals to each other.
3. **Switch the battery off while the USB cable is plugged in** (uploading code). Test on battery with the USB unplugged.
4. Full pack = 12.6 V, empty = about 9.9 V. Don't run it flat. Charge with a 3S balance charger only.

## First test (wheels off the ground)

1. Battery on, USB unplugged. Join the Wi-Fi **STEMBOT-ESP-xxxx** (password `stembot123`) and add the robot in the app (Add car → Add a Wi-Fi robot → `192.168.4.1`).
2. Hold **forward**: all 4 wheels turn forward. Let go: all stop at once.
3. Hold **spin left**: both left wheels turn backward, both right wheels forward.
4. If **one** wheel turns the wrong way: swap that motor's two wires on its OUT terminals.
5. If **both wheels on one side** turn the wrong way: set `FLIP_LEFT` or `FLIP_RIGHT = true` in the firmware (or swap those wires on both drivers).
6. If **spin left turns right**: set `SWAP_SIDES = true` in the firmware.

Full details (upload steps, battery and motor notes): [ESP8266_WIRING.md](ESP8266_WIRING.md).
