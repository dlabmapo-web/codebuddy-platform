import { afterEach, describe, expect, it, vi } from 'vitest';
const { links, cookies, requestHeaders, session, renewal, reader } = vi.hoisted(() => ({
  links: [] as Array<{ url: string; headers: () => Promise<Record<string, string>> }>,
  cookies: { get: vi.fn(() => ({ value: 'TEACHER' })) },
  requestHeaders: new Headers(),
  session: { access_token: 'fixture-token' },
  // What `getSession()` answers; a failed renewal answers no session and an error.
  renewal: { error: null as unknown, signedIn: true, reads: 0 },
  reader: { answer: { data: { session: null as null | { access_token: string } }, error: null as unknown } },
}));
vi.mock('@orpc/client', () => ({ createORPCClient: (link: unknown) => link }));
vi.mock('@orpc/client/fetch', () => ({ RPCLink: class { constructor(options: typeof links[number]) { links.push(options); } } }));
vi.mock('next/headers', () => ({ cookies: async () => cookies, headers: async () => requestHeaders }));
vi.mock('@/lib/config', () => ({ publicConfig: { apiUrl: 'https://api.fixture.invalid/api/rpc' } }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getSession: async () => (renewal.reads += 1, { data: { session: renewal.signedIn ? session : null }, error: renewal.error }) } }),
  // What the non-renewing reader finds: the token while still valid, else no session and its deferral.
  createSessionReader: async () => ({ auth: { getSession: async () => reader.answer } }),
}));
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { createServerORPCClient, createPlatformServerORPCClient, getAccount } from './orpc-server';
afterEach(() => { links.length = 0; vi.unstubAllEnvs(); renewal.error = null; renewal.signedIn = true; renewal.reads = 0; requestHeaders.delete('x-cove-session-renewal'); });
it('uses the private runtime RPC address while preserving identity and role headers', async () => {
  vi.stubEnv('INTERNAL_API_RPC_URL', ' http://api:4000/api/rpc ');
  vi.stubEnv('BFF_SHARED_SECRET', 'fixture-secret');
  createServerORPCClient('explicit-token', '192.0.2.1');
  expect(links[0]?.url).toBe('http://api:4000/api/rpc');
  expect(await links[0]!.headers()).toEqual({ Authorization: 'Bearer explicit-token', 'X-Cove-View-Role': 'TEACHER', 'X-Cove-Bff-Secret': 'fixture-secret', 'X-Cove-Client-Ip': '192.0.2.1' });
});
it('falls back to the public RPC and keeps platform reads independent of the role cookie', async () => {
  vi.stubEnv('INTERNAL_API_RPC_URL', '');
  vi.stubEnv('BFF_SHARED_SECRET', '');
  createPlatformServerORPCClient();
  expect(links[0]?.url).toBe('https://api.fixture.invalid/api/rpc');
  expect(await links[0]!.headers()).toEqual({ Authorization: 'Bearer fixture-token' });
});

describe('a session renewal Supabase could not answer', () => {
  it.each([
    ['an outage', new AuthRetryableFetchError('unavailable', 503)],
    ['a rate limit', new AuthApiError('Too many requests', 429, 'over_request_rate_limit')],
  ])('fails the read as an outage on %s, never as signed out', async (_, error) => {
    renewal.signedIn = false;
    renewal.error = error;
    createServerORPCClient();
    await expect(links[0]!.headers()).rejects.toMatchObject({ status: 503, code: null });
    await expect(getAccount()).rejects.toMatchObject({ status: 503, code: null });
  });

  describe('after the proxy could not get its renewal answered', () => {
    it('reads the expired session without renewing it, and fails the read as an outage', async () => {
      requestHeaders.set('x-cove-session-renewal', 'unanswered');
      reader.answer = { data: { session: null }, error: new AuthApiError('Session renewal deferred', 429, 'over_request_rate_limit') };
      createServerORPCClient();
      await expect(links[0]!.headers()).rejects.toMatchObject({ status: 503, code: null });
      await expect(getAccount()).rejects.toMatchObject({ status: 503, code: null });
      expect(renewal.reads).toBe(0);
    });

    it('uses a still-valid token as it is', async () => {
      requestHeaders.set('x-cove-session-renewal', 'unanswered');
      reader.answer = { data: { session: { access_token: 'still-valid' } }, error: null };
      vi.stubEnv('BFF_SHARED_SECRET', '');
      createServerORPCClient(undefined, undefined, false);
      expect(await links[0]!.headers()).toEqual({ Authorization: 'Bearer still-valid' });
      expect(renewal.reads).toBe(0);
    });
  });

  it('still reads as signed out when Supabase refused the session', async () => {
    renewal.signedIn = false;
    renewal.error = new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found');
    vi.stubEnv('BFF_SHARED_SECRET', '');
    createServerORPCClient(undefined, undefined, false);
    expect(await links[0]!.headers()).toEqual({});
    await expect(getAccount()).rejects.toMatchObject({ status: 401, code: 'AUTHENTICATION_REQUIRED' });
  });
});
