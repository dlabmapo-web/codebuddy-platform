// Virtual pin assignments only. Never use this as a classroom wiring diagram.
#include <Servo.h>
Servo gate;
const byte trigger = 2, echoPin = 4, red = 5, green = 6, buzzer = 7;
void showCrossing(float cm) {
  bool near = cm > 0 && cm < 10;
  digitalWrite(green, near);
  digitalWrite(red, !near);
  if (near) tone(buzzer, 880);
  else noTone(buzzer);
  gate.write(near ? 90 : 0);
}
void setup() {
  Serial.begin(9600);
  pinMode(trigger, OUTPUT);
  pinMode(echoPin, INPUT);
  pinMode(red, OUTPUT);
  pinMode(green, OUTPUT);
  gate.attach(9);
  showCrossing(0);
}
void loop() {
  digitalWrite(trigger, LOW);
  delayMicroseconds(2);
  digitalWrite(trigger, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigger, LOW);
  float cm = pulseIn(echoPin, HIGH, 30000UL) * 0.017f;
  Serial.println(cm);
  showCrossing(cm);
  delay(1000);
}
