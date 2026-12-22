import type { Socket } from 'socket.io-client';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createStudentDocumentPublisher } from './student-document-publisher';

function setup() {
  vi.useFakeTimers();
  const learner = new Y.Doc();
  const teacher = new Y.Doc();
  const socket = { connected: true, timeout: vi.fn(), emit: vi.fn() };
  socket.timeout.mockReturnValue(socket);
  const publisher = createStudentDocumentPublisher(socket as unknown as Socket, id => id === 'draft');
  learner.on('update', (update: Uint8Array) => publisher.publish('draft', update));
  const write = (value: string) => learner.getText('code').insert(learner.getText('code').length, value);
  return { learner, teacher, socket, publisher, write };
}
afterEach(() => vi.useRealTimers());

it.each(['rate limit', 'lost acknowledgement'])('delivers the final characters after a %s while both editors are idle', async failure => {
  const h = setup();
  let attempts = 0;
  h.socket.emit.mockImplementation((_event, packet, ack) => {
    if (++attempts === 2) {
      if (failure === 'rate limit') ack(null, { ok: false, code: 'RATE_LIMITED' });
      else { Y.applyUpdate(h.teacher, packet.update); ack(new Error('timeout')); }
    } else { Y.applyUpdate(h.teacher, packet.update); ack(null, { ok: true }); }
  });
  try {
    h.write('print(value + '); h.write('1'); h.write(')');
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(301);
    expect(attempts).toBe(3);
    expect(h.teacher.getText('code').toString()).toBe('print(value + 1)');
  } finally { h.publisher.reset(); h.learner.destroy(); h.teacher.destroy(); }
});

it('discards queued operations and late replies when the original connection or draft retires', async () => {
  const h = setup();
  try {
    h.write('A'); h.write('B');
    const [[,, late]] = h.socket.emit.mock.calls;
    h.publisher.reset();
    late(new Error('Disconnected'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.socket.emit).toHaveBeenCalledTimes(1);
  } finally { h.publisher.reset(); h.learner.destroy(); h.teacher.destroy(); }
});

it('sends a typing burst in order with one outstanding acknowledgement and no timer delay', () => {
  const h = setup();
  try {
    for (const char of 'print(83006)') h.write(char);
    expect(h.socket.emit).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 2; i++) {
      const [, packet, acknowledge] = h.socket.emit.mock.calls[i]!;
      Y.applyUpdate(h.teacher, packet.update);
      acknowledge(null, { ok: true });
    }
    expect(h.socket.emit).toHaveBeenCalledTimes(2);
    expect(h.teacher.getText('code').toString()).toBe('print(83006)');
  } finally { h.publisher.reset(); h.learner.destroy(); h.teacher.destroy(); }
});

it.each([
  ['a'.repeat(64), 'CONTENT_EDIT_CONFLICT'],
  [undefined, 'MONITORING_ACCESS_DENIED'],
] as const)('reports a rejected edit without replaying queued changes (%s, %s)', async (fingerprint, code) => {
  vi.useFakeTimers();
  const socket = { connected: true, timeout: vi.fn(), emit: vi.fn() };
  socket.timeout.mockReturnValue(socket);
  const rejected = vi.fn();
  const publisher = createStudentDocumentPublisher(socket as unknown as Socket, () => true, fingerprint, rejected);
  publisher.publish('draft', new Uint8Array([1]));
  publisher.publish('draft', new Uint8Array([2]));
  const [, packet, ack] = socket.emit.mock.calls[0]!;
  expect(packet.projectFingerprint).toBe(fingerprint);
  ack(null, { ok: false, code });
  await vi.advanceTimersByTimeAsync(5000);
  expect(rejected).toHaveBeenCalledOnce();
  expect(socket.emit).toHaveBeenCalledOnce();
});
