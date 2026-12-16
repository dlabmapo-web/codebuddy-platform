# Arduino local verification

14 December 2026 · Feature branch `feat/arduino-exercises` · **Keep classroom rollout disabled**

[Run it locally](../operations/arduino-exercises.md) · [Acceptance criteria](2026-12-14-arduino-classroom.md) · [Implementation checklist](../superpowers/plans/2026-12-14-arduino-implementation.md)

## Browser behavior

Playwright drove Chromium on loopback with the Cove web application, a Nest API, a separate build supervisor, Docker PostgreSQL and Redis, synthetic identities and original sketches. No shared Supabase database or live academy was used.

The clean fixture run passed 45 API and database tests across four files. The separate web verification passed 105 tests across 12 files, and TypeScript accepted the web application. All 317 localization tests passed. The browser harness saves a standalone `index.html` screenshot gallery in the evidence directory.

| Scenario | Observed result | Screenshot from the local harness |
| --- | --- | --- |
| Teacher authoring | Created a new Arduino exercise, saved, reopened and changed it. Verified the header and grading policy after another reload | `author-editor.png` |
| Blink and LCD | The real toolchain produced verified Intel HEX for Uno R3 and Mega 2560. The LCD sketch used Wire, LiquidCrystal I2C 1.1.2, `init()` and a header | `compiled.png`, `lcd.png` |
| Failed sketch | Both targets reported errors. Upload remained disabled. The firmware request returned 410 | `errors.png` |
| Isolation | Another student received 404 for the original build and firmware. Run history stayed separate from the submission receipt | `runs.png`, `receipt.png` |
| Upload and serial | The browser wrote each downloaded image to a simulated port and verified readback. The simulated serial monitor echoed a message. Editing the sketch disabled upload | `simulated-uno.png`, `simulated-mega.png` |
| Teacher review | The teacher published 95/100 with written feedback. The student could read it in the exercise | `graded.png`, `feedback.png` |

The graded LCD assignment had a 100-point maximum. The authoring test created a separate exercise with an 80-point maximum so it could safely change the rubric. During a clean browser run, the LCD sketch used 3,134 bytes of flash on the Uno and 3,794 on the Mega. Both reported 263 bytes of RAM. The workspace displayed 2.9 seconds for that Run. This single observation cannot predict classroom latency.

