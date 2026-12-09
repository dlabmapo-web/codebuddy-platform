import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deferredRenewalFetch, isAuthSessionGone, renewalOutcome, renewalSafeFetch } from './session-state';

describe('isAuthSessionGone', () => {
  it.each([
    ['no session at all', null],
    ['a refresh token Supabase no longer has', new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found')],
    ['a refresh token already used', new AuthApiError('Already used', 400, 'refresh_token_already_used')],
    ['a session Supabase ended', new AuthApiError('Session not found', 403, 'session_not_found')],
    ['a missing session', new AuthSessionMissingError()],
  ])('is over for %s', (_, error) => {
    expect(isAuthSessionGone(error)).toBe(true);
  });

  it.each([
    ['a network failure', new AuthRetryableFetchError('fetch failed', 0)],
    ['a Supabase outage (503)', new AuthRetryableFetchError('unavailable', 503)],
    ['a rate limit (429)', new AuthApiError('Too many requests', 429, 'over_request_rate_limit')],
    ['a timeout (408)', new AuthApiError('Timeout', 408, 'request_timeout')],
    ['an error without a status', new Error('unexpected')],
  ])('is not over for %s', (_, error) => {
    expect(isAuthSessionGone(error)).toBe(false);
  });
});

describe('renewalSafeFetch', () => {
  const renewal = 'https://project.supabase.co/auth/v1/token?grant_type=refresh_token';
  const answer = (status: number) => vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":"over_request_rate_limit"}', { status })));
  afterEach(() => vi.unstubAllGlobals());

  it.each([429, 408])('reports a %s on a session renewal as a retryable 503', async (status) => {
    answer(status);
    expect((await renewalSafeFetch(renewal, { method: 'POST' })).status).toBe(503);
    expect((await renewalSafeFetch(new URL(renewal))).status).toBe(503);
  });

  it.each([
    ['a password sign-in', 'https://project.supabase.co/auth/v1/token?grant_type=password'],
    ['anything else', 'https://project.supabase.co/auth/v1/user'],
  ])('leaves a rate limit on %s as it is', async (_, url) => {
    answer(429);
    expect((await renewalSafeFetch(url)).status).toBe(429);
  });

  it.each([500, 507, 520])('reports a %s on a session renewal as a 503, which auth-js retries', async (status) => {
    answer(status);
    expect((await renewalSafeFetch(renewal)).status).toBe(503);
  });

  it('passes every other answer through untouched', async () => {
    for (const status of [200, 400, 403]) {
      answer(status);
      expect((await renewalSafeFetch(renewal)).status).toBe(status);
    }
  });
});

describe('deferredRenewalFetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('answers a session renewal itself, with a 429 auth-js does not retry', async () => {
    const sent = vi.fn();
    vi.stubGlobal('fetch', sent);
    const response = await deferredRenewalFetch('https://project.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' });
    expect(response.status).toBe(429);
    expect(isAuthSessionGone({ status: response.status })).toBe(false);
    expect(sent).not.toHaveBeenCalled();
  });

  it('sends anything else', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    expect((await deferredRenewalFetch('https://project.supabase.co/auth/v1/user')).status).toBe(200);
  });
});

describe('renewalOutcome', () => {
  it.each([
    [200, 'renewed'],
    [400, 'refused'],
    [403, 'refused'],
    [408, 'unanswered'],
    [429, 'unanswered'],
    [503, 'unanswered'],
    [507, 'unanswered'],
  ])('reads %s as %s', (status, outcome) => {
    expect(renewalOutcome(status)).toBe(outcome);
  });
});
