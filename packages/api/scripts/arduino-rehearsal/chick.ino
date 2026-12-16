// Week 6 interaction fixture. Example thresholds, states and custom glyph.
#include <DHT.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
DHT climate(12, DHT11);
LiquidCrystal_I2C lcd(0x27,16,2);
byte bird[] = { 0, 6, 13, 15, 30, 15, 6, 10 };
bool started = false;
void setup() {
  pinMode(A2, INPUT);
  pinMode(7, INPUT);
  pinMode(8, INPUT);
  lcd.init();
  lcd.backlight();
  lcd.createChar(0, bird);
  climate.begin();
}
void loop() {
  lcd.clear();
  if (!started) {
    lcd.print("Use magnet");
    started = digitalRead(A2) == LOW;
    delay(100);
    return;
  }
  float t = climate.readTemperature(), h = climate.readHumidity();
  if (isnan(t) || isnan(h)) {
    lcd.print("No signal");
  } else {
    lcd.print(t < 20 || t > 30 || h < 30 || h > 70 ? "Check" :
              digitalRead(8) ? "Tilt" : digitalRead(7) == LOW ? "Near" : "Happy");
    lcd.setCursor(10, 0);
    lcd.print(int(t));
    lcd.setCursor(10, 1);
    lcd.print(int(h));
    lcd.setCursor(3, 1);
    lcd.write(byte(0));
  }
  delay(2000);
}
