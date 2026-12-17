/*
 * STEMBOT ESP8266 robot firmware, v1.1 (soft start, gentler spins)
 *
 * Board : NodeMCU V3 (ESP8266, CH340 USB). Arduino board setting: "NodeMCU 1.0 (ESP-12E Module)".
 * Driver: L298N (IN1..IN4, ENA/ENB jumpers left ON so the IN pins carry the speed PWM).
 * Motors: 4 yellow TT gear motors, the two on each side wired in parallel.
 * Power : 3S Li-ion pack, 11.1 V nominal (12.6 V full), 1200 mAh.
 *
 * Wiring: see docs/ESP8266_WIRING.md in the STEMBOT app repo.
 *
 * How it talks to the STEMBOT Control app
 * ---------------------------------------
 * The ESP8266 has no Bluetooth, so the robot makes its own Wi-Fi network (default
 * "STEMBOT-ESP-xxxx", password below). The phone joins that network and the app opens a
 * WebSocket to ws://192.168.4.1:81. Over it the robot speaks the SAME text commands as the
 * micro:bit cars (docs/PROTOCOL.md), so the app drives both kinds the same way:
 *
 *   w<speed>  forward          s<speed>  backward      (speed 200..1023)
 *   a<speed>  spin left        d<speed>  spin right
 *   w<speed>,l / w<speed>,r / s<speed>,l / s<speed>,r   curve to that side
 *   x         stop
 *   ?         capability query, answered with "C:esp1.0,0,0,0,0"
 *
 * Safety: the motors stop if no drive letter arrives for 250 ms (the app re-sends every
 * 80 ms while a button is held), when the phone disconnects, and at boot.
 * Any other letter (i, o, m, k, r, h, l, ...) is ignored and does NOT feed the watchdog.
 *
 * Library needed: "WebSockets" by Markus Sattler (Arduino Library Manager), 2.4 or newer.
 * Board package : "esp8266" by ESP8266 Community, 3.x.
 */

#include <ESP8266WiFi.h>
#include <WebSocketsServer.h>

// ----------------------------------------------------------------------------------------
// Settings you may want to change
// ----------------------------------------------------------------------------------------

// Wi-Fi password of the robot's own network (8+ characters). Change it so other people
// nearby cannot drive your robot.
static const char *AP_PASSWORD = "stembot123";

// Optional: join an existing Wi-Fi network (home router or phone hotspot) instead of making
// one. Leave HOME_SSID empty to keep the robot's own network (recommended, address is always
// 192.168.4.1). If set, the robot prints its address on the Serial Monitor at 115200 baud.
static const char *HOME_SSID = "";
static const char *HOME_PASSWORD = "";

// Motor pins. Recommended: D1, D2, D5, D6 (no boot-strapping pins, all do PWM).
// Avoid D3 (GPIO0), D4 (GPIO2) and D8 (GPIO15): they decide how the chip boots.
// Avoid D0 (GPIO16) for a motor pin: its PWM is unreliable.
static const uint8_t PIN_IN1 = D1; // left motors, forward
static const uint8_t PIN_IN2 = D2; // left motors, backward
static const uint8_t PIN_IN3 = D5; // right motors, forward
static const uint8_t PIN_IN4 = D6; // right motors, backward

// If one side drives the wrong way, set it to true (or swap that side's motor wires).
static const bool FLIP_LEFT = false;
static const bool FLIP_RIGHT = false;
// If left and right are swapped (spin left turns right), set this to true.
static const bool SWAP_SIDES = false;

// Motor voltage limit. Yellow TT motors are made for 3 to 6 V. A full 3S pack is 12.6 V and
// the L298N drops about 2 V, so full PWM would put ~10.5 V on them and wear them out fast.
// MAX_DUTY 650 of 1023 is about 6.5 V average at full speed. Raise it slowly if you want more.
static const int MAX_DUTY = 650;
// Lowest duty that still makes the wheels turn on the floor (app speed 200 maps to this).
static const int MIN_DUTY = 300;

// Spinning on the spot drags all 4 tyres sideways and pulls the most current. That current
// can pull the battery voltage down far enough to reset the NodeMCU. Spins run at this
// percentage of the drive speed. Lower it if the board still resets when turning.
static const int SPIN_PERCENT = 70;
// Soft start: motor power changes by at most RAMP_STEP every RAMP_MS (0 to full in ~0.15 s),
// so the motors never all jump to full current at once. Stopping is always instant.
static const int RAMP_STEP = 45;
static const uint32_t RAMP_MS = 10;

