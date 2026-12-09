import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const renewalUrl = 'https://supabase.test/auth/v1/token?grant_type=refresh_token';

const mocks = vi.hoisted(() => ({
  claims: vi.fn(),
  // The status Supabase answers a renewal with, if the check sends one.
  renewal: null as number | null,
  // Cookies Supabase writes during the refresh, e.g. deletions after
  // `refresh_token_not_found`.
  writes: [] as Array<{ name: string; value: string; options: object }>,
  options: undefined as undefined | { global?: { fetch?: unknown } },
}));

vi.mock('@/lib/config', () => ({
  publicConfig: {
    siteUrl: 'https://cove.test',
    supabaseUrl: 'https://supabase.test',
    supabasePublishableKey: 'key',
  },
}));
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, options: {
    global?: { fetch?: unknown };
    cookies: { setAll: (cookies: typeof mocks.writes, headers: Record<string, string>) => void };
  }) => (mocks.options = options, {
    auth: {
      getClaims: async () => {
        if (mocks.renewal !== null) {
          await (options.global!.fetch as typeof fetch)(renewalUrl, { method: 'POST' })
            .catch(() => undefined);
        }
        if (mocks.writes.length) options.cookies.setAll(mocks.writes, {});
        return mocks.claims();
      },
    },
  }),
}));

import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';

import { updateSupabaseSession } from './proxy';

const problem = '/academy/dlab-mapo/learn/exercises/7bf88619-159c-4a24-abee-211954ce1ab3';

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, 'https://internal.test'), { headers });
}

const signedIn = { data: { claims: { sub: 'user' } }, error: null };
const signedOut = { data: null, error: null };

