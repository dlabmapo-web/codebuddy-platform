import { describe, expect, it, vi } from 'vitest';
import { boardHint, BoardMismatch, parseHex, program, type Exchange } from './avr';
import type { Board } from './builds';
import { choosePort, Device } from './serial';

const tiny = ':0400000001020304F2\n:00000001FF';

/** Synthetic bootloaders keep application pages in memory only. No global
 * Serial API is used for these tests. Feed deliberately corrupt replies. */
function bootloader(board: Board, options: { wrongChip?: boolean; corrupt?: boolean } = {}) {
  const bytes = new Uint8Array(253952);
  let address = 0;
  let writes = 0;
  const exchange: Exchange = async (frame, length) => {
    const mega = board === 'mega';
    const payload = mega ? frame.slice(5, -1) : frame.slice(0, -1);
    const command = payload[0];
    let data: number[] = [];
    if (mega) {
      expect(frame[0]).toBe(0x1b);
      expect(frame.reduce((acc, byte) => acc ^ byte, 0)).toBe(0);
      expect(frame[2] * 256 + frame[3]).toBe(payload.length);
    } else expect(frame[frame.length - 1]).toBe(0x20);
    switch (command) {
      case 1: data = [8, ...new TextEncoder().encode('AVRISP_2')]; break;
      case 0x75: data = [0x1e, 0x95, options.wrongChip ? 0x00 : 0x0f]; break;
      case 0x1b: data = [[0x1e, 0x98, options.wrongChip ? 0x00 : 0x01][payload[4]], 0]; break;
      case 0x55: address = 2 * (payload[1] + payload[2] * 256); break;
      case 6: address = 2 * (payload[2] * 65536 + payload[3] * 256 + payload[4]); break;
      case 0x64:
      case 0x13:
        expect(payload[1] * 256 + payload[2]).toBe(mega ? 256 : 128);
        bytes.set(payload.subarray(mega ? 10 : 4), address);
        writes++;
        break;
      case 0x74:
      case 0x14:
        data = Array.from(bytes.slice(address, address + payload[1] * 256 + payload[2]));
        if (options.corrupt) data[1] ^= 1;
        if (mega) data.push(0);
        break;
      case 0x30: case 0x10: case 0x11: case 0x50: case 0x51: break;
      default: throw Error('Unexpected command');
    }
    const reply = mega ? [0x1b, frame[1], (2 + data.length) >> 8, (2 + data.length) & 255, 0x0e, command, 0, ...data] :
      [0x14, ...data, 0x10];
    if (mega) reply.push(reply.reduce((acc, byte) => acc ^ byte, 0));
    if (length) expect(reply.length).toBe(length);
    return Uint8Array.from(reply);
  };
  return { exchange, bytes, get writes() { return writes; } };
}

describe('AVR uploader', () => {
  it('rejects unmapped bridges before opening a serial port', () => {
    expect(boardHint({usbVendorId: 0x2341, usbProductId: 0x0042})).toBe('mega');
    expect(boardHint({usbVendorId: 0x2341, usbProductId: 0x0043})).toBe('uno');
    expect(() => boardHint({})).toThrow(BoardMismatch);
    expect(() => boardHint({usbVendorId: 0x8888, usbProductId: 0x0043})).toThrow(BoardMismatch);
  });
  it('requires a confirmed MakeWare and a matching processor behind a CH340', async () => {
    const bridge = { usbVendorId: 0x1a86, usbProductId: 0x7523 };
    expect(() => boardHint(bridge)).toThrow(BoardMismatch);
    expect(() => boardHint({ ...bridge, usbProductId: 0x7522 }, 'makeware')).toThrow(BoardMismatch);
    expect(() => boardHint({ usbVendorId: 0x2341, usbProductId: 0x42 }, 'makeware')).toThrow(BoardMismatch);
    const profile = boardHint(bridge, 'makeware');
    expect(profile).toBe('uno');
    const wrong = bootloader('uno', { wrongChip: true });
    await expect(program(profile, tiny, wrong.exchange, vi.fn(), () => true)).rejects.toThrow(BoardMismatch);
    expect(wrong.writes).toBe(0);
  });
  it.each([
    '', ':00000001FF', tiny.replace('F2', 'F1'), tiny.slice(0, -12),
    tiny + '\n:00000001FF', tiny.replace(':00000001FF', tiny),
    ':0400000001020304F2\n:017E0000FF82\n:00000001FF',
  ])('refuses malformed, overlapping or out-of-range HEX before touching hardware', async hex => {
    const exchange = vi.fn();
    await expect(program('uno', hex, exchange, vi.fn(), () => true)).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
  });
  it('interprets segment and linear addresses in large Mega images', () => {
    const large = ':0400000001020304F2\n:020000040002F8\n:0100000005FA\n:00000001FF';
    const segmented = large.replace(':020000040002F8', ':020000022000DC');
    expect(parseHex(large, 'mega')[131072]).toBe(5);
    expect(parseHex(segmented, 'mega')[131072]).toBe(5);
    expect(() => parseHex(large, 'uno')).toThrow();
  });
  it.each(['uno', 'mega'] as const)('writes only after a matched %s signature, then verifies all bytes', async board => {
    const device = bootloader(board);
    const report = vi.fn();
    await program(board, tiny, device.exchange, report, () => true);
    expect(device.writes).toBe(1);
    expect(device.bytes.slice(0, 6)).toEqual(Uint8Array.of(1, 2, 3, 4, 255, 255));
    expect(report.mock.calls).toEqual([['writing', 100], ['verifying', 100]]);
  });
  it.each(['uno', 'mega'] as const)('rejects a wrong %s signature or stale editor snapshot before sending data', async board => {
    const wrong = bootloader(board, {wrongChip: true});
    await expect(program(board, tiny, wrong.exchange, vi.fn(), () => true)).rejects.toThrow(BoardMismatch);
    expect(wrong.writes).toBe(0);
    const stale = bootloader(board);
    await expect(program(board, tiny, stale.exchange, vi.fn(), () => false)).rejects.toThrow('Stale');
    expect(stale.writes).toBe(0);
  });
  it.each(['uno', 'mega'] as const)('fails a bad %s read-back and never retries a write', async board => {
    const device = bootloader(board, {corrupt: true});
    await expect(program(board, tiny, device.exchange, vi.fn(), () => true)).rejects.toThrow('Read-back mismatch');
    expect(device.writes).toBe(1);
  });
});

