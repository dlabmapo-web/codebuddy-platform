import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { enabled, profile, sha, validHex } from './runtime.js';

const minimal = ':0100000001FE\n:00000001FF\n';
const upper = ':020000040002F8\n:0100000005FA\n';
describe('AVR artifacts', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('binds queue identity to the compiler lock file', () => {
    expect(sha(readFileSync(new URL('../../../../deploy/arduino/avr-v1.json', import.meta.url)))).toBe(
      profile,
    );
  });
  it('accepts valid records within the selected application area', () => {
    expect(validHex(minimal, 'uno')).toBe(true);
    const large = minimal.replace(':00000001FF', upper + ':00000001FF');
    expect(validHex(large, 'mega')).toBe(true);
    expect(validHex(large, 'uno')).toBe(false);
  });
  it.each([
    '',
    ':00000001FF',
    minimal + minimal,
    minimal.replace('FE', 'FF'),
    minimal.slice(0, 13),
    minimal.replace(':00000001FF', minimal),
    minimal.replace(':00000001FF', ':017E0000FF82\n:00000001FF'),
  ])('rejects corrupt or out-of-range output %s', (hex) => expect(validHex(hex, 'uno')).toBe(false));
  it('never enables all production academies by wildcard', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ARDUINO_UPLOAD_ACADEMIES', '*,pilot');
    expect(enabled('UPLOAD', 'other')).toBe(false);
    expect(enabled('UPLOAD', 'pilot')).toBe(true);
  });
});
