import { arduinoProject, starterBundleFor } from '@cove/shared';
import { describe, expect, it } from 'vitest';
import { CompilerPool } from './compiler.js';

// Compile only. Exercise the linker with real calls in independent student sketches.
const sketches = [
  {
    name: 'Wire and johnrickman LCD',
    code: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() { Wire.begin(); lcd.init(); lcd.backlight(); lcd.print("Cove"); }
void loop() {}`,
  },
  {
    name: 'DHT with its implicit sensor dependency',
    code: `#include <DHT.h>
DHT sensor(12, DHT11);
void setup() { sensor.begin(); Serial.begin(9600); }
void loop() { Serial.println(sensor.readHumidity()); delay(2000); }`,
  },
  {
    name: 'DHT with Adafruit Unified Sensor',
    code: `#include <Adafruit_Sensor.h>
#include <DHT_U.h>
DHT_Unified sensor(12, DHT11);
void setup() { sensor.begin(); }
void loop() { sensors_event_t event; sensor.temperature().getEvent(&event); delay(2000); }`,
  },
  {
    name: 'Keypad',
    code: `#include <Keypad.h>
char keys[2][2] = {{'1', '2'}, {'3', '4'}};
byte rows[] = {2, 3}, cols[] = {4, 5};
Keypad pad(makeKeymap(keys), rows, cols, 2, 2);
void setup() { Serial.begin(9600); }
void loop() { char key = pad.getKey(); if (key) Serial.println(key); }`,
  },
  {
    name: 'TanPitch ButtonKing',
    code: `#include <ButtonKing.h>
ButtonKing button(3, HIGH, false);
void clicked() { Serial.println("click"); }
void setup() { Serial.begin(9600); button.setClick(clicked); }
void loop() { button.isClick(); }`,
  },
  {
    name: 'Adafruit NeoPixel',
    code: `#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);
void setup() { strip.begin(); strip.setPixelColor(0, strip.Color(8, 0, 0)); strip.show(); }
void loop() {}`,
  },
  {
    name: 'Servo',
    code: `#include <Servo.h>
Servo arm;
void setup() { arm.attach(9); arm.write(90); }
void loop() {}`,
  },
  {
    name: 'SoftwareSerial',
    code: `#include <SoftwareSerial.h>
SoftwareSerial port(10, 11);
void setup() { port.begin(9600); }
void loop() { if (port.available()) port.write(port.read()); }`,
  },
];

const image = process.env.COVE_INTEGRATION_ARDUINO_IMAGE;
describe.skipIf(!image)('offline Arduino classroom libraries', () => {
  it.each(sketches)('links $name on both targets', async ({ code }) => {
    const pool = new CompilerPool(image!, 0);
    try {
      const bundle = starterBundleFor(arduinoProject(code));
      const targets = await pool.compile(bundle, new AbortController().signal);
      expect(targets.map((t) => t.board)).toEqual(['uno', 'mega']);
      for (const target of targets) {
        expect(target.ok, target.diagnostics).toBe(true);
        expect(target.hex).toBeTruthy();
      }
    } finally {
      await pool.close();
    }
  }, 40_000);
});
