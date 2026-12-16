// Week 5 fixture. Signals on a simulated Coding Array.
const byte sensor = 8, light = 13, sound = 6;
void setup() {
  pinMode(sensor, INPUT);
  pinMode(light, OUTPUT);
}
void loop() {
  bool tilted = digitalRead(sensor) == HIGH;
  digitalWrite(light, tilted);
  if (tilted) tone(sound, 440);
  else noTone(sound);
}