beforeEach(() => {
  mocks.writes = [];
  mocks.claims.mockReset().mockResolvedValue(signedOut);
  mocks.renewal = null;
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (mocks.renewal === 0) throw new TypeError('fetch failed');
    return new Response('{}', { status: mocks.renewal ?? 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('updateSupabaseSession', () => {
  it('sends a signed-out page load on a protected page to sign in and back', async () => {
    const response = await updateSupabaseSession(
      request(`${problem}?classId=c1`, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `https://cove.test/auth/resume?to=${encodeURIComponent(`${problem}?classId=c1`)}`,
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('carries the auth cookies a failed refresh deleted onto the redirect', async () => {
    mocks.writes = [{ name: 'sb-auth-token', value: '', options: { maxAge: 0 } }];
    mocks.claims.mockResolvedValue({
      data: null,
      error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
    });
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toContain('/auth/resume?to=');
    expect(response.cookies.get('sb-auth-token')).toMatchObject({ value: '', maxAge: 0 });
  });

  it.each([
    ['a router fetch or prefetch', { 'sec-fetch-dest': 'empty' }],
    ['a client without Fetch Metadata', {}],
  ])('leaves %s to the page, which decides only if the person navigates', async (_, headers) => {
    const response = await updateSupabaseSession(request(problem, headers), 'dlab-mapo');
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('keeps a signed-in visitor whose refresh could not reach Supabase', async () => {
    mocks.claims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError('fetch failed', 0),
    });
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps a signed-in visitor when Supabase answers with a server error', async () => {
    mocks.claims.mockResolvedValue({
      data: null,
      error: new AuthApiError('upstream', 502, 'unexpected_failure'),
    });
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toBeNull();
  });

  it('reports a rate-limited or failed renewal to auth-js as a retryable 503', async () => {
    await updateSupabaseSession(request(problem), 'dlab-mapo');
    const renew = mocks.options!.global!.fetch as typeof fetch;
    for (const status of [429, 507]) {
      mocks.renewal = status;
      expect((await renew(renewalUrl, { method: 'POST' })).status).toBe(503);
    }
  });

  it('keeps a signed-in visitor whose check met a rate limit', async () => {
    mocks.claims.mockResolvedValue({
      data: null,
      error: new AuthApiError('Too many requests', 429, 'over_request_rate_limit'),
    });
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toBeNull();
  });

  it('still writes tokens a renewal issued before a later check failed', async () => {
    mocks.writes = [{ name: 'sb-auth-token', value: 'base64-rotated', options: { maxAge: 400 } }];
    mocks.claims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError('unavailable', 503),
    });
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toBeNull();
    expect(response.cookies.get('sb-auth-token')?.value).toBe('base64-rotated');
  });

  it('writes a renewed session and forwards it to the render', async () => {
    mocks.writes = [{ name: 'sb-auth-token', value: 'base64-fresh', options: { maxAge: 400 } }];
    mocks.claims.mockResolvedValue(signedIn);
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.cookies.get('sb-auth-token')?.value).toBe('base64-fresh');
    expect(response.headers.get('x-middleware-request-cookie')).toContain('sb-auth-token=base64-fresh');
  });

  describe('a renewal Supabase could not answer', () => {
    const outage = { data: null, error: new AuthRetryableFetchError('unavailable', 503) };
    const forwarded = (response: Response) => response.headers.get('x-middleware-request-x-cove-session-renewal');
    const pageLoad = () => request(problem, { 'sec-fetch-dest': 'document' });

    it.each([
      ['a 503', 503],
      ['a rate limit', 429],
      ['a network failure', 0],
    ])('tells the render after %s once the token expired, so it answers at once', async (_, status) => {
      mocks.renewal = status;
      mocks.claims.mockResolvedValue(outage);
      const response = await updateSupabaseSession(pageLoad(), 'dlab-mapo');
      expect(response.headers.get('location')).toBeNull();
      expect(forwarded(response)).toBe('unanswered');
    });

    it('tells the render while the token is still valid, so it does not renew again', async () => {
      mocks.renewal = 503;
      mocks.claims.mockResolvedValue(signedIn);
      expect(forwarded(await updateSupabaseSession(pageLoad(), 'dlab-mapo'))).toBe('unanswered');
    });

    it('says nothing when only the check failed and no renewal was sent', async () => {
      mocks.claims.mockResolvedValue(outage);
      expect(forwarded(await updateSupabaseSession(pageLoad(), 'dlab-mapo'))).toBeNull();
    });

    it('says nothing about a renewal Supabase answered, renewed or refused', async () => {
      mocks.renewal = 200;
      mocks.claims.mockResolvedValue(signedIn);
      expect(forwarded(await updateSupabaseSession(pageLoad(), 'dlab-mapo'))).toBeNull();
      mocks.renewal = 400;
      mocks.claims.mockResolvedValue({
        data: null,
        error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
      });
      expect(forwarded(await updateSupabaseSession(request(problem), 'dlab-mapo'))).toBeNull();
    });

    it('drops the header when a client sends it', async () => {
      mocks.claims.mockResolvedValue(signedIn);
      const response = await updateSupabaseSession(
        request(problem, { 'x-cove-session-renewal': 'unanswered' }),
        'dlab-mapo',
      );
      expect(forwarded(response)).toBeNull();
      expect(response.headers.get('x-middleware-override-headers')).not.toContain('x-cove-session-renewal');
    });
  });

  it('lets a signed-in page load through', async () => {
    mocks.claims.mockResolvedValue(signedIn);
    const response = await updateSupabaseSession(
      request(problem, { 'sec-fetch-dest': 'document' }),
      'dlab-mapo',
    );
    expect(response.headers.get('location')).toBeNull();
  });

  it.each(['/login', '/welcome', '/', '/invite/token', '/auth/resume'])(
    'never redirects %s, which a signed-out visitor needs',
    async (path) => {
      const response = await updateSupabaseSession(
        request(path, { 'sec-fetch-dest': 'document' }),
        null,
      );
      expect(response.headers.get('location')).toBeNull();
    },
  );

  it('tells the page which address it is rendering, ignoring a client-sent one', async () => {
    mocks.claims.mockResolvedValue(signedIn);
    const response = await updateSupabaseSession(
      request(`${problem}?classId=c1&_rsc=abc`, { 'x-cove-path': '/academy/other' }),
      'dlab-mapo',
    );
    expect(response.headers.get('x-middleware-request-x-cove-path')).toBe(
      `${problem}?classId=c1`,
    );
  });
});
