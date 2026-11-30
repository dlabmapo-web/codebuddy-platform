// @vitest-environment happy-dom
import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io-client';
import { afterEach, expect, it, vi } from 'vitest';
import { attachMonitoringRecovery, closeMonitoringSocket, monitoringSynchronized } from './socket-recovery';

function token(session: string, version: number) {
  return 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ sub: 'student', session_id: session, exp: version })).toString('base64url') + '.test';
}

const sockets: Socket[] = [];
afterEach(() => { sockets.splice(0).forEach(closeMonitoringSocket); });

function setup() {
  let current = token('first', 1);
  let notify!: (event: string, session: { access_token: string } | null) => void;
  const unsubscribe = vi.fn();
  const read = vi.fn(async () => ({ data: { session: { access_token: current } } }));
  const auth = {
    getSession: read,
    onAuthStateChange: (fn: typeof notify) => {
      notify = fn;
      return { data: { subscription: { unsubscribe } } };
    },
  };
  const sendRenewal = vi.fn();
  const transport = Object.assign(new EventEmitter(), {
    connected: false,
    timeout: () => ({ emit: sendRenewal }),
    active: false,
    auth: vi.fn<(send: (data: { token: string | null }) => void) => void>(),
    connect: vi.fn(() => { transport.active = true; }),
    disconnect: vi.fn(() => { transport.active = false; }),
    close: vi.fn(() => { transport.active = false; }),
  });
  const socket = transport as unknown as Socket;
  sockets.push(socket);
  attachMonitoringRecovery(socket, auth as unknown as Parameters<typeof attachMonitoringRecovery>[1]);
  const issue = (next = current) => {
    current = next;
    notify('TOKEN_REFRESHED', { access_token: next });
  };
  notify('INITIAL_SESSION', { access_token: current });
  const handshake = () => new Promise<{ token: string | null }>(resolve => transport.auth(resolve));
  const serverClose = () => { transport.active = false; transport.emit('disconnect', 'io server disconnect'); };
  return { socket, transport, read, issue, notify, handshake, serverClose, unsubscribe, sendRenewal };
}

it('recovers while idle when renewal preceded the close and coalesces concurrent signals', async () => {
  const h = setup(); await Promise.resolve();
  expect((await h.handshake()).token).toBe(token('first', 1));
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(1);
  h.serverClose();
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('pointerdown'));
  window.dispatchEvent(new Event('keydown'));
  await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(2);
  expect((await h.handshake()).token).toBe(token('first', 2));
  monitoringSynchronized(h.socket);
  h.serverClose(); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(3);
});

it('waits for a different credential after a replacement closes before it restores the watch', async () => {
  const h = setup(); await Promise.resolve(); await h.handshake();
  h.serverClose(); await Promise.resolve(); await h.handshake();
  h.serverClose(); await Promise.resolve();
  for (let i = 0; i < 20; i++) window.dispatchEvent(new Event('keydown'));
  expect(h.transport.connect).toHaveBeenCalledTimes(2);
  expect(h.read).toHaveBeenCalledTimes(2);
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(3);
});

it('leaves native transport backoff alone and retries a refused credential only after renewal', async () => {
  const h = setup(); await Promise.resolve(); await h.handshake();
  h.transport.emit('disconnect', 'transport close');
  h.transport.emit('connect_error');
  window.dispatchEvent(new Event('online')); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(1);
  h.transport.active = false; h.transport.emit('connect_error');
  window.dispatchEvent(new Event('pointerdown')); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(1);
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.transport.connect).toHaveBeenCalledTimes(2);
});

it('pauses the existing transport offline and rejoins on network return with no user input', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get');
  try {
    const h = setup(); await Promise.resolve();
    await h.handshake();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('keydown'));
    expect(h.transport.disconnect).toHaveBeenCalledOnce();
    expect(h.transport.connect).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(h.transport.connect).toHaveBeenCalledTimes(2);
  } finally { online.mockRestore(); }
});

it.each(['sign-out', 'new session', 'dispose'])('cancels an in-flight auth read after %s', async reason => {
  const h = setup(); await Promise.resolve();
  let finish!: () => void;
  h.read.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ data: { session: { access_token: token('first', 1) } } });
  }));
  const send = vi.fn(); h.transport.auth(send);
  if (reason === 'sign-out') h.notify('SIGNED_OUT', null);
  if (reason === 'new session') h.issue(token('second', 1));
  if (reason === 'dispose') closeMonitoringSocket(h.socket);
  finish(); await Promise.resolve();
  window.dispatchEvent(new Event('pageshow'));
  expect(send).not.toHaveBeenCalled();
  expect(h.unsubscribe).toHaveBeenCalledOnce();
  expect(h.transport.connect).toHaveBeenCalledTimes(1);
});

it('backs off a temporary auth read error even while the student is typing', async () => {
  vi.useFakeTimers();
  try {
    const h = setup(); await Promise.resolve();
    h.read.mockRejectedValueOnce(new Error('Session store temporarily unavailable'));
    h.transport.auth(vi.fn()); await Promise.resolve();
    expect(h.transport.disconnect).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('keydown')); window.dispatchEvent(new Event('pointerdown'));
    expect(h.transport.connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(h.transport.connect).toHaveBeenCalledTimes(2);
    expect((await h.handshake()).token).toBe(token('first', 1));
  } finally { vi.useRealTimers(); }
});

it('rotates an idle connected socket once, including renewal during its initial handshake', async () => {
  const h = setup(); await Promise.resolve(); await h.handshake();
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.sendRenewal).not.toHaveBeenCalled();
  h.transport.connected = true;
  h.transport.emit('connect');
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.sendRenewal).toHaveBeenCalledOnce();
  expect(h.sendRenewal.mock.calls[0]?.slice(0, 2)).toEqual(['session.renew', { token: token('first', 2) }]);
  h.sendRenewal.mock.calls[0]![2](null, true);
  h.issue(token('first', 2)); await Promise.resolve();
  expect(h.sendRenewal).toHaveBeenCalledOnce();
  expect(h.transport.connect).toHaveBeenCalledTimes(1);
});

it('answers a server reminder from a running idle tab and ignores it after signout', async () => {
  const h = setup(); await Promise.resolve(); await h.handshake();
  h.transport.connected = true;
  h.read.mockResolvedValueOnce({ data: { session: { access_token: token('first', 2) } } });
  h.transport.emit('session.renewal.due'); await Promise.resolve();
  expect(h.sendRenewal).toHaveBeenCalledOnce();
  h.notify('SIGNED_OUT', null);
  h.transport.emit('session.renewal.due'); await Promise.resolve();
  expect(h.read).toHaveBeenCalledTimes(2);
});

it('keeps the newer login when a reminder finishes reading the previous token', async () => {
  const h = setup(); await Promise.resolve(); await h.handshake();
  h.transport.connected = true;
  let finish!: () => void;
  h.read.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ data: { session: { access_token: token('first', 1) } } });
  }));
  h.transport.emit('session.renewal.due');
  h.issue(token('first', 2)); await Promise.resolve();
  h.sendRenewal.mock.calls[0]![2](null, true);
  finish(); await Promise.resolve();
  expect(h.sendRenewal).toHaveBeenCalledOnce();
});
