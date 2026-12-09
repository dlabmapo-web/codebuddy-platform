import { afterEach, describe, expect, it, vi } from 'vitest';

describe('endSession', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('goes to sign in again and back to this page, once', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', {
      location: {
        assign,
        pathname: '/academy/mapo/learn/exercises/7bf8',
        search: '?classId=c1',
      },
    });
    const { endSession } = await import('./end-session');

    // A lapsed session fails every request in flight within the same tick.
    await Promise.all([endSession(), endSession(), endSession()]);

    expect(assign).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith(
      `/auth/resume?to=${encodeURIComponent('/academy/mapo/learn/exercises/7bf8?classId=c1')}`,
    );
  });

  it('carries no page back from somewhere sign-in does not return to', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', {
      location: { assign, pathname: '/welcome', search: '' },
    });
    const { endSession } = await import('./end-session');
    await endSession();
    expect(assign).toHaveBeenCalledWith('/auth/resume');
  });
});
