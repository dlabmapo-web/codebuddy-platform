import { arduinoProject } from '@cove/shared';
import { describe, expect, it } from 'vitest';
import { importSketch } from './import';

function source(name: string, text = '') {
  const bytes = new TextEncoder().encode(text);
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
}

describe('Arduino classroom import', () => {
  it('keeps UTF-8 text, line endings and matching locks on repeat imports', async () => {
    const current = arduinoProject();
    current.files.push({ path: 'game.h', readOnly: true, openByDefault: false, content: '', hidden: false });
    const main = '#include <Wire.h>\r\n#include "game.h"\r\n// 게임\r\n';
    const files = [source('game.h', '#include <DHT.h>'), source('week11.ino', main)];
    const result = await importSketch(files, current);
    if (!result.ok) throw new Error(result.reason);
    expect(result.entry).toEqual('week11.ino');
    expect(result.project.files[0]).toMatchObject({ path: 'sketch.ino', content: main });
    expect(result.project.files[1]).toMatchObject({ path: 'game.h', readOnly: true, openByDefault: false });
    expect(await importSketch(files, result.project)).toEqual(result);
    expect(current).toMatchObject({ files: [{ content: '' }, { content: '' }] });
  });

  it.each([
    [[], 'entry'],
    [[source('a.ino'), source('b.ino')], 'entry'],
    [[source('a.ino'), source('a.h'), source('A.h')], 'invalid'],
    [[source('a.ino'), source('../a.h')], 'invalid'],
    [[source('a.ino', '\u0000')], 'invalid'],
    [[source('a.ino', '#include <Servo.h>'), source('a.h', '#include <Unknown.h>')], 'dependency'],
    [[source('a.ino', '#include "Game.h"'), source('game.h')], 'dependency'],
    [[source('a.ino', '#define API_KEY "example"')], 'secret'],
    [[{ ...source('a.ino'), arrayBuffer: async () => new Uint8Array([255]).buffer }], 'invalid'],
    [[{ ...source('a.ino'), size: 500000 }], 'limit'],
  ] as const)('rejects invalid selections atomically %#', async (files, reason) => {
    expect(await importSketch([...files], arduinoProject())).toMatchObject({ ok: false, reason });
  });
});
