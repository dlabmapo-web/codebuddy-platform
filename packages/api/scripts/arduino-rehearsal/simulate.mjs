// Run the midterm and kit exercises on a host C++ compiler with deterministic fake I/O.
// The separate browser run verifies the real Arduino library and AVR compiler builds.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const work = mkdtempSync(join(tmpdir(), 'cove-midterm-'));
try {
  for (const header of ['Wire', 'Servo', 'LiquidCrystal_I2C', 'DHT', 'Keypad'])
    writeFileSync(join(work, header + '.h'), '');
  const exe = join(work, 'check');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-I',
    work,
    fileURLToPath(new URL('simulate.cpp', import.meta.url)),
    '-o',
    exe,
  ]);
  execFileSync(exe, [], { stdio: 'inherit' });
} finally {
  rmSync(work, { recursive: true, force: true });
}

// Optionally verify the fixtures against both actual AVR library sets.
if (process.argv.includes('--avr')) {
  const image = process.env.ARDUINO_IMAGE;
  if (!/^sha256:[0-9a-f]{64}$/.test(image ?? '')) throw Error('Expected the local Cove Arduino image ID');
  const { CompilerPool } = await import('../../dist/src/arduino/compiler.js');
  const { encodeFileBundle } = await import('@cove/shared');
  const pool = new CompilerPool(image, 0);
  const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
  try {
    for (const name of [
      'claps',
      'crossing',
      'tilt',
      'knob',
      'joystick',
      'melody',
      'chick',
      'lock',
      'runner',
    ]) {
      const files = [{ path: 'sketch.ino', content: read(name + '.ino') }];
      if (name === 'runner') files.push({ path: 'RunGame_Header.h', content: read('RunGame_Header.h') });
      const results = await pool.compile(encodeFileBundle(files), AbortSignal.timeout(60000));
      for (const board of ['uno', 'mega']) {
        const result = results.find((r) => r.board === board);
        if (!result?.ok || !result.hex) throw Error(name + ' ' + board + ' ' + result?.diagnostics);
        console.log(name, board, 'built in', result.durationMs, 'ms');
      }
    }
  } finally {
    await pool.close();
  }
}
