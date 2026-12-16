// Representative Week 4 input priorities and note pairs for simulation.
const byte speaker = 6;
void setup() { Serial.begin(9600); }
void loop() {
  int sound = analogRead(A0), knob = analogRead(A3), light = analogRead(A1);
  int first = sound > 400 ? 880 : knob > 400 ? 660 : light < 200 ? 440 : 0;
  if (!first) return;
  Serial.println(first);
  tone(speaker, first);
  delay(150);
  tone(speaker, first + 110);
  delay(150);
  noTone(speaker);
}
