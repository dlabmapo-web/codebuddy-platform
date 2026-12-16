#include <cassert>
#include <cstdio>
#include <cmath>
using std::isnan;
#include <string>
#include <vector>
using byte = unsigned char;
constexpr int A0 = 14, A1 = 15, A2 = 16, A3 = 17, HIGH = 1, LOW = 0, INPUT = 0, OUTPUT = 1;
struct {
  std::vector<float> values;
  std::vector<std::string> messages;
  void println(const char* msg) { messages.emplace_back(msg); }
  void begin(int rate) { assert(rate == 9600); }
  void println(float v) { values.push_back(v); }
} Serial;
unsigned long now, echoTime;
int pins[20], frequency, soundingPin;
int digitalRead(int pin) { return pins[pin]; }
long map(long x, long lo, long hi, long a, long b) {
  return (x - lo) * (b - a) / (hi - lo) + a;
}
unsigned long millis() { return now; }
int analogRead(int pin) { return pins[pin]; }
void pinMode(int, int) {}
void digitalWrite(int pin, int value) { pins[pin] = value; }
void delayMicroseconds(int) {}
void delay(int ms) { now += ms; }
unsigned long pulseIn(int pin, int value, unsigned long timeout) {
  assert(pin == 4 && value == HIGH && timeout > 0);
  return echoTime;
}
std::vector<int> notes;
void tone(int pin, int hz) { notes.push_back(hz); soundingPin = pin; frequency = hz; }
void noTone(int pin) { assert(!frequency || soundingPin == pin); frequency = 0; }
struct Servo {
  int angle = -1, attached = -1;
  std::vector<int> history;
  void attach(int pin) { attached = pin; }
  void write(int value) { history.push_back(value); angle = value; }
};
struct LiquidCrystal_I2C {
  std::string lines[2];
  int x, y;
  LiquidCrystal_I2C(int address, int cols, int rows) {
    assert(address == 0x27 && cols == 16 && rows == 2);
  }
  void init() {}
  void createChar(byte slot, byte*) { assert(slot == 0); }
  void write(byte glyph) { assert(glyph == 0); print("@"); }
  void print(int n) { print(std::to_string(n)); }
  void backlight() {}
  void clear() { x = y = 0; lines[0] = lines[1] = std::string(16, ' '); }
  void setCursor(int col, int row) { x = col; y = row; }
  void print(std::string data) {
    assert(x >= 0 && x + data.size() <= 16 && y >= 0 && y <= 1);
    lines[y].replace(x, data.size(), data);
    x += data.size();
  }
};
namespace claps {
#include "claps.ino"
}
namespace crossing {
#include "crossing.ino"
}
void sample(int value, int elapsed) { pins[A0] = value; now += elapsed; claps::loop(); }
void checkGate(bool open) {
  assert(pins[5] == !open && pins[6] == open);
  assert(crossing::gate.attached == 9 && (!open || soundingPin == 7));
  assert((frequency > 0) == open && crossing::gate.angle == (open ? 90 : 0));
}
namespace tilt {
#include "tilt.ino"
}
namespace knob {
#include "knob.ino"
}
namespace joystick {
#include "joystick.ino"
}
void moveStick(int x, int y, bool button, const char* expected, int angle) {
  pins[A1] = x;
  pins[A2] = y;
  pins[A3] = button;
  Serial.messages.clear();
  joystick::loop();
  assert(Serial.messages.at(0) == expected);
  assert(Serial.messages.size() == (button ? 2 : 1));
  if (button) assert(Serial.messages.at(1) == "CLICK");
  assert(joystick::screen.lines[0] == expected + std::string(16 - std::string(expected).size(), ' '));
  assert(joystick::screen.lines[1] == (button ? "CLICK           " : "                "));
  assert(joystick::wheel.attached == 13 && joystick::wheel.angle == angle);
}
constexpr int DHT11 = 11, RISING = 1;
struct DHT {
  float temp = 22, humidity = 38;
  DHT(int pin, int type) { assert(pin == 12 && type == DHT11); }
  void begin() {}
  float readTemperature() { return temp; }
  float readHumidity() { return humidity; }
};
char* makeKeymap(char keys[2][2]) { return &keys[0][0]; }
struct Keypad {
  char next = 0;
  Keypad(char*, byte* rows, byte* cols, byte r, byte c) {
    assert(r == 2 && c == 2 && rows[0] == 12 && rows[1] == 6 && cols[0] == 3 && cols[1] == 11);
  }
  char getKey() { char key = next; next = 0; return key; }
};
void (*onPress)() = nullptr;
int digitalPinToInterrupt(int pin) { assert(pin == 3); return 1; }
void attachInterrupt(int irq, void (*fn)(), int edge) {
  assert(irq == 1 && edge == RISING);
  onPress = fn;
}
namespace melody {
#include "melody.ino"
}
namespace chick {
#include "chick.ino"
}
namespace lockTest {
#include "lock.ino"
}
namespace runner {
#include "runner.ino"
}
void testProjects() {
  melody::setup();
  notes.clear();
  pins[A0] = 12; pins[A1] = 200; pins[A3] = 400;
  melody::loop();
  assert(notes.empty());
  pins[A1] = 199;
  melody::loop();
  pins[A3] = 401;
  melody::loop();
  pins[A0] = 688;
  melody::loop();
  assert(notes == std::vector<int>({440,550,660,770,880,990}) && frequency == 0);
  puts("Melody passed light, knob, sound and silence");

  chick::setup();
  pins[A2] = HIGH; pins[8] = LOW; pins[7] = HIGH;
  chick::loop();
  assert(!chick::started);
  pins[A2] = LOW;
  chick::loop();
  chick::loop();
  auto& display = chick::lcd.lines;
  assert(display[0] == "Happy     22    " && display[1] == "   @      38    ");
  pins[8] = HIGH;
  chick::loop();
  assert(display[0].find("Tilt") == 0);
  pins[8] = LOW; pins[7] = LOW;
  chick::loop();
  assert(display[0].find("Near") == 0);
  chick::climate.temp = 33;
  chick::loop();
  assert(display[0].find("Check") == 0);
  chick::climate.humidity = NAN;
  chick::loop();
  assert(display[0].find("No signal") == 0);
  puts("Chick passed magnet, DHT, tilt, proximity, LCD glyph and lost reading");

  lockTest::setup();
  auto direction = [](int x, int y) {
    pins[A1] = x; pins[A2] = y;
    lockTest::loop();
    lockTest::loop(); // A held direction must be counted only once.
    pins[A1] = pins[A2] = 512;
    lockTest::loop();
  };
  auto pattern = [&] {
    direction(0,512); direction(1023,512); direction(512,0); direction(512,1023);
    assert(lockTest::step == 4);
  };
  direction(512,0);
  assert(lockTest::step == 0);
  pattern();
  lockTest::keypad.next = 'C';
  lockTest::loop();
  assert(lockTest::step == 0);
  pattern();
  for (char c : std::string("ABCD")) {
    lockTest::keypad.next = c;
    lockTest::loop();
  }
  for (int us : {0, 1000, 589}) {
    echoTime = us;
    lockTest::loop();
    assert(lockTest::step == 8 && lockTest::latch.history.size() == 1);
  }
  echoTime = 588;
  lockTest::loop();
  assert(lockTest::latch.history == std::vector<int>({0,90,0}) && lockTest::step == 0);
  assert(lockTest::lcd.lines[0].find("Locked") == 0);
  puts("Double lock passed wrong inputs, two patterns, distance, missing echo and relocking");

  runner::setup();
  for (int i = 0; i < 8; i++) runner::loop();
  assert(runner::stopped && runner::distance == 7);
  onPress();
  runner::loop();
  assert(!runner::stopped && runner::distance == 1);
  for (int i = 0; i < 5; i++) runner::loop();
  onPress();
  runner::loop();
  runner::loop();
  assert(runner::distance == 8 && runner::lcd.lines[0][0] == '@' && runner::lcd.lines[1][0] == '#');
  runner::loop();
  runner::loop();
  assert(runner::lcd.lines[1][0] == '@');
  puts("Runner passed collision, restart, jump, scoring and landing");
}
int main() {
  claps::setup();
  sample(12, 1000);
  assert(Serial.values.empty());
  for (int i = 1; i <= 18; ++i) {
    sample(12, 400);
    sample(688, 10);
    sample(687, 10);
    sample(12, 10);
    sample(688, 10);
    int n = i % 17;
    assert(Serial.values.size() == size_t(i) && Serial.values.back() == n);
    assert(claps::lcd.lines[0] == "     >clap<     ");
    assert(claps::lcd.lines[1] == std::string(n, '*') + std::string(16-n, ' '));
  }
  puts("Q9 passed 18 claps including noise, repeated peaks, row reset and restart");
  crossing::setup();
  checkGate(false);
  for (auto us : {1200, 588, 589, 300, 0}) {
    echoTime = us;
    crossing::loop();
    checkGate(us == 588 || us == 300);
  }
  crossing::showCrossing(10.0f);
  checkGate(false);
  puts("Q10 passed near, far, exact boundary and timeout. Verified virtual RGB, tone and servo commands");

  tilt::setup();
  for (int state : {LOW, HIGH, HIGH, LOW, HIGH, LOW}) {
    pins[8] = state;
    tilt::loop();
    assert(pins[13] == state && (frequency > 0) == bool(state));
    if (state) assert(soundingPin == 6);
  }
  puts("Tilt passed two virtual D8 cycles with D13 and D6 outputs");

  knob::setup();
  assert(knob::arm.attached == 13);
  assert(knob::arm.history == std::vector<int>({0,90,180}));
  for (int sample : {0, 512, 1023, 0}) {
    pins[A3] = sample;
    knob::loop();
    assert(knob::arm.angle == (sample == 0 ? 0 : sample == 512 ? 90 : 180));
  }
  puts("Servo passed virtual startup and knob range test");

  joystick::setup();
  moveStick(0, 512, false, "LEFT", 45);
  moveStick(512, 512, false, "CENTER", 90);
  moveStick(1023, 512, false, "RIGHT", 135);
  moveStick(512, 0, false, "UP", 90);
  moveStick(512, 1023, false, "DOWN", 90);
  moveStick(512, 512, true, "CENTER", 90);
  moveStick(512, 512, false, "CENTER", 90);
  puts("Joystick passed four virtual directions, click, release, LCD, serial and steering");
  testProjects();
}