describe('browser serial ownership', () => {
  it('requests a port synchronously, only on a secure origin', async () => {
    const requestPort = vi.fn(async () => null);
    try {
      vi.stubGlobal('navigator', {serial: {requestPort}});
      vi.stubGlobal('window', {isSecureContext:false});
      expect(choosePort()).toBeNull();
      expect(requestPort).not.toHaveBeenCalled();
      vi.stubGlobal('window', {isSecureContext:true});
      const result = choosePort();
      expect(requestPort).toHaveBeenCalledOnce();
      await result;
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([
    { label: 'Uno R3', usbVendorId: 0x2341, usbProductId: 0x43, confirmation: undefined },
    { label: 'A.I MakeWare (Uno)', usbVendorId: 0x1a86, usbProductId: 0x7523, confirmation: 'makeware' as const },
  ])('pauses serial echo on $label for flash and verification, then restores baud and releases the port', async ({ label, usbVendorId, usbProductId, confirmation }) => {
    const fake = bootloader('uno');
    const logs: string[] = [];
    const lost = vi.fn();
    let incoming: ReadableStreamDefaultController<Uint8Array>;
    const port = {
      getInfo: () => ({usbVendorId, usbProductId}),
      setSignals: vi.fn(async ({dataTerminalReady}: {dataTerminalReady: boolean}) => {
        if (dataTerminalReady && !confirmation) {
          // The USB bridge can deliver the old sketch's last line across reset.
          incoming.enqueue(new Uint8Array(71));
          incoming.enqueue(new TextEncoder().encode('22.1 C  |  38.0 % RH\r\n'));
        }
      }),
      readable: null as ReadableStream<Uint8Array> | null,
      writable: null as WritableStream<Uint8Array> | null,
      open: vi.fn(async ({baudRate}: {baudRate: number}) => {
        port.readable = new ReadableStream({start(controller) { incoming = controller; }});
        port.writable = new WritableStream({async write(frame: Uint8Array) {
          const reply = baudRate === 115200 ? await fake.exchange(frame, 0) : frame;
          incoming.enqueue(reply.slice(0, 1));
          incoming.enqueue(reply.slice(1));
        }});
      }),
      close: vi.fn(async () => {
        expect(port.readable?.locked).toBe(false);
        expect(port.writable?.locked).toBe(false);
      }),
    };
    const device = new Device(port, confirmation);
    expect(device.board).toBe('uno');
    expect(device.label).toBe(label);
    await device.monitor(9600, text => logs.push(text), lost);
    await device.send('안녕');
    await device.upload(tiny, vi.fn(), () => true);
    await device.monitor(9600, text => logs.push(text), lost);
    await device.send('echo');
    await device.disconnect();
    expect(logs.join('')).toBe('안녕echo');
    expect(port.open.mock.calls.map(([opts]) => opts.baudRate)).toEqual([9600, 115200, 9600]);
    expect(port.close).toHaveBeenCalledTimes(3);
    expect(lost).not.toHaveBeenCalled();
  });
  it('rejects unexpected bytes after sync without issuing another command', async () => {
    let incoming: ReadableStreamDefaultController<Uint8Array>;
    const write = vi.fn(() => incoming.enqueue(Uint8Array.of(0, 0x14, 0x10)));
    const port = {
      getInfo: () => ({usbVendorId: 0x2341, usbProductId: 0x43}),
      setSignals: async () => {},
      readable: new ReadableStream<Uint8Array>({start(controller) { incoming = controller; }}),
      writable: new WritableStream<Uint8Array>({write}),
      open: async () => {},
      close: vi.fn(async () => {}),
    };
    await expect(new Device(port).upload(tiny, vi.fn(), () => true)).rejects.toThrow('Oversized bootloader reply');
    expect(write).toHaveBeenCalledTimes(1);
    expect(port.close).toHaveBeenCalledOnce();
  });
  it('stops before sync if the reader closes during reset', async () => {
    const write = vi.fn();
    const port = {
      getInfo: () => ({usbVendorId: 0x2341, usbProductId: 0x42}),
      setSignals: async () => {},
      readable: new ReadableStream<Uint8Array>({start(controller) { controller.close(); }}),
      writable: new WritableStream<Uint8Array>({write}),
      open: async () => {},
      close: vi.fn(async () => {}),
    };
    await expect(new Device(port).upload(tiny, vi.fn(), () => true)).rejects.toThrow('Port closed');
    expect(write).not.toHaveBeenCalled();
    expect(port.close).toHaveBeenCalledOnce();
  });
});