// ----------------------------------------------------------------------------------------
// Protocol constants (keep in step with the app, docs/PROTOCOL.md)
// ----------------------------------------------------------------------------------------

static const char *FW_CAPS = "C:esp1.0,0,0,0,0"; // version, ultrasonic, horn, compass, mic
static const uint32_t WATCHDOG_MS = 250;
static const uint32_t TELEMETRY_MS = 150;
static const int SPEED_MIN = 200;
static const int SPEED_MAX = 1023;
static const int CURVE_PERCENT = 40; // inner wheel speed on a diagonal, like the micro:bit cars
static const uint16_t WS_PORT = 81;

// ----------------------------------------------------------------------------------------

WebSocketsServer ws(WS_PORT);
int8_t activeClient = -1;       // only one phone drives at a time; the newest one wins
uint32_t lastDriveAt = 0;
bool moving = false;
uint32_t lastTelemetryAt = 0;
uint32_t lastRampAt = 0;
int targetLeft = 0, targetRight = 0; // where the motors are heading
int nowLeft = 0, nowRight = 0;       // what they get right now (ramped)

// Signed duty: + forward, - backward, 0 coast.
static void driveSide(uint8_t pinFwd, uint8_t pinBack, int duty) {
  if (duty > 0) {
    analogWrite(pinBack, 0);
    analogWrite(pinFwd, duty);
  } else if (duty < 0) {
    analogWrite(pinFwd, 0);
    analogWrite(pinBack, -duty);
  } else {
    analogWrite(pinFwd, 0);
    analogWrite(pinBack, 0);
    digitalWrite(pinFwd, LOW);
    digitalWrite(pinBack, LOW);
  }
}

static void setWheels(int left, int right) {
  if (SWAP_SIDES) {
    int t = left;
    left = right;
    right = t;
  }
  if (FLIP_LEFT) left = -left;
  if (FLIP_RIGHT) right = -right;
  driveSide(PIN_IN1, PIN_IN2, left);
  driveSide(PIN_IN3, PIN_IN4, right);
}

// Instant stop: no ramp, safety first.
static void stopMotors() {
  targetLeft = targetRight = nowLeft = nowRight = 0;
  setWheels(0, 0);
  moving = false;
}

static int stepToward(int now, int target) {
  if (now < target) return min(now + RAMP_STEP, target);
  if (now > target) return max(now - RAMP_STEP, target);
  return now;
}

static void rampMotors() {
  const int l = stepToward(nowLeft, targetLeft);
  const int r = stepToward(nowRight, targetRight);
  if (l == nowLeft && r == nowRight) return;
  nowLeft = l;
  nowRight = r;
  setWheels(nowLeft, nowRight);
}

// App speed 200..1023 -> motor duty MIN_DUTY..MAX_DUTY.
static int dutyFor(int speed) {
  speed = constrain(speed, SPEED_MIN, SPEED_MAX);
  return MIN_DUTY + (long)(speed - SPEED_MIN) * (MAX_DUTY - MIN_DUTY) / (SPEED_MAX - SPEED_MIN);
}

static void reply(uint8_t client, const char *line) {
  String out(line);
  out += '\n';
  ws.sendTXT(client, out);
}

// One command line without the newline, e.g. "w700", "s650,l", "x", "?".
static void handleLine(uint8_t client, const char *line) {
  if (line[0] == '\0') return;
  const char letter = line[0];

  if (letter == 'x') {
    stopMotors();
    return;
  }
  if (letter == '?') {
    reply(client, FW_CAPS);
    return;
  }
  if (letter != 'w' && letter != 's' && letter != 'a' && letter != 'd') return; // ignored, no watchdog feed

  // Parse "<digits>[,l|,r]". Reject anything else so a garbled line never moves the robot.
  int speed = 0;
  int i = 1;
  int digits = 0;
  while (line[i] >= '0' && line[i] <= '9' && digits < 4) {
    speed = speed * 10 + (line[i] - '0');
    i++;
    digits++;
  }
  if (digits == 0) return;
  char curve = 0;
  if (line[i] == ',') {
    curve = line[i + 1];
    if ((curve != 'l' && curve != 'r') || line[i + 2] != '\0') return;
  } else if (line[i] != '\0') {
    return;
  }

  int duty = dutyFor(speed);
  if (letter == 'a' || letter == 'd') duty = duty * SPIN_PERCENT / 100;
  int left = 0, right = 0;
  switch (letter) {
    case 'w': left = duty; right = duty; break;
    case 's': left = -duty; right = -duty; break;
    case 'a': left = -duty; right = duty; break;
    case 'd': left = duty; right = -duty; break;
  }
  if (curve == 'l' && (letter == 'w' || letter == 's')) left = left * CURVE_PERCENT / 100;
  if (curve == 'r' && (letter == 'w' || letter == 's')) right = right * CURVE_PERCENT / 100;

  targetLeft = left;
  targetRight = right;
  moving = true;
  lastDriveAt = millis();
}