The 14 December tests used simulated Web Serial ports. The following day’s tests used a physical A.I MakeWare and a Coding Array Starter V3. See the [desk checks](2026-12-14-arduino-classroom.md#3-verify-hardware-at-a-desk) for the remaining hardware cases.

## Physical A.I MakeWare check on 15 December 2026

One USB-only A.I MakeWare controller was tested on macOS 26.6.2 using the [manufacturer's Uno profile](https://makeware.co.kr/help/product/ai-makeware/?knowledge_support_filter=getting-started). The USB bridge reported `1a86:7523` and the bootloader returned processor signature `1e 95 0f`. The bridge ID alone cannot identify the board.

| Step | Observation |
| --- | --- |
| Local compilation in Chrome 159.0.8154.59 | An initial run timed out under local resource pressure. An extra brace in the test input then produced diagnostics and kept Upload disabled. After correcting the input, both targets built successfully. The fresh build took 1.93 seconds from click to result, with 1.4 seconds reported for the run. The repeated build reused the result. |
| First browser USB attempt | The port chooser timed out. The following direct serial test verified the board independently before repeating the browser workflow. |
| Physical upload over the Mac serial port | A temporary local serial adapter ran Cove's `avr.ts` programming routine against the checked Uno HEX at 115200 baud. The protocol took 476 ms after reset. All 12 pages of 128 bytes matched on readback, including final padding. |
| Execution after reset | The board printed `Cove ready` at 9600 baud. It echoed two different random messages byte for byte, each in 21.6 ms. The adapter closed the port. |

The direct serial test used this sketch with no external components.

```cpp
void setup() {
  Serial.begin(9600);
  Serial.println("Cove ready");
}

void loop() {
  if (Serial.available()) Serial.write(Serial.read());
}
```

### Student Upload in Chrome passed

On branch revision `73d29e07`, the student exercised the [documented Elice sequence](https://help.elice.io/help/en/docs/elicelxp/for-student/etc/arduino) in a local Cove classroom. The board was plugged in and initially disconnected in the UI. The **Serial echo** starter omits the startup line above. Chrome used its own Web Serial API throughout this test.

1. [Compile](assets/2026-12-15-arduino/dual-build.png) built the sketch for Uno R3 and Mega 2560. The first click took 6.88 seconds to show the result on the development server. After reopening the window, the repeated build reused the result in 185 ms. The screenshot shows that repeat.
2. The student clicked **Upload** and selected the port. The test accepted the MakeWare confirmation after checking the connected USB bridge. Cove fetched the Uno firmware, verified its digest, checked the processor, wrote the firmware and read it back. **Upload verified** appeared 1.62 seconds after confirmation, excluding time spent choosing the port.
3. The [Serial monitor](assets/2026-12-15-arduino/makeware-chrome.png) displayed two distinct random messages echoed by the board at 9600 baud. **Disconnect** released the Mac serial port.

To repeat the [MakeWare check](../operations/arduino-exercises.md#ai-makeware-over-usb), click Upload directly after Compile to exercise the chooser. Confirm the board identity before allowing a write. This test covers one board and browser. At the time of this check, physical Uno R3, Mega 2560, visible Blink, LCD and classroom rollout checks remained open.

## Physical Coding Array light sensor check on 15 December 2026

On revision `5e2e26fe`, a Coding Array Starter V3 Educational Version with an ATmega328P reported USB ID `2341:0043`. Cove selected the Uno R3 profile. This test used the student workspace on localhost in Chrome 159.0.8154.59 on macOS 26.6.2. The kit needed only its USB data cable and the built-in Photo Cell on A1.

1. **Compile** passed for Uno and Mega. The development server showed the result 3.15 seconds after the click. The Uno sketch used 1,908 bytes of flash and 198 bytes of RAM.
2. After the student clicked **Upload** and chose the port, Cove checked the Uno firmware digest and processor signature, wrote the program and verified it by reading it back. **Upload verified** appeared approximately 1.6 seconds after the firmware request began. The Mega build was compile-only.
3. The **Serial monitor** displayed 759 readings at 9600 baud. During the cover and uncover test, A1 [fell from 603 to 238](assets/2026-12-15-arduino/coding-array-shade.png) and [rose back to 594](assets/2026-12-15-arduino/coding-array-recovery.png). These are raw readings. Expect values to vary with room lighting. **Disconnect** released the port while the board was still plugged in.

To repeat, get permission to replace the board’s program. Compile and upload this sketch, cover the small sensor marked **Photo Cell / A1** for four seconds, then uncover it. Check that the readings change in both directions.

```cpp
void setup() {
  Serial.begin(9600);
}

void loop() {
  int light = analogRead(A1);
  Serial.print("Light A1: ");
  Serial.println(light);
  delay(250);
}
```

## Coverage of course topics

Eight original sketches based on the [course inspection](../research/2026-12-14-elice-arduino-course.md) each produced validated firmware for both targets. The checks covered a button and LED, serial echo, I²C LCD with `init()`, a passive buzzer, analog sensor readings, a button controller, interrupts with PWM, and a project header using Wire and LCD. A deliberate syntax error and a missing library each produced file diagnostics and no firmware on either target.

The physical checks covered serial echo on MakeWare and the A0 microphone, A1 light sensor, A3 potentiometer, D12 temperature and humidity sensor, D3 button, D5 touch sensor, D13 LED, D6 passive buzzer, D7 infrared sensor, joystick and I²C LCD on Coding Array. The other checks establish compiler support for the tested patterns. The remaining lesson files, library dependencies and separate Week 9 test still need review. Arduino programming exercises currently support regular lectures with practice or manual review. The inspected Elice grading scripts returned a placeholder zero. Cove keeps the submission pending until the teacher publishes a grade.

## Classroom library check on 16 December 2026

The academy identified Uno as the classroom board. The [compiler image](../operations/arduino-exercises.md#classroom-libraries) now includes all nine requested libraries. The local Linux ARM64 worker accepted lock digest `797bcf0e211ea9fff82f003b6b473217da7ad4f8bfc0b8c5d55d0b6d17a80ae1`.

`pnpm test:arduino:local` passed 69 tests across seven files. Eight independent sample sketches produced validated firmware on both targets, including DHT with and without the unified interface. The browser checks passed for compilation, diagnostics, access isolation, simulated USB, submission, review and authoring. These were original examples. The academy’s exact sketches, remaining physical peripherals and load under the new lock remain unverified.

## Physical Coding Array temperature and humidity check on 16 December 2026

On revision `1f6888e7`, the local Cove student workspace ran in Chrome 159.0.8154.59 on macOS. The USB-only Coding Array Starter V3 used its built-in sensor on D12. The sketch used the DHT11 setting based on the appearance of the module and Adafruit DHT 1.4.7.

1. **Compile** returned success for Uno and Mega in 5.17 seconds from click to result. The Uno build used 5,082 bytes of flash and 251 bytes of RAM.
2. The student clicked **Upload** and selected the Uno in Chrome. The downloaded firmware matched the build digest. Cove verified the write by reading back the program. **Upload verified** appeared about 2.43 seconds after the firmware request began. Only the Uno was programmed.
3. The **Serial monitor** showed 45 valid temperature and humidity pairs in 45 readings at 9600 baud. During the hand test, relative humidity [rose from 38% to 66%](assets/2026-12-16-arduino/coding-array-dht.png), peaked at 71% and [fell to 41%](assets/2026-12-16-arduino/coding-array-dht-recovery.png) after the hand moved away. Temperature went from 22.3 °C just before the rise to 23.4 °C at the end. **Disconnect** released the port. This checks the sensor response without establishing measurement accuracy.

To repeat with permission to replace the board’s program, upload the sketch below and let readings settle. Hold a cupped hand just above the blue vented sensor on D12 for ten seconds, then move it away. Watch how the values change every 2.5 seconds.

```cpp
#include <DHT.h>

DHT sensor(12, DHT11);

void setup() {
  Serial.begin(9600);
  sensor.begin();
}

void loop() {
  delay(2500);
  float t = sensor.readTemperature();
  float h = sensor.readHumidity();
  if (isnan(t) || isnan(h)) {
    Serial.println("No reading on D12");
    return;
  }
  Serial.print(t, 1);
  Serial.print(" C  |  ");
  Serial.print(h, 1);
  Serial.println(" % RH");
}
```

## Physical Coding Array button and LED check on 16 December 2026

The board was still printing temperature and humidity when the student tried to replace that sketch. Two Chrome uploads failed before any progress appeared. A USB check found unsolicited bytes during reset, including part of the previous sketch's humidity line. The Uno responded correctly to the sync command. Replaying queued bytes in the browser serial test reproduced a `RangeError` when the received data exceeded the size of the first reply.

Cove now drains pending input during the existing reset delay and checks replies strictly once programming starts. The student selected the same Uno again in local Chrome 159.0.8154.59. Cove verified the upload 1.44 seconds after requesting the firmware. The [serial monitor at 9600 baud](assets/2026-12-16-arduino/coding-array-button-led.png) showed an initial release and six complete press and release cycles. The screenshot captures the first two. The tester confirmed that the physical LED switched on and off.

To repeat with permission to replace the program, start with the D12 sketch above. Let it print several readings and disconnect the monitor while leaving USB plugged in. Upload the sketch below. Press the active-high D3 button next to the joystick, hold for two seconds and release. Check that the built-in LED beside the display lights only while pressed. Repeat once and disconnect.

```cpp
const int buttonPin = 3;
int previous = -1;

void setup() {
  Serial.begin(9600);
  pinMode(buttonPin, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int pressed = digitalRead(buttonPin);
  if (pressed != previous) {
    digitalWrite(LED_BUILTIN, pressed);
    Serial.println(pressed == HIGH ? "Pressed - LED ON" : "Released - LED OFF");
    previous = pressed;
  }
  delay(25);
}
```

## Physical Coding Array buzzer check on 16 December 2026

On revision `9ce52847`, Chrome 159.0.8154.59 displayed a successful local build for Uno and Mega 4.33 seconds after **Compile**. The student selected the physical Coding Array Uno. Cove verified the upload 1.97 seconds after the firmware request began.

The [serial monitor](assets/2026-12-16-arduino/coding-array-buzzer.png) showed 11 numbered tone requests, each followed by a release. The screenshot shows the first two. The tester heard a short beep on each press. **Disconnect** released the serial port.

To repeat with permission to replace the board’s program, upload this sketch. Wait for `Ready - press D3` at 9600 baud. Press and release the D3 button beside the joystick twice, one second apart. Listen for one beep per press from the round D6 buzzer. The serial messages confirm that the program requested a tone. Confirm the sound at the board.

```cpp
const byte button = 3;
const byte buzzer = 6;
bool pressed;
unsigned int count = 0;

void setup() {
  pinMode(button, INPUT);
  pinMode(buzzer, OUTPUT);
  digitalWrite(buzzer, LOW);
  pressed = digitalRead(button) == HIGH;
  Serial.begin(9600);
  Serial.println("Ready - press D3");
}

void loop() {
  bool down = digitalRead(button) == HIGH;
  if (down != pressed) {
    delay(25);
    if ((digitalRead(button) == HIGH) != down) return;
    pressed = down;
    if (pressed) {
      tone(buzzer, 1000, 150);
      Serial.print("Beep requested #");
      Serial.println(++count);
    } else {
      Serial.println("Released");
    }
  }
}
```

## Physical Coding Array touch sensor check on 16 December 2026

On revision `383907a0`, the local student workspace in Chrome built the touch sketch for Uno and Mega in 4.26 seconds from click to result. The student selected the physical Coding Array Uno. Cove verified the upload 1.87 seconds after the firmware request began.

The [serial monitor](assets/2026-12-16-arduino/coding-array-touch.png) showed the initial released state and 15 complete touch and release cycles at 9600 baud. The screenshot captures the first two cycles. The tester confirmed that the D13 LED lit on contact and turned off on release. Cove disconnected and released the port.

To repeat with permission to replace the board’s program, upload the sketch below. Rest a fingertip on the silver D5 pad between the pushbutton and buzzer for two seconds, then lift it for two seconds. Repeat once. Compare the LED beside the display with the messages in the serial monitor.

```cpp
const byte touchPin = 5;
int lastState = -1;

void setup() {
  pinMode(touchPin, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int state = digitalRead(touchPin);
  if (state != lastState) {
    delay(25);
    if (digitalRead(touchPin) != state) return;
    digitalWrite(LED_BUILTIN, state);
    Serial.println(state == HIGH ? "Touch - LED ON" : "Released - LED OFF");
    lastState = state;
  }
}
```

## Physical Coding Array infrared sensor check on 16 December 2026

On revision `dd915a3b`, local Chrome 159.0.8154.59 displayed a successful build for Uno and Mega 3.10 seconds after the student clicked **Compile**. The student selected the physical Coding Array Uno. Cove verified the upload 1.80 seconds after requesting the firmware.

The [serial monitor](assets/2026-12-16-arduino/coding-array-infrared.png) showed an initial HIGH reading with the sensor clear and seven complete LOW and HIGH cycles at 9600 baud. The screenshot shows the first two cycles. The tester confirmed that the D13 LED switched on and off during the hand test. This verifies detection on this board without measuring the detection range. Cove released the port after **Disconnect**.

To repeat with permission to replace the board’s program, upload this sketch with the sensor uncovered. Wait for `LED OFF`. Hold a palm about 1 cm above the two round windows on the D7 infrared module for two seconds, then move it away for two seconds. Repeat once. Check the LED beside the display and compare with the serial messages.

```cpp
const byte sensor = 7;
int clearState;
int lastState = -1;

void setup() {
  pinMode(sensor, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.begin(9600);
  Serial.println("Keep the sensor clear");
  delay(2000);
  clearState = digitalRead(sensor);
}

void loop() {
  int state = digitalRead(sensor);
  if (state == lastState) return;
  delay(40);
  if (digitalRead(sensor) != state) return;
  lastState = state;
  bool changed = state != clearState;
  digitalWrite(LED_BUILTIN, changed);
  Serial.print(state == HIGH ? "D7 HIGH - " : "D7 LOW - ");
  Serial.println(changed ? "LED ON" : "LED OFF");
}
```

## Physical Coding Array potentiometer check on 16 December 2026

On revision `c1a8140e`, the local student workspace in Chrome 159.0.8154.59 displayed a successful Uno and Mega build 3.31 seconds after **Compile**. The student selected the physical Coding Array Uno. Cove verified the upload 1.67 seconds after the firmware request began.

The serial monitor captured 191 raw A3 readings at 9600 baud. The knob started around 697. During the first turn the value [dropped to 485](assets/2026-12-16-arduino/coding-array-knob-turn.png) and [returned to 697](assets/2026-12-16-arduino/coding-array-knob-return.png) when the tester turned the knob back. The full session ranged from 435 to 698. Cove disconnected and released the serial port.

To repeat with permission to replace the board’s program, upload the sketch below and note the starting value. With the USB cable at the bottom, gently turn the round blue knob on the right edge a little. Pause for two seconds and turn it back. The reading should change and return close to its initial value. The exact numbers depend on the knob position.

```cpp
void setup() {
  Serial.begin(9600);
}

void loop() {
  int value = analogRead(A3);
  Serial.print("Knob A3 = ");
  Serial.println(value);
  delay(300);
}
```

## Physical Coding Array tilt check on 16 December 2026

**The D8 tilt switch did not pass the repeatability check.** On revision `09f9ad17`, the local student workspace in Chrome 159.0.8154.59 compiled both sketches for Uno and Mega. The tester selected the physical Coding Array Uno for both uploads. Cove verified each upload and received startup messages at 9600 baud.

| Sketch | Compile click to result | Firmware request to verification | Observed result |
| --- | ---: | ---: | --- |
| [Tilt sensor and LED](assets/2026-12-16-arduino/coding-array-tilt.png) | 3.13 s | 1.89 s | D8 went LOW → HIGH → LOW once. Both changes appeared in the same monitor sample. The tester saw no light. |
| [Tilt counter](assets/2026-12-16-arduino/coding-array-tilt-counter.png) | 2.62 s | 2.12 s | The board reported `Ready - tilt sideways`. Tilting toward either side produced no counts and no visible light. |

The second sketch samples the flat position after two seconds. It checks for a change twice, 15 ms apart, and holds D13 on for two seconds per detection. To repeat with permission to replace the program, leave the board flat until it reports ready. With the USB cable loose, raise the joystick side almost upright, return the board to flat and wait four seconds. Repeat once. Try the blue knob side if needed. Expect two numbered detections and two visible flashes.

Cove released the port after both runs. The cause of the missed detections remains open. Check the academy’s working tilt example and pin assignment for the Starter V3 before using this exercise in class.

```cpp
const byte tiltPin = 8;
int flatState;
int count = 0;

void setup() {
  pinMode(tiltPin, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.begin(9600);
  Serial.println("Keep the board flat");
  delay(2000);
  flatState = digitalRead(tiltPin);
  Serial.println("Ready - tilt sideways");
}

void loop() {
  if (digitalRead(tiltPin) == flatState) return;
  delay(15);
  if (digitalRead(tiltPin) == flatState) return;

  digitalWrite(LED_BUILTIN, HIGH);
  Serial.print("Tilt detected #");
  Serial.println(++count);
  delay(2000);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("Light off - lay flat");

  unsigned long since = millis();
  while (millis() - since < 500) {
    if (digitalRead(tiltPin) != flatState) since = millis();
  }
  Serial.println("Ready - tilt sideways");
}
```

## Physical Coding Array microphone check on 16 December 2026

**Sound response passed.** On revision `a5faa174`, the local student workspace in Chrome 159.0.8154.59 showed a successful Uno and Mega build 3.10 seconds after **Compile**. The student selected the physical Coding Array Uno. Cove verified the upload 1.57 seconds after the firmware request and received 71 peak readings at 9600 baud before disconnecting.

The A0 microphone measured a quiet baseline of 12 and set a trigger of 42. The [serial monitor](assets/2026-12-16-arduino/coding-array-microphone.png) showed a peak of 688, readings of 26 and 18, then another trigger at 687. The tester saw LED 13 flash for both claps. These values measure the range of raw analog readings within 40 ms. The sketch sends levels only, without audio.

The board reported 18 events over the full session, including several at levels between 42 and 54. Other sounds can trigger the LED. Use this exercise to demonstrate sound detection and avoid grading by exact clap count.

To repeat with permission to replace the current program, upload the following sketch. Stay quiet for three seconds until the monitor says **Ready**. With the USB cable at the bottom, clap about 20 cm above the small silver microphone at the bottom right. Wait three seconds and clap again. Watch for a one-second flash beside the screen and a new `Sound #` line each time.

```cpp
const byte micPin = A0;
int threshold;
unsigned long litAt;
bool lit = false;
int hits = 0;

int soundLevel() {
  int low = 1023, high = 0;
  unsigned long start = millis();
  while (millis() - start < 40) {
    int sample = analogRead(micPin);
    low = min(low, sample);
    high = max(high, sample);
  }
  return high - low;
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.begin(9600);
  Serial.println("Stay quiet for 3 seconds");
  long total = 0;
  for (int i = 0; i < 75; ++i) total += soundLevel();
  int quiet = total / 75;
  threshold = max(12, quiet * 3 + 6);
  Serial.print("Ready | quiet ");
  Serial.print(quiet);
  Serial.print(" | trigger ");
  Serial.println(threshold);
}

void loop() {
  static int peak = 0;
  static unsigned long reportAt = 0;
  int level = soundLevel();
  peak = max(peak, level);
  unsigned long now = millis();
  if (lit && now - litAt >= 1000) {
    digitalWrite(LED_BUILTIN, LOW);
    lit = false;
  }
  if (level >= threshold && now - litAt >= 1500) {
    litAt = now;
    lit = true;
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.print("Sound #");
    Serial.print(++hits);
    Serial.print(" | A0 ");
    Serial.println(level);
  }
  if (now - reportAt >= 1000) {
    reportAt = now;
    Serial.print("A0 peak ");
    Serial.println(peak);
    peak = 0;
  }
}
```

## Physical Coding Array joystick check on 16 December 2026

On revision `f2eeb06f`, the local student workspace in Chrome 159.0.8154.59 displayed a successful build for Uno and Mega 2.60 seconds after **Compile**. The tester selected the Coding Array Uno. Cove verified the upload 1.99 seconds after the firmware request and received 1,066 rows at 9600 baud before releasing the port.

With the board’s existing switch positions, both axes and the center button produced distinct digital signals. Each screenshot shows the active input returning to zero. The final column counts consecutive HIGH samples in the pictured event.

| Action | Input | HIGH samples |
| --- | --- | ---: |
| [Move left and right](assets/2026-12-16-arduino/joystick-horizontal.png) | D6 | 27 |
| [Move up and down](assets/2026-12-16-arduino/joystick-vertical.png) | D3 | 20 |
| [Press and release the centered stick](assets/2026-12-16-arduino/joystick-click.png) | D11 | 28 |

The initial combined trial showed no D11 change. Pressing the stick separately produced three complete D11 cycles. These readings establish a response on each axis. They do not distinguish all four directions or measure how far the stick moves. The first two columns (A4 and A5) varied at rest and were excluded from the result. D6 and D3 also appear in the buzzer and pushbutton exercises. Keep those controls idle for this check.

To repeat with permission to replace the program, upload the sketch and wait for the readings. Leave the board flat with USB at the bottom. Move the stick left, right, up and down, holding each position for two seconds and releasing it between movements. Center the stick, press straight down for three seconds and release. The serial columns are `A4 A5 | D6 D3 D5 | D11`.

```cpp
void setup() {
  Serial.begin(9600);
  pinMode(11, INPUT_PULLUP);
  Serial.println("Ready - leave stick centered");
  Serial.println("A4 A5 | D6 D3 D5 | D11");
}

void loop() {
  int a4 = analogRead(A4);
  int a5 = analogRead(A5);
  Serial.print(a4);
  Serial.print(' ');
  Serial.print(a5);
  Serial.print(" | ");
  Serial.print(digitalRead(6));
  Serial.print(' ');
  Serial.print(digitalRead(3));
  Serial.print(' ');
  Serial.print(digitalRead(5));
  Serial.print(" | ");
  Serial.println(digitalRead(11));
  delay(150);
}
```

## Physical Coding Array I²C LCD check on 16 December 2026

On revision `9b05333b`, Chrome 159.0.8154.59 ran two local student exercises with the Coding Array Starter V3 and its five-pin 1602 I²C LCD. Cove compiled both sketches for Uno R3 and Mega 2560. Only the Uno was connected. Times measure the click on **Compile** to the result and the Uno firmware request to **Upload verified**, excluding port selection.

| Exercise | Compile | Upload | Observation |
| --- | ---: | ---: | --- |
| [LCD display](assets/2026-12-16-arduino/coding-array-lcd.png) | 4.67 s | 2.60 s | The scan found `0x27` on startup and again after RESET. The backlight went dark and returned to blue. The tester saw no letters. |
| [LCD text check](assets/2026-12-16-arduino/coding-array-lcd-read.png) | 4.10 s | 2.80 s | The Uno read `Hello, Cove!` and `Arduino Uno` from the LCD controller and reported `Both rows match` at 9600 baud. |

**Passed on the Coding Array Uno.** The screen initially lit up blue with no visible text despite a successful upload and matching LCD memory readback. After the tester adjusted the white contrast dial, reinstalled the module and reconnected USB, a photo confirmed `Hello, Cove!` on the first line and `Arduino Uno` on the second. No further upload was needed. Cove released the serial port after both runs.

To repeat the second check, start with USB disconnected and fit the matching module in the dedicated I²C LCD slot. Restore USB. Use this sketch only for the tested adapter at `0x27` with the pin layout below. With permission to replace the current program, upload to the Uno. Compare the serial output with both rows on the actual panel. Other adapters may lack read support.

```cpp
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

const byte address = 0x27;
LiquidCrystal_I2C lcd(address, 16, 2);

// Coding Array 1602 with the standard LiquidCrystal_I2C pin layout.
bool sendPins(byte value) {
  Wire.beginTransmission(address);
  Wire.write(value);
  return Wire.endTransmission() == 0 && !Wire.getWireTimeoutFlag();
}

int readNibble() {
  // Release D4-D7 for input, backlight on, RW and RS high.
  const byte dataRead = 0xF0 | LCD_BACKLIGHT | Rw | Rs;
  if (!sendPins(dataRead) || !sendPins(dataRead | En)) return -1;
  int pins = Wire.requestFrom(address, byte(1)) == 1 ? Wire.read() : -1;
  if (!sendPins(dataRead) || pins < 0) return -1;
  return pins >> 4;
}

bool checkRow(byte row, const char *expected) {
  lcd.setCursor(0, row);
  delay(2);
  bool match = true;
  Serial.print("LCD row ");
  Serial.print(row + 1);
  Serial.print(" = ");
  for (byte i = 0; expected[i]; ++i) {
    int high = readNibble();
    int low = high < 0 ? -1 : readNibble();
    if (low < 0) {
      Serial.println("I2C read error");
      sendPins(0xF0 | LCD_BACKLIGHT);
      return false;
    }
    byte c = (high << 4) | low;
    Serial.write(c >= 32 && c < 127 ? c : '?');
    if (c != expected[i]) match = false;
  }
  Serial.println();
  return sendPins(0xF0 | LCD_BACKLIGHT) && match;
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
  Wire.setWireTimeout(25000, true);
  delay(500);
  Wire.beginTransmission(address);
  if (Wire.endTransmission() != 0) {
    Serial.println("Check LCD address");
    return;
  }
  Serial.println("Found 0x27");
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Hello, Cove!");
  lcd.setCursor(0, 1);
  lcd.print("Arduino Uno");
  delay(100);
  bool first = checkRow(0, "Hello, Cove!");
  bool second = checkRow(1, "Arduino Uno");
  lcd.setCursor(0, 0);
  Serial.println(first && second ? "Both rows match" : "Readback inconclusive");
  Serial.println("Check both lines on the LCD");
}

void loop() {}
```

## Synchronized compile tests

A local Apple silicon Mac with 8 GiB of memory ran the real admission service, database, Redis queue and compiler. Each synthetic student started a separate Blink build for both boards. The runner measured request start to persisted terminal state, excluding the web UI, campus networks and USB. Percentiles cover **successful builds only**. Incomplete builds are separate failures.

| Run | Slots | Success | Queue timeout | Admission error | Median | p95 | Slowest success |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial four campuses × 50 | 2 | 30/200 | 168 | 2 | 35.3 s | 98.4 s | 98.4 s |
| Revised four campuses × 50 | 3 | 64/200 | 136 | 0 | 42.0 s | 87.8 s | 92.8 s |
| One class of 50 | 3 | 50/50 | 0 | 0 | 33.3 s | 73.1 s | 77.9 s |

The initial run overlapped development work. The second run used a prebuilt AVR core, three slots, an adjusted admission timeout and no web development server. Every campus finished 16 of its 50 builds. All 200 requests entered the queue within 1.6 seconds. Several things changed between runs, so the difference cannot be attributed to one optimization. The single-class run followed additional snapshot and worker recovery changes. It used the final local compiler image and finished all 50, with a p95 queue wait of about 67.7 seconds.

**Decision.** Even before adding network and rendering time, the single-class p95 exceeds both the 60-second cold and 30-second warm limits. Two hundred enrollments may generate very different traffic from a synchronized Compile click. The test establishes that a synchronized click exceeds the measured configuration. It does not predict the exact capacity of AWS.

## Database cost

Disposable PostgreSQL integration tests counted Prisma statements. Increasing the sketch from one file to 32 left these counts unchanged. The history check included 40 additional old builds and verified cursor pagination.

| Operation | Statements |
| --- | ---: |
| New build admission | 8 |
| List Runs or read one active Run | 4 |
| Learner exercise bootstrap | 14 |
| Mixed course outline | 8 |
| Teacher history | 22 |
| Submit for review | 8 |

Reading an overdue Run after a worker outage took six statements including the conditional timeout update. The normal read path remains at four. The tests also cover cross-user access, idempotency, cancellation, changed project content, tampered artifacts, expiration and revoked enrollment.

## What still blocks a rollout

1. Complete physical Uno and Mega tests and the rest of the classroom protocol. The local build ran on Linux ARM64 through Docker. Verify the deployment architecture separately.
2. Provision isolated compiler capacity in staging. A second machine requires a protected shared artifact store. The implementation currently uses a private directory. Production object storage and automatic scaling have not been provisioned.
3. Repeat the cold, warm, staggered and sustained tests against the intended topology. Include browser-to-result times, campus network effects, grading and API baselines, resource headroom, expiry, failure recovery and a rollback rehearsal. Repeat the synchronized four-campus test if 200 simultaneous users are required.
4. Keep the academy allowlists closed until the acceptance criteria pass. No AWS deployment or live load test was performed.
