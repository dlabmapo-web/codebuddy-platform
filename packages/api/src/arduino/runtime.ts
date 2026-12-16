import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { z } from 'zod';

// SHA256 of deploy/arduino/avr-v1.json. Change the queue when any dependency changes.
export const profile = '797bcf0e211ea9fff82f003b6b473217da7ad4f8bfc0b8c5d55d0b6d17a80ae1';
export const queueName = 'cove-arduino-' + profile;
export const active = ['queued', 'building'];
export const queueDeadline = 90_000;
export const buildDeadline = queueDeadline + 40_000;
export const artifactTTL = 15 * 60_000;
export const historyTTL = 30 * 24 * 3600_000;
export const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const sketchHash = (compiler: string, fingerprint: string, code: string) =>
  sha(JSON.stringify([compiler, 'arduino:avr:uno', 'arduino:avr:mega:cpu=atmega2560', fingerprint, code]));
export const boardSchema = z.enum(['uno', 'mega']);
export type Board = z.infer<typeof boardSchema>;
export const targetSchema = z.object({
  board: boardSchema,
  ok: z.boolean(),
  diagnostics: z.string().max(65536),
  durationMs: z.number().int().nonnegative(),
  cached: z.boolean().optional(),
  sha256: z.string().optional(),
  size: z.number().optional(),
});
export function enabled(name: 'COMPILE' | 'UPLOAD', academy: string) {
  const list = (process.env[`ARDUINO_${name}_ACADEMIES`] ?? '').split(',').map((x) => x.trim());
  return list.includes(academy) || (process.env.NODE_ENV !== 'production' && list.includes('*'));
}
export function storeRoot() {
  const dir = process.env.ARDUINO_STORE;
  if (!dir || !isAbsolute(dir) || dir === '/') throw Error('Private ARDUINO_STORE required');
  return dir;
}
export function objectPath(id: string, lease: string, board: Board) {
  return join(
    storeRoot(),
    z.uuid().parse(id) + '-' + z.uuid().parse(lease) + '-' + boardSchema.parse(board) + '.hex',
  );
}

// Only application records. AVR address extenders must not reach the bootloader.
export function validHex(data: string, board: Board) {
  if (data.length > 850_000) return false;
  const max = board === 'uno' ? 32256 : 253952;
  let offset = 0,
    done = false,
    end = 0;
  for (const line of data.trim().split(/\r?\n/)) {
    if (done || !/^:(?:[a-fA-F\d]{2}){5,260}$/.test(line)) return false;
    const b = Buffer.from(line.slice(1), 'hex');
    const size = b[0],
      type = b[3],
      address = b.readUInt16BE(1);
    if (b.length !== size + 5 || b.reduce((a, n) => a + n, 0) % 256 !== 0) return false;
    if (type === 0) {
      const start = offset + address;
      if (!size || (!end && start !== 0) || start < end || start + size > max) return false;
      end = start + size;
    } else if (type === 1 && !size && !address) done = true;
    else if ((type === 2 || type === 4) && size === 2 && !address)
      offset = b.readUInt16BE(4) * (type === 2 ? 16 : 65536);
    else return false;
  }
  return done && end > 0;
}