static void handleText(uint8_t client, const uint8_t *payload, size_t len) {
  // A message may hold one or more newline-terminated commands. Max 20 bytes per command.
  char line[24];
  size_t n = 0;
  for (size_t i = 0; i < len; i++) {
    const char c = (char)payload[i];
    if (c == '\n' || c == '\r') {
      line[n] = '\0';
      handleLine(client, line);
      n = 0;
    } else if (n < sizeof(line) - 1) {
      line[n++] = c;
    } else {
      n = 0; // too long: drop it
    }
  }
  if (n > 0) {
    line[n] = '\0';
    handleLine(client, line);
  }
}

static void onWsEvent(uint8_t client, WStype_t type, uint8_t *payload, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      // Newest phone wins: drop the old one so a reconnect after a Wi-Fi blip always works.
      if (activeClient >= 0 && activeClient != (int8_t)client) ws.disconnect(activeClient);
      activeClient = (int8_t)client;
      stopMotors();
      digitalWrite(LED_BUILTIN, LOW); // LED on = phone connected
      Serial.printf("Phone %u connected\n", client);
      break;
    case WStype_DISCONNECTED:
      if ((int8_t)client == activeClient) {
        activeClient = -1;
        stopMotors();
        digitalWrite(LED_BUILTIN, HIGH);
      }
      Serial.printf("Phone %u disconnected\n", client);
      break;
    case WStype_TEXT:
    case WStype_BIN:
      if ((int8_t)client != activeClient) return;
      handleText(client, payload, len);
      break;
    default:
      break;
  }
}

static void startWifi() {
  WiFi.persistent(false);
  if (strlen(HOME_SSID) > 0) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(HOME_SSID, HOME_PASSWORD);
    Serial.printf("Joining %s", HOME_SSID);
    const uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
      delay(250);
      Serial.print('.');
    }
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("\nConnected. In the app, use address %s\n", WiFi.localIP().toString().c_str());
      return;
    }
    Serial.println("\nCould not join, making the robot's own network instead.");
  }
  char ssid[32];
  snprintf(ssid, sizeof(ssid), "STEMBOT-ESP-%04X", (unsigned)(ESP.getChipId() & 0xFFFF));
  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, AP_PASSWORD);
  Serial.printf("Robot Wi-Fi: %s  password: %s\n", ssid, AP_PASSWORD);
  Serial.printf("In the app, use address %s\n", WiFi.softAPIP().toString().c_str());
}

void setup() {
  // Motors off before anything else.
  pinMode(PIN_IN1, OUTPUT);
  pinMode(PIN_IN2, OUTPUT);
  pinMode(PIN_IN3, OUTPUT);
  pinMode(PIN_IN4, OUTPUT);
  digitalWrite(PIN_IN1, LOW);
  digitalWrite(PIN_IN2, LOW);
  digitalWrite(PIN_IN3, LOW);
  digitalWrite(PIN_IN4, LOW);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH); // off (active low)

  // The app sends speeds 0..1023; newer ESP8266 cores default to a 0..255 range.
  analogWriteRange(1023);
  analogWriteFreq(1000);

  Serial.begin(115200);
  Serial.println("\nSTEMBOT ESP8266 v1.1");
  // If this line shows up again while driving, the board reset: a power dip (see wiring guide).
  Serial.printf("Reset reason: %s\n", ESP.getResetReason().c_str());

  startWifi();
  ws.begin();
  ws.onEvent(onWsEvent);
  // Ping the phone every 2 s; drop it after 2 missed pongs so a dead link stops the robot.
  ws.enableHeartbeat(2000, 1500, 2);
}

void loop() {
  ws.loop();
  const uint32_t now = millis();

  if (moving && now - lastDriveAt > WATCHDOG_MS) stopMotors();
  if (now - lastRampAt >= RAMP_MS) {
    lastRampAt = now;
    rampMotors();
  }

  // Telemetry in the micro:bit format: no distance sensor, no IR, never lifted.
  if (activeClient >= 0 && now - lastTelemetryAt >= TELEMETRY_MS) {
    lastTelemetryAt = now;
    ws.sendTXT((uint8_t)activeClient, "D:0,0,0,0\n");
  }
}
