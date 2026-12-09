import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({
  // What the browser's `getSession()` answers.
  session: { data: { session: null as null | { access_token: string } }, error: null as unknown },
}));
vi.mock('@supabase/ssr', () => ({
  createBrowserClient: () => ({ auth: { getSession: async () => session } }),
}));
vi.mock('@/lib/config', () => ({
  publicConfig: { apiUrl: 'https://api.fixture.invalid/api/rpc', supabaseUrl: 'https://supabase.test', supabasePublishableKey: 'key' },
}));

import { browserAccessToken } from './supabase/client';

import { shouldForwardViewRole } from './orpc-view-role';

describe('platform view-role forwarding', () => {
  it('omits the role cookie throughout the console', () => {
    expect(shouldForwardViewRole('/admin')).toBe(false);
    expect(shouldForwardViewRole('/admin/academies/mapo-dlab/courses')).toBe(
      false,
    );
  });

  it('keeps role diagnostics on academy-owned routes', () => {
    expect(shouldForwardViewRole('/academy/mapo-dlab')).toBe(true);
  });
});

describe('the token a browser call sends', () => {
  afterEach(() => {
    session.data.session = null;
    session.error = null;
  });

  it('is the session\'s access token', async () => {
    session.data.session = { access_token: 'browser-token' };
    await expect(browserAccessToken()).resolves.toBe('browser-token');
  });

  it.each([
    ['an outage', new AuthRetryableFetchError('unavailable', 503)],
    ['a network failure', new AuthRetryableFetchError('fetch failed', 0)],
  ])('fails the call as an outage when Supabase could not renew the session (%s)', async (_, error) => {
    // Sending the call without a token would read as an ended session and
    // take an open page — a watched exercise — to sign in.
    session.error = error;
    await expect(browserAccessToken()).rejects.toMatchObject({ status: 503, code: null });
  });

  it.each([
    ['nobody is signed in', null],
    ['Supabase refused the session', new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found')],
  ])('is null when %s', async (_, error) => {
    session.error = error;
    await expect(browserAccessToken()).resolves.toBeNull();
  });
});
