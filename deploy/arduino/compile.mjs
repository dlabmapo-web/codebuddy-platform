// This process runs inside a fresh networkless container. Never run on the API host.
import { cpSync, symlinkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const prepare = process.argv[2] === '--prepare-core';
const files = prepare
  ? [
      {
        path: 'sketch.ino',
        content: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <DHT_U.h>
#include <Adafruit_Sensor.h>
#include <Keypad.h>
#include <ButtonKing.h>
#include <Adafruit_NeoPixel.h>
#include <Servo.h>
#include <SoftwareSerial.h>
void setup() {}
void loop() {}
`,
      },
    ]
  : JSON.parse(readFileSync(0, 'utf8'));
mkdirSync('data');
for (const file of ['packages', 'package_index.json', 'library_index.json']) {
  symlinkSync('/opt/avr/data/' + file, 'data/' + file);
}
mkdirSync('sketch');
for (const { path, content } of files) {
  if (!/^(sketch\.ino|[A-Za-z0-9_][A-Za-z0-9_.-]{0,60}\.h)$/.test(path)) throw Error('Invalid file name');
  writeFileSync('sketch/' + path, content, { flag: 'wx' });
}
const results = [];
for (const [board, fqbn] of [
  ['uno', 'arduino:avr:uno'],
  ['mega', 'arduino:avr:mega:cpu=atmega2560'],
]) {
  const started = Date.now();
  const platform = '/opt/avr/precompiled/' + board;
  if (!prepare) cpSync(platform, board, { recursive: true, preserveTimestamps: true });
  const run = spawnSync(
    '/opt/avr/bin/arduino-cli',
    ['compile', '--no-color', '--jobs', '1', '--fqbn', fqbn, '--build-path', '/tmp/' + board, '/tmp/sketch'],
    { encoding: 'utf8', maxBuffer: 128 * 1024, timeout: 14000, killSignal: 'SIGKILL' },
  );
  // Ordinary source errors should still produce diagnostics for both boards.
  // A resource breach ends the entire job, even if a partial HEX exists.
  if (run.error || run.signal || run.status === null || run.status >= 128) {
    const diagnostics =
      run.error?.code === 'ETIMEDOUT'
        ? 'Compilation timed out.'
        : run.error?.code === 'ENOBUFS'
          ? 'Compiler output exceeded the limit.'
          : 'Compiler terminated unexpectedly.';
    if (prepare) throw Error(diagnostics);
    results.push({ board, ok: false, diagnostics, durationMs: Date.now() - started });
    if (board === 'uno') {
      results.push({
        board: 'mega',
        ok: false,
        diagnostics: 'Skipped because the Uno compiler was interrupted.',
        durationMs: 0,
      });
    }
    break;
  }
  let diagnostics = [run.stderr, run.stdout]
    .filter(Boolean)
    .join('\n')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replaceAll('/tmp/sketch/', '')
    .replaceAll('/opt/avr/', '')
    .replace(/\n+Used platform[ \t]+Version[ \t]+Path[\s\S]*$/, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim();
  if (prepare) {
    if (run.status !== 0) throw Error(diagnostics);
    mkdirSync(platform);
    for (const path of ['core', 'libraries', 'build.options.json']) {
      cpSync(board + '/' + path, platform + '/' + path, { recursive: true, preserveTimestamps: true });
    }
    continue;
  }
  let hex;
  if (run.status === 0) {
    try {
      hex = readFileSync('/tmp/' + board + '/sketch.ino.hex', 'ascii');
    } catch {
      diagnostics = 'No application firmware was generated.';
    }
  }
  results.push({
    board,
    ok: Boolean(hex),
    diagnostics: Buffer.from(diagnostics).subarray(0, 65532).toString(),
    durationMs: Date.now() - started,
    hex,
  });
}
process.stdout.write(JSON.stringify(results));
