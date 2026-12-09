import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  post: vi.fn(), account: vi.fn(), begin: vi.fn(), signOut: vi.fn(),
  stored: undefined as string | undefined,
}));
const authUserId = '40000000-0000-4000-8000-000000000001';
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => name === 'cove_return_to'
      ? (mocks.stored === undefined ? undefined : { value: mocks.stored })
      : { value: 'attempt' },
  }),
}));
vi.mock('@/lib/dlab-sso', () => ({
  dlabEnabled: () => true,
  dlabCookieName: () => 'attempt',
  studentRestorationCookieName: 'cove-dlab-student-restoration',
  parseAttempt: () => ({ state: 'state', binding: 'binding' }),
  dlabPost: mocks.post,
  dlabCookie: (value: string) => ({ name: 'attempt', value }),
  clearDlabContext: vi.fn(),
  authResponse: (path: string) => NextResponse.redirect(new URL(path, 'https://cove.test')),
  dlabFailure: () => NextResponse.redirect('https://cove.test/login?error=sso'),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: {
    verifyOtp: async () => ({ data: { session: { access_token: 'token', user: { id: '40000000-0000-4000-8000-000000000001' } } } }),
    signOut: mocks.signOut,
  } }),
}));
vi.mock('@/lib/orpc-server', () => ({
  createServerORPCClient: () => ({ auth: { me: mocks.account }, studentSession: { begin: mocks.begin } }),
}));

import { GET } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.stored = undefined;
  mocks.signOut.mockResolvedValue({});
});

async function complete(
  destination: string,
  role: 'MANAGER' | 'TEAM_LEAD' | 'TEACHER' | 'STUDENT',
  studentRestoration?: 'classes_unavailable' | 'history_missing',
) {
  mocks.post.mockResolvedValueOnce({ tokenHash: 'hash', authUserId, ticket: 'a'.repeat(64) });
  mocks.post.mockResolvedValueOnce({ destination, requiresStudentSession: role === 'STUDENT', studentRestoration });
  mocks.account.mockResolvedValue({ user: {
    authUserId, platformRole: 'USER',
    memberships: [{ academy: { slug: 'dlab-mapo' }, status: 'ACTIVE', role }],
  } });
  return GET(new NextRequest('https://cove.test/sso/callback?state=state&code=code'));
}

describe('SSO academy entry', () => {
  it.each([
    ['MANAGER', '/classes'], ['TEAM_LEAD', '/classes'],
    ['TEACHER', '/teach/classes'], ['STUDENT', '/learn/classes'],
  ] as const)('takes %s past the hidden Overview', async (role, suffix) => {
    const response = await complete('/academy/dlab-mapo', role);
    expect(response.headers.get('location')).toBe(`https://cove.test/academy/dlab-mapo${suffix}`);
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it('preserves an explicit course deep link', async () => {
    const destination = '/academy/dlab-mapo/learn/courses/course-1';
    expect((await complete(destination, 'STUDENT')).headers.get('location')).toBe(`https://cove.test${destination}`);
  });

  it('scopes a restoration notice to the verified student academy', async () => {
    const response = await complete('/academy/dlab-mapo', 'STUDENT', 'classes_unavailable');
    expect(response.cookies.get('cove-dlab-student-restoration')).toMatchObject({
      value: 'classes_unavailable', path: '/academy/dlab-mapo', maxAge: 90,
    });
  });

  it('marks this browser as signed in through DLab OS', async () => {
    const response = await complete('/academy/dlab-mapo', 'TEACHER');
    expect(response.cookies.get('cove_sign_in_via')).toMatchObject({
      value: 'dlab', httpOnly: true, maxAge: 180 * 24 * 60 * 60,
    });
    expect(response.cookies.get('cove_return_to')).toMatchObject({ value: '', maxAge: 0, expires: new Date(0) });
  });

  it('restores the query of the page a signed-out visit opened', async () => {
    const page = '/academy/dlab-mapo/learn/exercises/7bf88619-159c-4a24-abee-211954ce1ab3';
    mocks.stored = `${page}?classId=c1`;
    const response = await complete(page, 'TEACHER');
    expect(response.headers.get('location')).toBe(`https://cove.test${page}?classId=c1`);
  });

  it('keeps DLab\'s approved page when the stored one is somewhere else', async () => {
    mocks.stored = '/academy/dlab-mapo/learn/courses?x=1';
    const response = await complete('/academy/dlab-mapo/learn/courses/course-1', 'STUDENT');
    expect(response.headers.get('location')).toBe('https://cove.test/academy/dlab-mapo/learn/courses/course-1');
  });

  it('still rejects destinations belonging to another academy', async () => {
    const response = await complete('/academy/another-academy/classes', 'TEACHER');
    expect(response.headers.get('location')).toBe('https://cove.test/login?error=sso');
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
