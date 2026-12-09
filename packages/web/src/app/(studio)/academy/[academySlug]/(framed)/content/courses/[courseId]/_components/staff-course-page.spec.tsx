import { ORPCError } from '@orpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  outline: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-cove-path': '/academy/mapo/learn/courses/c1' }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: mocks.redirect,
  RedirectType: { replace: 'replace' },
  unstable_rethrow: () => undefined,
}));
vi.mock('@/lib/academy-route', () => ({
  requireAcademyRoute: async () => ({ academyId: 'a1', roles: ['TEACHER'] }),
}));
vi.mock('@/lib/orpc-server', () => ({
  createServerORPCClient: () => ({ academyCourses: { getOutline: mocks.outline } }),
}));
vi.mock('@/i18n/server/get-server-translation', () => ({
  getServerTranslation: async () => ({ t: (key: string) => key }),
}));
vi.mock('@/i18n/server/get-locale', () => ({ getLocale: async () => 'en' }));
vi.mock('@/i18n/init-translations', () => ({ initTranslations: async () => ({ resources: {} }) }));
vi.mock('@/i18n', () => ({ PageTranslationsProvider: () => null }));
vi.mock('@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page', () => ({
  StudioPage: () => null,
}));
vi.mock('./course-builder', () => ({ CourseBuilder: () => null }));

import { StaffCoursePage } from './staff-course-page';

const open = () => StaffCoursePage({ params: Promise.resolve({ academySlug: 'mapo', courseId: 'c1' }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('StaffCoursePage', () => {
  it.each([
    ['a DLab session the API ended', new ORPCError('TOKEN_INVALID', { status: 401 })],
    ['a session that is gone', new ORPCError('AUTHENTICATION_REQUIRED', { status: 401 })],
  ])('sends %s to sign in and back, not to "unavailable"', async (_, error) => {
    mocks.outline.mockRejectedValue(error);
    await expect(open()).rejects.toThrow(
      `NEXT_REDIRECT /auth/resume?to=${encodeURIComponent('/academy/mapo/learn/courses/c1')}`,
    );
  });

  it('still answers a refusal with its unavailable state', async () => {
    mocks.outline.mockRejectedValue(new ORPCError('PERMISSION_DENIED', { status: 403 }));
    await expect(open()).resolves.toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
