// Week 7 simulation only. Classroom hardware requires separate power and travel checks.
#include <Servo.h>
Servo arm;
void setup() {
  arm.attach(13);
  for (int position = 0; position <= 180; position += 90) {
    arm.write(position);
    delay(1000);
  }
}
void loop() {
  arm.write(map(analogRead(A3), 0, 1023, 0, 180));
  delay(20);
}
