import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthMeResponse } from '@cove/shared';

const { authMe, notFound, redirect } = vi.hoisted(() => ({
  authMe: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
}));

vi.mock('next/navigation', () => ({
  notFound,
  redirect,
  RedirectType: { replace: 'replace' },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith('NEXT_')) throw error;
  },
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({
    'x-cove-path': '/studio/academies/20000000-0000-4000-8000-000000000001/content',
  }),
}));

vi.mock('@/lib/orpc-server', () => ({
  createServerORPCClient: () => ({ auth: { me: authMe } }),
  // The account read is memoised behind `getAccount` in the real module; the
  // spec drives the same `authMe` mock through it.
  getAccount: () => authMe(),
}));

import { ApiError } from '@/lib/api-errors';

import LegacyAcademyPage from './page';

const academy = {
  id: '20000000-0000-4000-8000-000000000001',
  name: 'Cove Development Academy',
  slug: 'cove-development',
};

const account: AuthMeResponse = {
  user: {
    id: '30000000-0000-4000-8000-000000000001',
    authUserId: '40000000-0000-4000-8000-000000000001',
    email: 'student@cove.test',
    username: 'student',
    displayName: 'Student',
    avatarUrl: null,
    imageUrl: null,
    emailIsPlaceholder: false,
    platformRole: 'USER',
    status: 'ACTIVE',
    memberships: [
      { academy, role: 'STUDENT', roles: ['STUDENT'], status: 'ACTIVE', imageUrl: null },
    ],
    applications: [],
  },
};

describe('legacy academy compatibility page', () => {
  beforeEach(() => {
    authMe.mockReset();
    notFound.mockClear();
    redirect.mockClear();
  });

  it('replacement-redirects an authorized legacy URL to its canonical path', async () => {
    authMe.mockResolvedValue(account);

    await expect(LegacyAcademyPage({
      params: Promise.resolve({
        academyId: academy.id,
        legacyPath: ['content', 'courses'],
      }),
    })).rejects.toThrow('NEXT_REDIRECT');

    expect(redirect).toHaveBeenCalledWith(
      '/academy/cove-development/content/courses',
      'replace',
    );
  });

  it('sends a signed-out visit to sign in and back to this link', async () => {
    authMe.mockRejectedValue(
      new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED'),
    );

    await expect(LegacyAcademyPage({
      params: Promise.resolve({ academyId: academy.id }),
    })).rejects.toThrow('NEXT_REDIRECT');

    expect(redirect).toHaveBeenCalledWith(
      `/auth/resume?to=${encodeURIComponent('/studio/academies/20000000-0000-4000-8000-000000000001/content')}`,
      'replace',
    );
  });

  it('shows the error page, not the login form, when the account read fails', async () => {
    const outage = new TypeError('fetch failed');
    authMe.mockRejectedValue(outage);

    await expect(LegacyAcademyPage({
      params: Promise.resolve({ academyId: academy.id }),
    })).rejects.toBe(outage);

    expect(redirect).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('returns not-found for an academy outside the active memberships', async () => {
    authMe.mockResolvedValue(account);

    await expect(LegacyAcademyPage({
      params: Promise.resolve({ academyId: 'unknown-academy' }),
    })).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
    expect(redirect).not.toHaveBeenCalled();
  });
});
