import { afterEach, expect, it, vi } from 'vitest';
import type { SupabaseIdentity } from '../auth/auth.types.js';
import { MonitoringCredential } from './monitoring-credential.js';

function identity(expiresIn: number, user = 'student', session = 'login') {
  return { authUserId: user, sessionId: session, accessTokenExpiresAt: Date.now() + expiresIn } as SupabaseIdentity;
}

function setup() {
  vi.useFakeTimers();
  const stop = vi.fn();
  const watchAccessToken = vi.fn((_current: string | (() => string), _invalid: () => void, _user?: string) => stop);
  const verifyAccessToken = vi.fn<(token: string) => Promise<SupabaseIdentity>>();
  const remind = vi.fn();
  const disconnect = vi.fn();
  const credential = new MonitoringCredential({ watchAccessToken, verifyAccessToken }, 'first', identity(90_000), remind, disconnect);
  return { credential, remind, disconnect, stop, watchAccessToken, verifyAccessToken };
}
afterEach(() => { vi.useRealTimers(); });

it('keeps the policy subscription and replaces the original deadline after authenticated renewal', async () => {
  const h = setup();
  const current = h.watchAccessToken.mock.calls[0]![0] as () => string;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(h.remind).toHaveBeenCalledOnce();
  h.verifyAccessToken.mockResolvedValue(identity(120_000));
  expect(await h.credential.renew('new')).toBe(true);
  expect(current()).toBe('new');
  expect(h.watchAccessToken).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_001);
  expect(h.disconnect).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(59_999);
  expect(h.disconnect).toHaveBeenCalledOnce();
  h.credential.close();
  expect(h.stop).toHaveBeenCalledOnce();
});

it('rejects invalid, other-account and other-login tokens without extending the deadline', async () => {
  const h = setup();
  h.verifyAccessToken.mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(identity(180_000, 'other')).mockResolvedValueOnce(identity(180_000, 'student', 'other'));
  for (const candidate of ['invalid', 'account', 'login']) expect(await h.credential.renew(candidate)).toBe(false);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(h.disconnect).toHaveBeenCalledOnce();
  expect(await h.credential.renew('first')).toBe(false);
  h.credential.close();
});

it.each(['superseded', 'closed', 'expired'])('ignores a late verification after it is %s', async reason => {
  const h = setup();
  let finish!: (value: SupabaseIdentity) => void;
  const older = identity(100_000);
  h.verifyAccessToken.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = h.credential.renew('slow');
  if (reason === 'superseded') {
    h.verifyAccessToken.mockResolvedValueOnce(identity(200_000));
    expect(await h.credential.renew('newer')).toBe(true);
  } else if (reason === 'closed') h.credential.close();
  else await vi.advanceTimersByTimeAsync(90_000);
  finish(older);
  expect(await pending).toBe(false);
  h.credential.close();
});
