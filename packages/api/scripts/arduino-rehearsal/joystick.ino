// Week 7 simulation. Analog Wing inputs and steering homework share one sketch.
// D13 is a virtual servo output here. Do not use as a wiring guide.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Servo.h>
LiquidCrystal_I2C screen(0x27, 16, 2);
Servo wheel;
void setup() {
  Serial.begin(9600);
  pinMode(A3, INPUT);
  screen.init();
  screen.backlight();
  screen.clear();
  wheel.attach(13);
}
void loop() {
  int x = analogRead(A1), y = analogRead(A2);
  bool pressed = digitalRead(A3) == HIGH;
  const char* direction = x < 300 ? "LEFT" : x > 723 ? "RIGHT" :
                          y < 300 ? "UP" : y > 723 ? "DOWN" : "CENTER";
  screen.setCursor(0, 0);
  screen.print("      ");
  screen.setCursor(0, 0);
  screen.print(direction);
  screen.setCursor(0, 1);
  screen.print(pressed ? "CLICK" : "     ");
  Serial.println(direction);
  if (pressed) Serial.println("CLICK");
  wheel.write(x < 300 ? 45 : x > 723 ? 135 : 90);
  delay(100);
}
