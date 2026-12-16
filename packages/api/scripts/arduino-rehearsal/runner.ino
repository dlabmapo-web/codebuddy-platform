// Week 11 mechanics fixture. One obstacle, two LCD rows, restart on press.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include "RunGame_Header.h"
LiquidCrystal_I2C lcd(0x27, 16, 2);
volatile bool pressed = false;
bool stopped = false;
byte air = 0;
unsigned long distance = 0;
void tap() { pressed = true; }
void setup() {
  pinMode(3, INPUT);
  attachInterrupt(digitalPinToInterrupt(3), tap, RISING);
  lcd.init();
  lcd.backlight();
  lcd.createChar(0, walker);
}
void loop() {
  if (pressed) {
    pressed = false;
    if (stopped) {
      distance = 0;
      stopped = false;
    } else if (air == 0) air = 3;
  }
  if (stopped) return;
  lcd.clear();
  byte obstacle = trackLength - 1 - distance % trackLength;
  if (obstacle == 0 && !air) {
    stopped = true;
    lcd.print("Game over");
    return;
  }
  lcd.setCursor(obstacle, 1);
  lcd.print("#");
  lcd.setCursor(0, air ? 0 : 1);
  lcd.write(byte(0));
  if (air) air--;
  distance++;
  delay(100);
}
