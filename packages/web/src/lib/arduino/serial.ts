import { boardHint, program, type Progress } from './avr';
import { boards, type Board } from './builds';

export class SerialTimeout extends Error {}

type SerialPort = {
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  open(options: {baudRate: number}): Promise<void>;
  close(): Promise<void>;
  setSignals(options: {dataTerminalReady: boolean; requestToSend: boolean}): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
};
type SerialApi = { requestPort(): Promise<SerialPort> };

/** Call synchronously on a Connect or Upload gesture. No remembered device
 * access on initial render and no automatic selection of a port. */
export function choosePort() {
  const serial = (navigator as Navigator & {serial?: SerialApi}).serial;
  return window.isSecureContext && serial ? serial.requestPort() : null;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function bounded<T>(task: Promise<T>, timeout: number, interrupt: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expires = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { interrupt(); reject(new SerialTimeout()); }, timeout);
  });
  try { return await Promise.race([task, expires]); }
  finally { clearTimeout(timer); }
}

/** One instance per chosen port. Serial output never enters the network
 * terminal, exercise draft, console log, analytics or keyboard history. */
export class Device {
  readonly board: Board;
  readonly label: string;
  private opened = false;
  private closed = false;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private monitorTask?: Promise<void>;
  private interrupted?: Promise<void>;
  private opening?: Promise<void>;

  constructor(private readonly port: SerialPort, confirmed?: 'makeware') {
    this.board = boardHint(port.getInfo(), confirmed);
    this.label = confirmed === 'makeware' ? 'A.I MakeWare (Uno)' : boards[this.board];
  }

  private async open(baudRate: number) {
    if (this.closed) throw Error('Port closed');
    const task = this.port.open({ baudRate }).then(() => { this.opened = true; });
    this.opening = task;
    try { await task; } finally { this.opening = undefined; }
    if (this.closed || !this.port.readable || !this.port.writable) throw Error('No serial streams');
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
  }

  private release() {
    if (this.interrupted) return this.interrupted;
    this.interrupted = this.releaseStreams().finally(() => { this.interrupted = undefined; });
    return this.interrupted;
  }

  private async releaseStreams() {
    if (this.opening) await this.opening.catch(() => {});
    const reader = this.reader;
    const writer = this.writer;
    this.reader = undefined;
    this.writer = undefined;
    await Promise.allSettled([reader?.cancel(), writer?.abort(), this.monitorTask]);
    reader?.releaseLock();
    writer?.releaseLock();
    this.monitorTask = undefined;
    if (this.opened) {
      this.opened = false;
      await this.port.close();
    }
  }

  async disconnect() {
    this.closed = true;
    await this.release();
  }

  async monitor(baud: number, onText: (chunk: string) => void, onLost: () => void) {
    await this.release();
    await this.open(baud);
    const reader = this.reader!;
    const decoder = new TextDecoder();
    this.monitorTask = (async () => {
      try {
        while (this.reader === reader && !this.closed) {
          const { done, value } = await reader.read();
          if (done) break;
          onText(decoder.decode(value, { stream: true }));
        }
      } catch { /* Removing the board may reject rather than end the stream. */ }
      finally { if (this.reader === reader && !this.closed) onLost(); }
    })();
  }

  async send(text: string) {
    const writer = this.writer;
    if (this.closed || !writer) throw Error('Disconnected');
    await bounded(writer.write(new TextEncoder().encode(text)), 3000, () => { void writer.abort().catch(() => {}); });
  }

  async upload(hex: string, progress: Progress, current: () => boolean) {
    await this.release();
    await this.open(115200);
    const reader = this.reader!;
    const writer = this.writer!;
    try {
      // Pulse DTR to enter the bootloader. A response must fill exactly
      // one frame, even if the USB stack delivers it in many chunks.
      await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
      await pause(100);
      await this.port.setSignals({ dataTerminalReady: true, requestToSend: true });
      // The pinned Uno Optiboot performs six 1/16 s LED toggles after
      // reset (avr 1.8.6 optiboot/Makefile and flash_led in optiboot.c).
      // Let startup finish without relying on the two-byte UART buffer.
      // A USB bridge can still have output from the previous sketch queued.
      // Drain it during the reset delay. Keep the outstanding read for the
      // first reply so that even a one-byte fragment cannot be lost.
      let resetting = true;
      const firstChunk = (async () => {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) throw Error('Port closed');
          if (!resetting) return chunk;
        }
      })();
      await Promise.race([pause(this.board === 'uno' ? 480 : 200), firstChunk]);
      let first = true;
      async function exchange(frame: Uint8Array, size: number) {
        resetting = false;
        await writer.write(frame);
        const bytes = new Uint8Array(size);
        let cursor = 0;
        while (cursor < size) {
          const { value, done } = await (first ? firstChunk : reader.read());
          first = false;
          if (done) throw Error('Port closed');
          if (value.byteLength > size - cursor) throw Error('Oversized bootloader reply');
          bytes.set(value, cursor);
          cursor += value.byteLength;
        }
        return bytes;
      }
      const deadline = Date.now() + 120_000;
      await program(this.board, hex, (frame, size) => {
        if (this.closed || Date.now() > deadline) throw Error('Upload interrupted');
        return bounded(exchange(frame, size), 1800, () => { void reader.cancel().catch(() => {}); });
      }, progress, current);
    } finally { await this.release(); }
  }
}
