// Week 8 simulation. Patterns are placeholders for the instructor's examples.
#include <Servo.h>
#include <Keypad.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
byte rows[] = {12, 6}, cols[] = {3, 11};
char keys[2][2] = {{'A', 'B'}, {'C', 'D'}};
Keypad keypad(makeKeymap(keys), rows, cols, 2, 2);
LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo latch;
const char pattern[] = "LRUDABCD";
byte step = 0;
bool centered = true;
void statusLine(const char* text) {
  lcd.clear();
  lcd.print(text);
  Serial.println(text);
}
void setup() {
  Serial.begin(9600);
  pinMode(2, OUTPUT);
  pinMode(4, INPUT);
  latch.attach(13);
  latch.write(0);
  lcd.init();
  lcd.backlight();
  statusLine("Locked");
}
void loop() {
  if (step == 8) {
    digitalWrite(2, LOW);
    delayMicroseconds(2);
    digitalWrite(2, HIGH);
    delayMicroseconds(10);
    digitalWrite(2, LOW);
    unsigned long us = pulseIn(4, HIGH, 30000UL);
    if (us && us * 0.017f < 10) {
      statusLine("Open");
      latch.write(90);
      delay(1000);
      latch.write(0);
      step = 0;
      statusLine("Locked");
    }
    delay(100);
    return;
  }
  if (step >= 4) {
    int x = analogRead(A1), y = analogRead(A2);
    centered = x >= 300 && x <= 723 && y >= 300 && y <= 723;
  }
  char input;
  if (step < 4) {
    int x = analogRead(A1), y = analogRead(A2);
    input = x < 300 ? 'L' : x > 723 ? 'R' : y < 300 ? 'U' : y > 723 ? 'D' : 0;
    if (!input) { centered = true; return; }
    if (!centered) return;
    centered = false;
  } else {
    input = keypad.getKey();
    if (!input) return;
  }
  if (input != pattern[step]) {
    step = 0;
    statusLine("Retry");
  } else if (++step == 4) statusLine("Keypad");
  else if (step == 8) statusLine("Waiting");
}
