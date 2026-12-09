import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  signOut: vi.fn(),
  dlabEnabled: vi.fn(() => true),
  // The API's verdict on this browser's session (`auth.me`).
  account: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined,
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { signOut: mocks.signOut } }),
}));
vi.mock('@/lib/orpc-server', () => ({ getAccount: mocks.account }));
vi.mock('@/lib/dlab-sso', () => ({
  dlabEnabled: mocks.dlabEnabled,
  authResponse: (path: string) => NextResponse.redirect(new URL(path, 'https://cove.test')),
}));

import { ApiError } from '@/lib/api-errors';

import { GET } from './route';

const problem = '/academy/dlab-mapo/learn/exercises/7bf88619-159c-4a24-abee-211954ce1ab3';
const ended = new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED');

function visit(to: string | null, dest = 'document') {
  const url = new URL('https://internal.test/auth/resume');
  if (to !== null) url.searchParams.set('to', to);
  return GET(new NextRequest(url, { headers: { 'sec-fetch-dest': dest } }));
}

function cookie(response: Response, name: string) {
  return (response as Partial<NextResponse>).cookies?.get(name);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jar.clear();
  mocks.dlabEnabled.mockReturnValue(true);
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.account.mockRejectedValue(ended);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

describe('/auth/resume', () => {
  it('sends a password user to the login form with the session-ended note', async () => {
    const response = await visit(`${problem}?classId=c1`);
    expect(response.headers.get('location')).toBe('https://cove.test/login?reason=session');
    expect(cookie(response, 'cove_return_to')?.value).toBe(`${problem}?classId=c1`);
    expect(cookie(response, 'cove_return_to')).toMatchObject({ httpOnly: true, maxAge: 900 });
  });

  it('ends the dead session in this browser only', async () => {
    await visit(problem);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('still moves on when ending the session fails', async () => {
    mocks.signOut.mockRejectedValue(new Error('network'));
    const response = await visit(problem);
    expect(response.headers.get('location')).toBe('https://cove.test/login?reason=session');
  });

  it('sends a browser that signed in through DLab OS back through DLab, to the same page', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    const response = await visit(`${problem}?classId=c1`);
    expect(response.headers.get('location')).toBe(
      `https://cove.test/sso/start?return_to=${encodeURIComponent(problem)}`,
    );
    expect(cookie(response, 'cove_resume_attempt')?.value).toMatch(/^[a-f0-9]{32}$/);
    expect(cookie(response, 'cove_return_to')?.value).toBe(`${problem}?classId=c1`);
  });

  it('starts DLab without a return path for a page DLab cannot return to', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    const response = await visit('/account');
    expect(response.headers.get('location')).toBe('https://cove.test/sso/start');
  });

  it('stops at the login form on a second DLab attempt for the same page', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    const first = await visit(problem);
    mocks.jar.set('cove_resume_attempt', cookie(first, 'cove_resume_attempt')!.value);

    const second = await visit(problem);
    expect(second.headers.get('location')).toBe('https://cove.test/login?reason=session');
    expect(cookie(second, 'cove_resume_attempt')).toBeUndefined();
    expect(console.info).toHaveBeenLastCalledWith('[auth-resume]', { via: 'login', loopBroken: true });
  });

  it('does not count an attempt for another page', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    const first = await visit(problem);
    mocks.jar.set('cove_resume_attempt', cookie(first, 'cove_resume_attempt')!.value);

    const other = await visit('/academy/dlab-mapo/learn/courses');
    expect(other.headers.get('location')).toContain('/sso/start?return_to=');
  });

  it('uses the login form when DLab sign-in is switched off', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    mocks.dlabEnabled.mockReturnValue(false);
    const response = await visit(problem);
    expect(response.headers.get('location')).toBe('https://cove.test/login?reason=session');
  });

  it.each([
    '//evil.example/academy/a',
    '/\\evil.example',
    'https://evil.example/academy/a',
    '/login',
    `/academy/a/${'x'.repeat(1100)}`,
  ])('remembers no page for %s', async (to) => {
    const response = await visit(to);
    expect(response.headers.get('location')).toBe('https://cove.test/login?reason=session');
    expect(cookie(response, 'cove_return_to')).toMatchObject({ value: '', maxAge: 0, expires: new Date(0) });
  });

  describe('a session that is not over', () => {
    it.each([
      ['alive', () => mocks.account.mockResolvedValue({ user: { id: 'u1' } })],
      ['unknown, the API not answering', () => mocks.account.mockRejectedValue(new ApiError('Unavailable', 503))],
      ['unknown, the renewal rate-limited', () => mocks.account.mockRejectedValue(new ApiError('The session could not be renewed', 503))],
    ])('is left alone when %s: back to the page, still signed in', async (_, given) => {
      given();
      mocks.jar.set('cove_sign_in_via', 'dlab');
      const response = await visit(`${problem}?classId=c1`);
      expect(response.headers.get('location')).toBe(`https://cove.test${problem}?classId=c1`);
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(cookie(response, 'cove_return_to')).toBeUndefined();
      expect(cookie(response, 'cove_resume_attempt')?.value).toMatch(/^kept\.[a-f0-9]{32}$/);
    });

    it('goes home when the link named no page', async () => {
      mocks.account.mockResolvedValue({ user: { id: 'u1' } });
      const response = await visit(null);
      expect(response.headers.get('location')).toBe('https://cove.test/');
      expect(mocks.signOut).not.toHaveBeenCalled();
    });

    it('signs in again when the same page comes back within the minute', async () => {
      mocks.account.mockResolvedValue({ user: { id: 'u1' } });
      const first = await visit(problem);
      mocks.jar.set('cove_resume_attempt', cookie(first, 'cove_resume_attempt')!.value);

      const second = await visit(problem);
      expect(second.headers.get('location')).toBe('https://cove.test/login?reason=session');
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    it('is checked for the TOKEN_INVALID the API gives an ended DLab session', async () => {
      mocks.account.mockRejectedValue(new ApiError('Token invalid', 401, [], 'TOKEN_INVALID'));
      const response = await visit(problem);
      expect(response.headers.get('location')).toBe('https://cove.test/login?reason=session');
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });
  });

  it.each(['empty', 'iframe'])(
    'does nothing for a %s request, which Next\'s router reloads as a page',
    async (dest) => {
      mocks.jar.set('cove_sign_in_via', 'dlab');
      const response = await visit(problem, dest);
      expect(response.status).toBe(204);
      expect(response.body).toBeNull();
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(cookie(response, 'cove_return_to')).toBeUndefined();
      expect(cookie(response, 'cove_resume_attempt')).toBeUndefined();
      expect(response.headers.get('set-cookie')).toBeNull();
    },
  );
});
