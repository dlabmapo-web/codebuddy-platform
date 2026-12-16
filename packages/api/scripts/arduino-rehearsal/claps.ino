// Simulated inputs. Threshold is for the test fixture only.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
byte count = 0;
bool armed = true;
unsigned long last = 0UL - 250UL;

void resetRow() {
  lcd.clear();
  lcd.setCursor(5, 0);
  lcd.print(">clap<");
}
void setup() {
  Serial.begin(9600);
  lcd.init();
  lcd.backlight();
  resetRow();
}
void loop() {
  int level = analogRead(A0);
  if (level < 150) armed = true;
  if (level < 400 || !armed) return;
  armed = false;
  if (millis() - last < 250) return;
  last = millis();
  if (++count > 16) {
    count = 0;
    resetRow();
  } else {
    lcd.setCursor(count - 1, 1);
    lcd.print("*");
  }
  Serial.println(count);
}
