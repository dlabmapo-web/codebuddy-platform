import { ORPCError } from '@orpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from './api-errors';

const mocks = vi.hoisted(() => ({
  path: '/academy/mapo/learn/exercises/7bf8?classId=c1' as string | null,
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(mocks.path ? { 'x-cove-path': mocks.path } : {}),
}));
vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
  RedirectType: { replace: 'replace' },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith('NEXT_')) throw error;
  },
}));

import { readOrAbsent, readOrRefuse, refuse, resumeIfSessionEnded } from './route-read';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.path = '/academy/mapo/learn/exercises/7bf8?classId=c1';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('refuse', () => {
  it.each([
    ['signed out', new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED')],
    ['a DLab session the API ended', new ORPCError('TOKEN_INVALID', { status: 401 })],
    ['a student session that lapsed', new ORPCError('STUDENT_SESSION_EXPIRED', { status: 401 })],
  ])('sends %s to sign in and back to this page', async (_, error) => {
    await expect(refuse(error)).rejects.toThrow(
      `NEXT_REDIRECT /auth/resume?to=${encodeURIComponent('/academy/mapo/learn/exercises/7bf8?classId=c1')}`,
    );
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('sends an ended session to plain sign-in when the page is unknown', async () => {
    mocks.path = null;
    await expect(refuse(new ORPCError('TOKEN_INVALID', { status: 401 }))).rejects.toThrow(
      'NEXT_REDIRECT /auth/resume',
    );
  });

  it.each([
    ['a refused account', new ORPCError('USER_SUSPENDED', { status: 403 })],
    ['a missing exercise', new ORPCError('EXERCISE_NOT_FOUND', { status: 404 })],
    ['a stale support grant', new ORPCError('SUPPORT_GRANT_NOT_FOUND', { status: 404 })],
    ['a membership this academy refuses', new ORPCError('ACADEMY_MEMBERSHIP_REQUIRED', { status: 403 })],
    ['a malformed id in the URL', new ORPCError('BAD_REQUEST', { status: 400 })],
  ])('answers %s with 404', async (_, error) => {
    await expect(refuse(error)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it.each([
    ['the account check\'s rate limit', new ORPCError('RATE_LIMITED', { status: 429 })],
    ['an API restart', new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 })],
    ['Redis being down', new ORPCError('STUDENT_SESSION_UNAVAILABLE', { status: 503 })],
    ['an untyped 404 from a proxy', new ORPCError('NOT_FOUND', { status: 404 })],
    ['an unreachable API', new TypeError('fetch failed')],
  ])('rethrows %s to the error boundary instead of calling it a missing page', async (_, error) => {
    await expect(refuse(error)).rejects.toBe(error);
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      '[route-read] read failed',
      expect.objectContaining({ status: expect.any(Number) }),
    );
  });

  it('lets Next\'s own redirect and not-found pass through untouched', async () => {
    const redirect = new Error('NEXT_REDIRECT /elsewhere');
    await expect(refuse(redirect)).rejects.toBe(redirect);
  });
});

describe('readOrRefuse', () => {
  it('returns what the read answered', async () => {
    await expect(readOrRefuse(Promise.resolve({ id: 1 }))).resolves.toEqual({ id: 1 });
  });

  it('applies the rule to a failure', async () => {
    await expect(
      readOrRefuse(Promise.reject(new ORPCError('CLASS_NOT_FOUND', { status: 404 }))),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('readOrAbsent', () => {
  it('returns null when the API says the thing is not there', async () => {
    await expect(
      readOrAbsent(Promise.reject(new ORPCError('ACADEMY_NOT_FOUND', { status: 404 }))),
    ).resolves.toBeNull();
  });

  it('still sends an ended session to sign in rather than returning null', async () => {
    await expect(
      readOrAbsent(Promise.reject(new ORPCError('TOKEN_INVALID', { status: 401 }))),
    ).rejects.toThrow('NEXT_REDIRECT /auth/resume');
  });

  it('still rethrows a failure rather than returning null', async () => {
    const outage = new ORPCError('RATE_LIMITED', { status: 429 });
    await expect(readOrAbsent(Promise.reject(outage))).rejects.toBe(outage);
  });
});

describe('resumeIfSessionEnded', () => {
  it('sends an ended session to sign in, though the API also counts its code as "no access"', async () => {
    await expect(
      resumeIfSessionEnded(new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED')),
    ).rejects.toThrow(`NEXT_REDIRECT /auth/resume?to=${encodeURIComponent('/academy/mapo/learn/exercises/7bf8?classId=c1')}`);
  });

  it.each([
    ['a refusal', new ORPCError('PERMISSION_DENIED', { status: 403 })],
    ['an outage', new ApiError('The session could not be renewed', 503)],
    ['nothing at all', null],
  ])('leaves %s to the page', async (_, error) => {
    await expect(resumeIfSessionEnded(error)).resolves.toBeUndefined();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
