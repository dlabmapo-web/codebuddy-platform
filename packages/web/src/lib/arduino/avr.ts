import type { Board } from './builds';

const profiles = {
  uno: { page: 128, flash: 32_256, signature: [0x1e, 0x95, 0x0f] },
  mega: { page: 256, flash: 253_952, signature: [0x1e, 0x98, 0x01] },
};

export class BoardMismatch extends Error {}
export class VerificationError extends Error {}

type UsbInfo = { usbVendorId?: number; usbProductId?: number };

// The CH340 is shared by many unrelated products. Require an explicit
// MakeWare selection for this port and still verify the chip before writing.
export function isCh340(info: UsbInfo) {
  return info.usbVendorId === 0x1a86 && info.usbProductId === 0x7523;
}

export function boardHint(info: UsbInfo, confirmed?: 'makeware'): Board {
  if (confirmed === 'makeware') {
    if (!isCh340(info)) throw new BoardMismatch();
    return 'uno';
  }
  const { usbVendorId: vid, usbProductId: pid } = info;
  if ((vid === 0x2341 && (pid === 1 || pid === 0x0243 || pid === 0x006a)) ||
      ((vid === 0x2341 || vid === 0x2a03) && pid === 0x0043)) return 'uno';
  if ((vid === 0x2341 && (pid === 0x0210 || pid === 0x0242)) ||
      ((vid === 0x2341 || vid === 0x2a03) && (pid === 0x0010 || pid === 0x0042))) return 'mega';
  throw new BoardMismatch();
}

/** Parse Intel HEX with a second, local check against the selected board.
 * Allow application data plus segment/linear addresses and a single EOF. */
export function parseHex(hex: string, board: Board) {
  const profile = profiles[board];
  const data = new Uint8Array(profile.flash).fill(0xff);
  let base = 0, end = 0, eof = false;
  for (const line of hex.trim().split(/\r?\n/)) {
    if (eof || !/^:(?:[0-9a-f]{2}){5,260}$/i.test(line)) throw Error('Malformed HEX');
    const bytes = Uint8Array.from(line.slice(1).match(/../g)!, pair => parseInt(pair, 16));
    const count = bytes[0], addr = bytes[1] * 256 + bytes[2], type = bytes[3];
    if (count + 5 !== bytes.length || bytes.reduce((a, b) => a + b, 0) % 256 !== 0) throw Error('HEX checksum');
    if (type === 0) {
      const start = base + addr;
      if (!count || (!end && start !== 0) || start < end || start + count > profile.flash) throw Error('Invalid flash range');
      data.set(bytes.subarray(4, 4 + count), start);
      end = start + count;
    } else if (type === 1 && !count && !addr) {
      eof = true;
    } else if ((type === 2 || type === 4) && count === 2 && !addr) {
      base = (bytes[4] * 256 + bytes[5]) * (type === 2 ? 16 : 65_536);
    } else throw Error('Unsupported HEX record');
  }
  if (!end || !eof) throw Error('Incomplete image');
  return data.subarray(0, Math.ceil(end / profile.page) * profile.page);
}

export type Exchange = (frame: Uint8Array, responseLength: number) => Promise<Uint8Array>;
export type Progress = (phase: 'writing' | 'verifying', percent: number) => void;

function unoProtocol(exchange: Exchange) {
  async function send(payload: number[], length = 0) {
    const reply = await exchange(Uint8Array.from([...payload, 0x20]), length + 2);
    if (reply.length !== length + 2 || reply[0] !== 0x14 || reply[reply.length - 1] !== 0x10) throw Error('STK500 reply');
    return reply.subarray(1, -1);
  }
  return {
    async identify() {
      await send([0x30]);
      await send([0x50]);
      return send([0x75], 3);
    },
    load: (word: number) => send([0x55, word & 255, word >> 8]),
    write: (chunk: Uint8Array) => send([0x64, 0, chunk.length, 0x46, ...chunk]),
    read: (size: number) => send([0x74, 0, size, 0x46], size),
    leave: () => send([0x51]),
  };
}

function megaProtocol(exchange: Exchange) {
  let sequence = 0;
  async function send(payload: number[], length = 0) {
    sequence = (sequence + 1) & 255;
    const frame = [0x1b, sequence, payload.length >> 8, payload.length & 255, 0x0e, ...payload];
    frame.push(frame.reduce((a, b) => a ^ b, 0));
    const response = await exchange(Uint8Array.from(frame), length + 8);
    if (response.length !== length + 8 || response[0] !== 0x1b || response[1] !== sequence ||
        (response[2] << 8 | response[3]) !== length + 2 || response[4] !== 0x0e ||
        response[5] !== payload[0] || response[6] !== 0 || response.reduce((a, b) => a ^ b, 0) !== 0) {
      throw Error('STK500v2 reply');
    }
    return response.subarray(7, -1);
  }
  async function read(payload: number[], length: number) {
    const result = await send(payload, length + 1);
    if (result[length] !== 0) throw Error('STK500v2 read failed');
    return result.subarray(0, length);
  }
  return {
    async identify() {
      const hello = await send([0x01], 9);
      if (hello[0] !== 8 || new TextDecoder().decode(hello.subarray(1)) !== 'AVRISP_2') throw new BoardMismatch();
      await send([0x10, 200, 100, 25, 32, 0, 0x53, 3, 0xac, 0x53, 0, 0]);
      const signature = new Uint8Array(3);
      for (let i = 0; i < 3; i++) signature[i] = (await read([0x1b, 4, 0x30, 0, i, 0], 1))[0];
      return signature;
    },
    load: (word: number) => send([6, 0, word >> 16, (word >> 8) & 255, word & 255]),
    write: (chunk: Uint8Array) => send([0x13, chunk.length >> 8, chunk.length & 255, 0xc1, 10, 0x40, 0x4c, 0x20, 0xff, 0xff, ...chunk]),
    read: (size: number) => read([0x14, size >> 8, size & 255, 0x20], size),
    leave: () => send([0x11, 1, 1]),
  };
}

/** ArduinoCore-avr boards.txt selects Optiboot STK500 for Uno R3 and
 * Wiring/STK500v2 for Mega 2560. Only page writes to application flash are
 * supported. Never retry an interrupted write or modify bootloaders/fuses. */
export async function program(board: Board, hex: string, exchange: Exchange, progress: Progress, current: () => boolean) {
  const image = parseHex(hex, board);
  const { page, signature } = profiles[board];
  const protocol = board === 'uno' ? unoProtocol(exchange) : megaProtocol(exchange);
  const actual = await protocol.identify();
  if (!signature.every((byte, i) => actual[i] === byte)) throw new BoardMismatch();

  for (const phase of ['writing', 'verifying'] as const) {
    let shown = -1;
    for (let offset = 0; offset < image.length; offset += page) {
      await protocol.load(offset / 2);
      const chunk = image.subarray(offset, offset + page);
      if (phase === 'writing') {
        if (!offset && !current()) throw Error('Stale firmware');
        await protocol.write(chunk);
      } else {
        const check = await protocol.read(page);
        if (!chunk.every((byte, i) => check[i] === byte)) throw new VerificationError('Read-back mismatch');
      }
      const percent = Math.floor((offset + page) * 100 / image.length);
      if (percent !== shown) progress(phase, percent);
      shown = percent;
    }
  }
  await protocol.leave();
}
